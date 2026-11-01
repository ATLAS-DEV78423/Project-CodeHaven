import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import test from "node:test";
import type { DeviceId, UserId, WorkspaceId } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createTokenService, type TokenService } from "../src/auth/tokens.ts";
import { UNAUTHORIZED_MESSAGE } from "../src/errors.ts";
import { authenticate } from "../src/middleware/authenticate.ts";

const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const DEVICE = "33333333-3333-4333-8333-333333333333" as DeviceId;
const START = "2026-01-01T00:00:00.000Z";

const EXPECTED = { code: "unauthorized", message: UNAUTHORIZED_MESSAGE };

const setup = () => {
  let clock = new Date(START);
  const memberships = createMemoryMembershipPort();
  memberships.memberships.set(membershipKey(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });
  const tokens = createTokenService({
    port: createMemoryTokenPort({ memberships: memberships.memberships }),
    now: () => clock,
  });
  const advance = (ms: number): void => {
    clock = new Date(clock.getTime() + ms);
  };
  return { tokens, memberships, advance };
};

/** Only `headers` is read, so a header bag is a complete stand-in. */
const request = (authorization?: string): IncomingMessage => {
  const headers: Record<string, string> = {};
  if (authorization !== undefined) {
    headers.authorization = authorization;
  }
  return { headers } as unknown as IncomingMessage;
};

const signIn = (tokens: TokenService) =>
  tokens.issue({ deviceId: DEVICE, userId: USER, workspaceId: WORKSPACE, role: "editor" });

test("a valid bearer token produces the actor and its device", async () => {
  const { tokens, memberships } = setup();
  const issued = await signIn(tokens);

  const result = await authenticate(request(`Bearer ${issued.accessToken}`), {
    tokens,
    memberships,
  });

  assert.ok(result.ok);
  assert.deepEqual(result.actor, { userId: USER, workspaceId: WORKSPACE, role: "editor" });
  assert.equal(result.deviceId, DEVICE);
});

test("the bearer scheme is matched case-insensitively", async () => {
  const { tokens, memberships } = setup();
  const issued = await signIn(tokens);

  const result = await authenticate(request(`bearer ${issued.accessToken}`), {
    tokens,
    memberships,
  });

  assert.ok(result.ok);
});

test("a missing header is unauthorized", async () => {
  const { tokens, memberships } = setup();

  const result = await authenticate(request(), { tokens, memberships });

  assert.equal(result.ok, false);
  assert.deepEqual(result.ok ? undefined : result.response.body, EXPECTED);
});

test("malformed headers are unauthorized with the same envelope", async () => {
  const { tokens, memberships } = setup();
  const issued = await signIn(tokens);

  const headers = [
    "",
    "Bearer",
    "Bearer ",
    "Bearer    ",
    `Token ${issued.accessToken}`,
    `Basic ${issued.accessToken}`,
    `Bearer ${issued.accessToken} extra`,
  ];

  for (const header of headers) {
    const result = await authenticate(request(header), { tokens, memberships });
    assert.equal(result.ok, false, `header ${JSON.stringify(header)} was accepted`);
    assert.deepEqual(result.ok ? undefined : result.response.body, EXPECTED);
    assert.equal(result.ok ? undefined : result.response.status, 401);
  }
});

test("an unknown token is unauthorized with the same envelope", async () => {
  const { tokens, memberships } = setup();
  await signIn(tokens);

  const result = await authenticate(request("Bearer not-a-real-token"), { tokens, memberships });

  assert.equal(result.ok, false);
  assert.deepEqual(result.ok ? undefined : result.response.body, EXPECTED);
});

test("an expired token is unauthorized with the same envelope", async () => {
  const { tokens, memberships, advance } = setup();
  const issued = await signIn(tokens);

  advance(15 * 60 * 1000);

  const result = await authenticate(request(`Bearer ${issued.accessToken}`), {
    tokens,
    memberships,
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.ok ? undefined : result.response.body, EXPECTED);
});

test("a revoked token is unauthorized with the same envelope", async () => {
  const { tokens, memberships } = setup();
  const issued = await signIn(tokens);
  await tokens.revokeDevice(DEVICE);

  const result = await authenticate(request(`Bearer ${issued.accessToken}`), {
    tokens,
    memberships,
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.ok ? undefined : result.response.body, EXPECTED);
});

test("a demotion takes effect on the next request, not on the next sign-in", async () => {
  const { tokens, memberships } = setup();
  const issued = await signIn(tokens);

  memberships.memberships.set(membershipKey(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "viewer",
  });

  const result = await authenticate(request(`Bearer ${issued.accessToken}`), {
    tokens,
    memberships,
  });

  assert.ok(result.ok);
  assert.equal(result.actor.role, "viewer");
});

test("a device whose membership is gone is unauthorized", async () => {
  const { tokens, memberships } = setup();
  const issued = await signIn(tokens);

  memberships.memberships.delete(membershipKey(USER, WORKSPACE));

  const result = await authenticate(request(`Bearer ${issued.accessToken}`), {
    tokens,
    memberships,
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.ok ? undefined : result.response.body, EXPECTED);
});
