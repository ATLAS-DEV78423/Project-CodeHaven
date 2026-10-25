import assert from "node:assert/strict";
import test from "node:test";
import type { DeviceId, UserId, WorkspaceId } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../../src/adapters/memory.ts";
import type { StoredDevice } from "../../src/ports.ts";

const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const OTHER_USER = "99999999-9999-4999-8999-999999999999" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const DEVICE = "33333333-3333-4333-8333-333333333333" as DeviceId;
const OTHER_DEVICE = "44444444-4444-4444-8444-444444444444" as DeviceId;
const START = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-01T00:15:00.000Z";

const device = (overrides: Partial<StoredDevice> = {}): StoredDevice => ({
  deviceId: DEVICE,
  userId: USER,
  workspaceId: WORKSPACE,
  role: "editor",
  tokenHash: "a".repeat(64),
  refreshHash: "b".repeat(64),
  accessExpiresAt: START,
  refreshExpiresAt: LATER,
  ...overrides,
});

test("two concurrent rotations of one device yield exactly one winner", async () => {
  const port = createMemoryTokenPort();
  const stored = device();
  await port.saveDevice(stored);

  const first = device({
    tokenHash: "c".repeat(64),
    refreshHash: "d".repeat(64),
    accessExpiresAt: LATER,
  });
  const second = device({
    tokenHash: "e".repeat(64),
    refreshHash: "f".repeat(64),
    accessExpiresAt: LATER,
  });

  // Both callers read the same row and both present its refresh hash at the
  // same time. The compare-and-swap lets exactly one of them replace it, so
  // one refresh token can never mint two valid pairs.
  const results = await Promise.all([
    port.rotateDevice(first, { refreshHash: stored.refreshHash }),
    port.rotateDevice(second, { refreshHash: stored.refreshHash }),
  ]);

  assert.equal(
    results.filter((ok) => ok).length,
    1,
    "exactly one of two concurrent rotations may win",
  );
  const winner = results[0] === true ? first : second;
  assert.equal(port.devices.get(DEVICE)?.refreshHash, winner.refreshHash);

  // The spent refresh hash rotates nothing any more, and the loser's freshly
  // minted pair never reached the row.
  assert.equal(await port.rotateDevice(second, { refreshHash: stored.refreshHash }), false);
  assert.equal(await port.findDeviceByRefreshHash(stored.refreshHash), undefined);
  assert.deepEqual(await port.findDeviceByRefreshHash(winner.refreshHash), winner);
});

test("rotateDevice refuses an unknown device and a stale refresh hash", async () => {
  const port = createMemoryTokenPort();
  const stored = device();
  await port.saveDevice(stored);

  const next = device({ refreshHash: "d".repeat(64) });
  assert.equal(await port.rotateDevice(next, { refreshHash: "stale" }), false);
  assert.equal(
    await port.rotateDevice(device({ deviceId: OTHER_DEVICE }), {
      refreshHash: stored.refreshHash,
    }),
    false,
  );
  assert.equal(await port.rotateDevice(next, { refreshHash: stored.refreshHash }), true);
  assert.equal(await port.rotateDevice(next, { refreshHash: stored.refreshHash }), false);
});

test("findMembership cannot tell an unknown workspace from a non-member", async () => {
  const port = createMemoryMembershipPort();

  const unknown = await port.findMembership(USER, WORKSPACE);
  const nonMember = await port.findMembership(OTHER_USER, WORKSPACE);
  assert.equal(unknown, undefined);
  assert.equal(nonMember, undefined);
  assert.deepEqual(unknown, nonMember);

  port.memberships.set(membershipKey(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });
  assert.deepEqual(await port.findMembership(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });
});
