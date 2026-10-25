import assert from "node:assert/strict";
import test from "node:test";
import type { DeviceId, UserId, WorkspaceId } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createSessionService } from "../src/auth/sessions.ts";
import { createTokenService } from "../src/auth/tokens.ts";

const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const OTHER_USER = "99999999-9999-4999-8999-999999999999" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const DEVICE_A = "33333333-3333-4333-8333-333333333333" as DeviceId;
const DEVICE_B = "44444444-4444-4444-8444-444444444444" as DeviceId;
const START = "2026-01-01T00:00:00.000Z";

const key = membershipKey;

const setup = () => {
  const memberships = createMemoryMembershipPort();
  const port = createMemoryTokenPort({ memberships: memberships.memberships });
  const clock = new Date(START);
  const now = () => clock;
  const tokens = createTokenService({ port, now });
  const sessions = createSessionService({
    devices: port,
    memberships,
    tokens,
    now,
  });
  return {
    store: { devices: port.devices, memberships: memberships.memberships },
    tokens,
    sessions,
  };
};

test("sign-in binds the device to the membership's user, workspace and role", async () => {
  const { store, tokens, sessions } = setup();
  store.memberships.set(key(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });

  const result = await sessions.signIn({
    deviceId: DEVICE_A,
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });

  assert.ok(result.ok);
  const device = await tokens.verifyAccess(result.issued.accessToken);
  assert.ok(device);
  assert.equal(device.deviceId, DEVICE_A);
  assert.equal(device.userId, USER);
  assert.equal(device.workspaceId, WORKSPACE);
  assert.equal(device.role, "editor");
});

test("sign-in refuses a workspace the user has no membership in", async () => {
  const { sessions } = setup();

  const result = await sessions.signIn({
    deviceId: DEVICE_A,
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });

  assert.deepEqual(result, { ok: false, reason: "not_found" });
});

test("sign-in refuses a removed membership with the same reason as a missing one", async () => {
  const { store, sessions } = setup();
  store.memberships.set(key(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
    removedAt: "2025-12-31T00:00:00.000Z",
  });

  const result = await sessions.signIn({
    deviceId: DEVICE_A,
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });

  assert.deepEqual(result, { ok: false, reason: "not_found" });
});

test("sign-in refuses a role the membership does not hold", async () => {
  const { store, sessions } = setup();
  store.memberships.set(key(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "viewer",
  });

  const result = await sessions.signIn({
    deviceId: DEVICE_A,
    userId: USER,
    workspaceId: WORKSPACE,
    role: "owner",
  });

  assert.deepEqual(result, { ok: false, reason: "forbidden" });
});

test("sign-out revokes one device and leaves another device of the user working", async () => {
  const { store, tokens, sessions } = setup();
  store.memberships.set(key(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });

  const first = await sessions.signIn({
    deviceId: DEVICE_A,
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });
  const second = await sessions.signIn({
    deviceId: DEVICE_B,
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });
  assert.ok(first.ok && second.ok);

  await sessions.signOut(DEVICE_A);

  assert.equal(await tokens.verifyAccess(first.issued.accessToken), undefined);
  assert.ok(await tokens.verifyAccess(second.issued.accessToken));
  assert.equal(store.devices.get(DEVICE_A)?.revokedAt, START);
});

test("revokeAllForUser revokes every device of that user and nobody else's", async () => {
  const { store, tokens, sessions } = setup();
  store.memberships.set(key(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });
  store.memberships.set(key(OTHER_USER, WORKSPACE), {
    userId: OTHER_USER,
    workspaceId: WORKSPACE,
    role: "viewer",
  });

  const first = await sessions.signIn({
    deviceId: DEVICE_A,
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });
  const second = await sessions.signIn({
    deviceId: DEVICE_B,
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });
  const other = await sessions.signIn({
    deviceId: "55555555-5555-4555-8555-555555555555" as DeviceId,
    userId: OTHER_USER,
    workspaceId: WORKSPACE,
    role: "viewer",
  });
  assert.ok(first.ok && second.ok && other.ok);

  await sessions.revokeAllForUser(USER);

  assert.equal(await tokens.verifyAccess(first.issued.accessToken), undefined);
  assert.equal(await tokens.verifyAccess(second.issued.accessToken), undefined);
  assert.ok(await tokens.verifyAccess(other.issued.accessToken));
});
