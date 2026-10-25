import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { DeviceId, UserId, WorkspaceId } from "@codehaven/contracts";
import { createMemoryTokenPort } from "../src/adapters/memory.ts";
import { ACCESS_TOKEN_TTL_MS, createTokenService } from "../src/auth/tokens.ts";
import type { StoredDevice, TokenPort } from "../src/ports.ts";

const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const DEVICE = "33333333-3333-4333-8333-333333333333" as DeviceId;
const START = "2026-01-01T00:00:00.000Z";

const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

/** The reference port, plus the records it was handed. */
const createPort = (): TokenPort & { readonly saved: StoredDevice[] } => createMemoryTokenPort();

const setup = () => {
  const port = createPort();
  let clock = new Date(START);
  const tokens = createTokenService({ port, now: () => clock });
  const advance = (ms: number): void => {
    clock = new Date(clock.getTime() + ms);
  };
  return { port, tokens, advance };
};

const issue = (tokens: ReturnType<typeof createTokenService>) =>
  tokens.issue({ deviceId: DEVICE, userId: USER, workspaceId: WORKSPACE, role: "editor" });

test("issue mints opaque tokens and stores only their hashes", async () => {
  const { port, tokens } = setup();
  const issued = await issue(tokens);

  assert.match(issued.accessToken, /^[A-Za-z0-9_-]{43}$/);
  assert.match(issued.refreshToken, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(issued.accessToken, issued.refreshToken);

  assert.equal(port.saved.length, 1);
  const [stored] = port.saved;
  assert.ok(stored);
  assert.equal(stored.tokenHash, sha256(issued.accessToken));
  assert.equal(stored.refreshHash, sha256(issued.refreshToken));
  assert.equal(JSON.stringify(stored).includes(issued.accessToken), false);
  assert.equal(JSON.stringify(stored).includes(issued.refreshToken), false);
});

test("issue bounds the pair to the configured lifetimes", async () => {
  const { tokens } = setup();
  const issued = await issue(tokens);

  assert.equal(Date.parse(issued.accessExpiresAt) - Date.parse(START), ACCESS_TOKEN_TTL_MS);
  assert.ok(Date.parse(issued.refreshExpiresAt) > Date.parse(issued.accessExpiresAt));
});

test("verifyAccess returns the device for a live access token", async () => {
  const { tokens } = setup();
  const issued = await issue(tokens);

  const device = await tokens.verifyAccess(issued.accessToken);
  assert.ok(device);
  assert.equal(device.deviceId, DEVICE);
  assert.equal(device.userId, USER);
  assert.equal(device.workspaceId, WORKSPACE);
  assert.equal(device.role, "editor");
});

test("verifyAccess rejects an unknown token", async () => {
  const { tokens } = setup();
  await issue(tokens);

  assert.equal(await tokens.verifyAccess("not-a-token"), undefined);
  assert.equal(await tokens.verifyAccess(""), undefined);
  assert.equal(await tokens.verifyAccess("a".repeat(513)), undefined);
});

test("verifyAccess rejects an expired token at the exact boundary", async () => {
  const { tokens, advance } = setup();
  const issued = await issue(tokens);

  advance(ACCESS_TOKEN_TTL_MS - 1);
  assert.ok(await tokens.verifyAccess(issued.accessToken));

  advance(1);
  assert.equal(await tokens.verifyAccess(issued.accessToken), undefined);
});

test("verifyAccess rejects a revoked device", async () => {
  const { tokens } = setup();
  const issued = await issue(tokens);

  await tokens.revokeDevice(DEVICE);
  assert.equal(await tokens.verifyAccess(issued.accessToken), undefined);
});

test("verifyAccess rejects a device whose membership was removed", async () => {
  const { port, tokens } = setup();
  const issued = await issue(tokens);

  // The adapter projects `removedAt` from the membership on read; here the
  // record is rewritten through the same compare-and-swap a rotation uses.
  const [stored] = port.saved;
  assert.ok(stored);
  const rotated = await port.rotateDevice(
    { ...stored, removedAt: "2026-01-01T00:05:00.000Z" },
    { refreshHash: stored.refreshHash },
  );
  assert.equal(rotated, true);

  assert.equal(await tokens.verifyAccess(issued.accessToken), undefined);
});

test("revokeDevice is idempotent", async () => {
  const { tokens } = setup();
  const issued = await issue(tokens);

  await tokens.revokeDevice(DEVICE);
  await tokens.revokeDevice(DEVICE);
  await tokens.revokeDevice("44444444-4444-4444-8444-444444444444" as DeviceId);

  assert.equal(await tokens.verifyAccess(issued.accessToken), undefined);
});

test("refresh rotates both tokens and kills the old pair", async () => {
  const { port, tokens } = setup();
  const first = await issue(tokens);
  const second = await tokens.refresh(first.refreshToken);

  assert.ok(second);
  assert.notEqual(second.accessToken, first.accessToken);
  assert.notEqual(second.refreshToken, first.refreshToken);
  assert.equal(second.device.deviceId, first.device.deviceId);
  assert.equal(port.saved.length, 1);

  // The record was replaced, so neither old token resolves any more.
  assert.equal(await tokens.verifyAccess(first.accessToken), undefined);
  assert.equal(await tokens.refresh(first.refreshToken), undefined);
  assert.ok(await tokens.verifyAccess(second.accessToken));
});

test("two concurrent refreshes of one token mint exactly one pair", async () => {
  const { port, tokens } = setup();
  const first = await issue(tokens);

  // Both callers present the same refresh token at the same time. The
  // compare-and-swap lets exactly one rotation win; the loser must fail
  // rather than mint a second pair from an already-spent token.
  const results = await Promise.all([
    tokens.refresh(first.refreshToken),
    tokens.refresh(first.refreshToken),
  ]);

  assert.equal(results.filter((issued) => issued !== undefined).length, 1);
  const winner = results.find((issued) => issued !== undefined);
  assert.ok(winner !== undefined);
  assert.equal(winner.device.deviceId, first.device.deviceId);

  // Only the winner's pair resolves; the presented token is spent.
  assert.equal(await tokens.refresh(first.refreshToken), undefined);
  assert.ok(await tokens.verifyAccess(winner.accessToken));
  assert.equal(port.saved.length, 1);
});

test("refresh rejects an expired refresh token", async () => {
  const { tokens, advance } = setup();
  const issued = await issue(tokens);

  advance(30 * 24 * 60 * 60 * 1000);
  assert.equal(await tokens.refresh(issued.refreshToken), undefined);
});

test("refresh rejects a revoked or unknown refresh token", async () => {
  const { tokens } = setup();
  const issued = await issue(tokens);

  await tokens.revokeDevice(DEVICE);
  assert.equal(await tokens.refresh(issued.refreshToken), undefined);
  assert.equal(await tokens.refresh("not-a-token"), undefined);
});

test("two issues produce independent devices and independent tokens", async () => {
  const { tokens } = setup();
  const first = await issue(tokens);
  const second = await tokens.issue({
    deviceId: "55555555-5555-4555-8555-555555555555" as DeviceId,
    userId: USER,
    workspaceId: WORKSPACE,
    role: "viewer",
  });

  assert.notEqual(first.accessToken, second.accessToken);
  await tokens.revokeDevice(first.device.deviceId);
  assert.equal(await tokens.verifyAccess(first.accessToken), undefined);
  assert.ok(await tokens.verifyAccess(second.accessToken));
});
