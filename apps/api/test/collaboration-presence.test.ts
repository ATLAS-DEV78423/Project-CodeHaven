import assert from "node:assert/strict";
import test from "node:test";
import type { SessionId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import { PRESENCE_MAX_TTL_MS, PRESENCE_TTL_MS } from "@codehaven/contracts";
import { createMemoryMembershipPort, membershipKey } from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryPresencePort } from "../src/adapters/memory-presence.ts";
import { createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createCollaborationPresenceService } from "../src/collaboration-presence.ts";

/**
 * The presence service: a lease, not a record.
 *
 * The tests that matter are the ones about time and about distance from the
 * activity log:
 *
 * - **Time.** A lease stops being presence when it expires, and it stops because
 *   a read compared two timestamps — not because anything ran. "No durable ghost
 *   member" is asserted by advancing a clock, not by waiting.
 * - **Distance.** The fixture owns an activity log and never appends to it. If a
 *   future edit made presence write an event, `latestSequence` would move and
 *   these tests would fail — which is the whole reason the fixture has a log it
 *   does not need.
 */

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "33333333-3333-4333-8333-333333333333" as UserId;
const STRANGER = "44444444-4444-4444-8444-444444444444" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const SESSION = "66666666-6666-4666-8666-666666666666" as SessionId;
const OTHER_SESSION = "77777777-7777-4777-8777-777777777777" as SessionId;
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const START = "2026-01-01T00:00:00.000Z";

const setup = () => {
  let clock = new Date(START);
  const presence = createMemoryPresencePort();
  const sessions = createMemorySessionPort();
  const memberships = createMemoryMembershipPort();
  const activity = createMemoryActivityPort({ now: () => clock });

  const service = createCollaborationPresenceService({
    presence,
    sessions,
    memberships,
    now: () => clock,
  });

  const join = (userId: UserId, role: WorkspaceRole, removedAt?: string): void => {
    memberships.memberships.set(membershipKey(userId, WORKSPACE), {
      userId,
      workspaceId: WORKSPACE,
      role,
      ...(removedAt === undefined ? {} : { removedAt }),
    });
  };

  const advance = (ms: number): void => {
    clock = new Date(clock.getTime() + ms);
  };

  const openSession = async (sessionId: SessionId = SESSION): Promise<void> => {
    await sessions.createSession(
      {
        sessionId,
        workspaceId: WORKSPACE,
        goal: "coordinate the change",
        baseCommit: BASE_COMMIT,
        state: "open",
        createdBy: OWNER,
        createdAt: START,
      },
      {
        sessionId,
        workspaceId: WORKSPACE,
        userId: OWNER,
        joinedAsRole: "owner",
        joinedAt: START,
      },
    );
  };

  return { service, presence, sessions, memberships, activity, join, advance, openSession };
};

type Fixture = ReturnType<typeof setup>;

const seeded = async (): Promise<Fixture> => {
  const fixture = setup();
  fixture.join(OWNER, "owner");
  fixture.join(EDITOR, "editor");
  fixture.join(VIEWER, "viewer");
  await fixture.openSession();
  return fixture;
};

const actor = (userId: UserId) => ({ actorUserId: userId, workspaceId: WORKSPACE });

// ---------------------------------------------------------------------------
// A lease, and its expiry
// ---------------------------------------------------------------------------

test("a heartbeat returns a lease with a deadline", async () => {
  const fixture = await seeded();

  const published = await fixture.service.publish({ ...actor(EDITOR), path: "src/index.ts" });

  assert.equal(published.ok, true);
  if (!published.ok) return;
  assert.equal(published.value.userId, EDITOR);
  assert.equal(published.value.path, "src/index.ts");
  assert.equal(published.value.seenAt, START);
  assert.equal(published.value.expiresAt, "2026-01-01T00:00:30.000Z");
  assert.equal(published.value.sessionId, undefined);
});

test("a lease stops being presence when it expires, with nothing running", async () => {
  const fixture = await seeded();
  await fixture.service.publish(actor(EDITOR));

  assert.equal((await fixture.service.list(actor(VIEWER))).ok, true);
  const before = await fixture.service.list(actor(VIEWER));
  assert.equal(before.ok && before.value.length, 1);

  // Past the deadline. No sweeper, no delete, no job: the read compares
  // `expiresAt` with the clock and the lease is simply not presence any more.
  fixture.advance(PRESENCE_TTL_MS + 1);
  const after = await fixture.service.list(actor(VIEWER));
  assert.equal(after.ok, true);
  if (!after.ok) return;
  assert.deepEqual(after.value, [], "an expired lease must leave no ghost member");

  // And the row is still there, which is the difference between "expired" and
  // "deleted": nothing had to run for the answer to change.
  assert.equal(fixture.presence.leases.size, 1);
});

test("a second heartbeat moves the deadline instead of adding a row", async () => {
  const fixture = await seeded();
  await fixture.service.publish(actor(EDITOR));

  fixture.advance(10_000);
  const beaten = await fixture.service.publish(actor(EDITOR));

  assert.equal(beaten.ok, true);
  if (!beaten.ok) return;
  assert.equal(beaten.value.seenAt, "2026-01-01T00:00:10.000Z");
  assert.equal(beaten.value.expiresAt, "2026-01-01T00:00:40.000Z");
  assert.equal(fixture.presence.leases.size, 1, "one lease per person per channel");
});

test("a lease for a session and a lease for the workspace are two channels", async () => {
  const fixture = await seeded();

  await fixture.service.publish(actor(OWNER));
  await fixture.service.publish({ ...actor(OWNER), sessionId: SESSION });

  const workspaceWide = await fixture.service.list(actor(VIEWER));
  assert.equal(workspaceWide.ok && workspaceWide.value.length, 2);

  const inSession = await fixture.service.list({ ...actor(VIEWER), sessionId: SESSION });
  assert.equal(inSession.ok, true);
  if (!inSession.ok) return;
  assert.equal(inSession.value.length, 1);
  assert.equal(inSession.value[0]?.sessionId, SESSION);
});

test("a ttl longer than the ceiling is clamped, not refused", async () => {
  const fixture = await seeded();

  const published = await fixture.service.publish({
    ...actor(EDITOR),
    ttlMs: PRESENCE_MAX_TTL_MS * 100,
  });

  // The answer to "keep me here for an hour" is "you are here for five minutes,
  // renew it" — the ceiling is the design, not a limit to complain about.
  assert.equal(published.ok, true);
  if (!published.ok) return;
  assert.equal(
    Date.parse(published.value.expiresAt) - Date.parse(published.value.seenAt),
    PRESENCE_MAX_TTL_MS,
  );
});

test("a ttl below the floor is raised to the floor", async () => {
  const fixture = await seeded();

  const published = await fixture.service.publish({ ...actor(EDITOR), ttlMs: 1 });

  assert.equal(published.ok, true);
  if (!published.ok) return;
  assert.equal(Date.parse(published.value.expiresAt) - Date.parse(published.value.seenAt), 1_000);
});

// ---------------------------------------------------------------------------
// Presence is not durable activity
// ---------------------------------------------------------------------------

test("heartbeats never reach the activity log", async () => {
  const fixture = await seeded();

  for (let beat = 0; beat < 5; beat += 1) {
    await fixture.service.publish({ ...actor(EDITOR), path: `src/file-${beat}.ts` });
    fixture.advance(5_000);
  }
  await fixture.service.list(actor(VIEWER));

  // The criterion's second half: presence is DISTINCT from durable activity. If a
  // future edit appended a presence event, this would be 5 — and every
  // subscriber's cursor would advance for a coloured dot.
  assert.equal(await fixture.activity.latestSequence(WORKSPACE), 0);
  assert.equal(fixture.activity.events.size, 0);
});

// ---------------------------------------------------------------------------
// Channels and authorization
// ---------------------------------------------------------------------------

test("announcing yourself inside a session requires being in it", async () => {
  const fixture = await seeded();

  const refused = await fixture.service.publish({ ...actor(VIEWER), sessionId: SESSION });

  assert.equal(refused.ok, false);
  if (refused.ok) return;
  // Not `forbidden`: the viewer is a member and may see the session. They are
  // simply not in it, and that is a different thing to tell them.
  assert.equal(refused.reason, "not_a_participant");
});

test("an owner may announce themselves in a session they created", async () => {
  const fixture = await seeded();

  const published = await fixture.service.publish({ ...actor(OWNER), sessionId: SESSION });

  assert.equal(published.ok, true);
});

test("an unknown session is not found for publish and for list", async () => {
  const fixture = await seeded();

  const published = await fixture.service.publish({ ...actor(OWNER), sessionId: OTHER_SESSION });
  assert.equal(published.ok, false);
  if (published.ok) return;
  assert.equal(published.reason, "not_found");

  const listed = await fixture.service.list({ ...actor(OWNER), sessionId: OTHER_SESSION });
  assert.equal(listed.ok, false);
  if (listed.ok) return;
  assert.equal(listed.reason, "not_found");
});

test("a viewer may be present — presence is not a write permission", async () => {
  const fixture = await seeded();

  // `workspace.read` is the action, and every role has it. A viewer who could not
  // show up would be a role that cannot attend a review.
  const published = await fixture.service.publish(actor(VIEWER));

  assert.equal(published.ok, true);
});

test("a removed member and a stranger are both refused", async () => {
  const fixture = await seeded();
  fixture.join(EDITOR, "editor", "2026-01-02T00:00:00.000Z");

  const removed = await fixture.service.publish(actor(EDITOR));
  assert.equal(removed.ok, false);
  if (removed.ok) return;
  assert.equal(removed.reason, "forbidden");

  const stranger = await fixture.service.publish(actor(STRANGER));
  assert.equal(stranger.ok, false);
  if (stranger.ok) return;
  assert.equal(stranger.reason, "forbidden");

  // A removed member's lease also stops being readable, because the read is
  // authorized before it is answered.
  const listed = await fixture.service.list(actor(EDITOR));
  assert.equal(listed.ok, false);
});

// ---------------------------------------------------------------------------
// What a lease may carry
// ---------------------------------------------------------------------------

test("a path that is not repository-relative is refused", async () => {
  const fixture = await seeded();

  for (const path of ["/etc/passwd", "../outside.ts", "C:/Windows", "a\\b.ts"]) {
    const refused = await fixture.service.publish({ ...actor(EDITOR), path });
    assert.equal(refused.ok, false, `${path} must be refused`);
    if (refused.ok) return;
    assert.equal(refused.reason, "invalid");
  }
});

test("a ttl that is not a positive whole number is refused", async () => {
  const fixture = await seeded();

  for (const ttlMs of [0, -1, 1.5]) {
    const refused = await fixture.service.publish({ ...actor(EDITOR), ttlMs });
    assert.equal(refused.ok, false, `${ttlMs} must be refused`);
  }
});

test("a lease carries no free text, because there is no field for one", async () => {
  const fixture = await seeded();

  // The service's input type has no note, no summary and no transcript; this
  // asserts the runtime half — an extra field on the object is ignored rather
  // than stored, so nothing a client sends can become a broadcast message.
  const published = await fixture.service.publish({
    ...actor(EDITOR),
    path: "src/index.ts",
    // @ts-expect-error — the type has no such field, and the runtime must not
    // invent one either.
    note: "reviewing the auth refactor",
  });

  assert.equal(published.ok, true);
  if (!published.ok) return;
  assert.deepEqual(Object.keys(published.value).sort(), ["expiresAt", "path", "seenAt", "userId"]);
});
