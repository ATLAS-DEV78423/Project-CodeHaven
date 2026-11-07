import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  type AgentState,
  LANE_EVENT_PAGE_LIMIT,
  type LaneEventRecord,
  type LaneId,
  type SessionId,
  type UserId,
  type WorkspaceId,
  type WorkspaceRole,
} from "@codehaven/contracts";
import { createMemoryMembershipPort, membershipKey } from "../src/adapters/memory.ts";
import { createMemoryLaneEventsPort } from "../src/adapters/memory-lane-events.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createLaneEventService } from "../src/lane-events.ts";

/**
 * The lane-event service and its in-memory adapter.
 *
 * These are the invariants ADR-0009 §3 and §4 say a durable append must have,
 * asserted where they are decided rather than only where they are stored:
 *
 * - a retry is a duplicate that returns the original row and allocates nothing;
 * - a reused event id with different content is a conflict;
 * - a run sequence is contiguous, and a new run starts at one;
 * - `laneSequence` strictly increases and nothing renumbers it;
 * - the lane projection moves and `coordinationState` never does;
 * - a foreign id is indistinguishable from an absent one.
 *
 * The Postgres adapter is measured against this file, which is why the memory
 * adapter is wired with the same lane store the service reads — the projection
 * write lives in the adapter in both implementations.
 */

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const OTHER_EDITOR = "33333333-3333-4333-8333-333333333333" as UserId;
const VIEWER = "44444444-4444-4444-8444-444444444444" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const SESSION = "66666666-6666-4666-8666-666666666666" as SessionId;
const OTHER_SESSION = "77777777-7777-4777-8777-777777777777" as SessionId;
const LANE = "88888888-8888-4888-8888-888888888888" as LaneId;
const OTHER_LANE = "99999999-9999-4999-8999-999999999999" as LaneId;
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const START = "2026-01-01T00:00:00.000Z";

const CAPABILITIES = {
  structuredEvents: true,
  approvals: true,
  cancellation: true,
  resume: false,
  hooks: false,
  modelSelection: true,
  transcriptExport: true,
  localOnly: true,
  memoryContext: true,
  structuredMemoryProposals: false,
} as const;

type Json = Record<string, unknown>;

const setup = () => {
  const clock = new Date(START);
  const memberships = createMemoryMembershipPort();
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const laneEvents = createMemoryLaneEventsPort({ lanes, now: () => clock });

  const service = createLaneEventService({
    laneEvents,
    sessions,
    lanes,
    memberships,
  });

  const join = (userId: UserId, role: WorkspaceRole): void => {
    memberships.memberships.set(membershipKey(userId, WORKSPACE), {
      userId,
      workspaceId: WORKSPACE,
      role,
    });
  };

  const openSession = async (): Promise<void> => {
    await sessions.createSession(
      {
        sessionId: SESSION,
        workspaceId: WORKSPACE,
        goal: "run the agent",
        baseCommit: BASE_COMMIT,
        state: "open",
        createdBy: OWNER,
        createdAt: START,
      },
      {
        sessionId: SESSION,
        workspaceId: WORKSPACE,
        userId: OWNER,
        joinedAsRole: "owner",
        joinedAt: START,
      },
    );
    for (const [userId, role] of [
      [EDITOR, "editor"],
      [VIEWER, "viewer"],
    ] as const) {
      await sessions.addParticipant({
        sessionId: SESSION,
        workspaceId: WORKSPACE,
        userId,
        joinedAsRole: role,
        joinedAt: START,
      });
    }
    await lanes.saveLane({
      laneId: LANE,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      actorId: EDITOR,
      providerId: "opencode",
      capabilities: CAPABILITIES,
      agentStatus: "idle",
      coordinationState: "active",
      joinedAt: START,
    });
  };

  return { service, laneEvents, lanes, sessions, memberships, join, openSession };
};

type Fixture = ReturnType<typeof setup>;

const seeded = async (): Promise<Fixture> => {
  const fixture = setup();
  fixture.join(OWNER, "owner");
  fixture.join(EDITOR, "editor");
  fixture.join(OTHER_EDITOR, "editor");
  fixture.join(VIEWER, "viewer");
  await fixture.openSession();
  return fixture;
};

const actor = (userId: UserId) => ({ actorUserId: userId, workspaceId: WORKSPACE });

/** A valid envelope. Every field is overridable; the id is fresh by default. */
const envelope = (overrides: Json = {}): Json => ({
  eventId: randomUUID(),
  runId: randomUUID(),
  runSequence: 1,
  type: "session_started",
  agentState: "running",
  occurredAt: START,
  ...overrides,
});

const append = (
  fixture: Fixture,
  overrides: Json = {},
  userId: UserId = EDITOR,
  laneId: LaneId = LANE,
) =>
  fixture.service.append({
    ...actor(userId),
    sessionId: SESSION,
    laneId,
    event: envelope(overrides),
  });

const stored = (fixture: Fixture): LaneEventRecord[] => [...fixture.laneEvents.events];

// ---------------------------------------------------------------------------
// Ordering and idempotency
// ---------------------------------------------------------------------------

test("appends in lane order and projects the lane, never its coordination state", async () => {
  const fixture = await seeded();
  const runId = randomUUID();

  const first = await append(fixture, { runId });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.value.laneSequence, 1);
  assert.equal(first.value.recordedAt, START);
  assert.equal(first.value.runId !== undefined, true, "the opaque run id is preserved");
  assert.equal(fixture.lanes.lanes.get(LANE)?.agentStatus, "working");

  const second = await append(fixture, { runId, runSequence: 2, type: "status_changed" });
  assert.equal(second.ok && second.value.laneSequence, 2, "the cursor strictly increases");

  // `coordination_state` belongs to the engine. An agent event that moved it
  // could release another lane's claim, which is the seam this assertion keeps.
  assert.equal(fixture.lanes.lanes.get(LANE)?.coordinationState, "active");
  assert.deepEqual(
    stored(fixture).map((event) => event.laneSequence),
    [1, 2],
  );
});

test("an identical retry returns the original row and allocates no new sequence", async () => {
  const fixture = await seeded();
  const sent = envelope();
  const first = await fixture.service.append({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    event: sent,
  });
  assert.equal(first.ok, true);

  const retried = await fixture.service.append({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    event: sent,
  });
  assert.equal(retried.ok, true);
  if (!first.ok || !retried.ok) return;
  assert.deepEqual(retried.value, first.value, "the original row comes back unchanged");
  assert.equal(stored(fixture).length, 1, "a retry stores nothing");
});

test("browser activity projects running and participates in retry identity", async () => {
  const fixture = await seeded();
  const sent = envelope({ type: "browser_activity", browserActivity: "started" });
  const first = await fixture.service.append({ ...actor(EDITOR), sessionId: SESSION, laneId: LANE, event: sent });
  assert.equal(first.ok, true);
  assert.equal(fixture.lanes.lanes.get(LANE)?.agentStatus, "working");
  const changedRetry = await fixture.service.append({
    ...actor(EDITOR), sessionId: SESSION, laneId: LANE,
    event: { ...sent, browserActivity: "finished" },
  });
  assert.equal(changedRetry.ok, false);
  if (!changedRetry.ok) assert.equal(changedRetry.reason, "conflict");
});

test("a reused event id with different content conflicts", async () => {
  const fixture = await seeded();
  const eventId = randomUUID();
  await append(fixture, { eventId });

  const reused = await append(fixture, { eventId, detail: "a different status line" });
  assert.equal(reused.ok, false);
  if (reused.ok) return;
  assert.equal(reused.reason, "conflict");
  assert.equal(
    reused.ok === false && "conflict" in reused ? reused.conflict : undefined,
    "event_id_reused",
  );
  assert.equal(stored(fixture).length, 1, "the second row is not stored");
});

test("a run sequence gap or repeat conflicts, and a new run starts at one", async () => {
  const fixture = await seeded();
  const runId = randomUUID();
  await append(fixture, { runId, runSequence: 1 });
  await append(fixture, { runId, runSequence: 2, type: "status_changed" });

  const gap = await append(fixture, { runId, runSequence: 4, type: "status_changed" });
  assert.equal(gap.ok === false && gap.reason, "conflict");
  assert.equal(
    gap.ok === false && "conflict" in gap ? gap.conflict : undefined,
    "run_sequence_conflict",
  );

  const repeat = await append(fixture, { runId, runSequence: 2, type: "progress_summary" });
  assert.equal(repeat.ok === false && repeat.reason, "conflict");

  // A resumed execution gets a fresh run id (ADR-0009 §4) and starts again at 1.
  const resumed = await append(fixture, { runId: randomUUID(), runSequence: 1 });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.ok && resumed.value.laneSequence, 3, "the lane cursor did not renumber");
});

test("a lane that has left refuses a new event but stays idempotent for a retry", async () => {
  const fixture = await seeded();
  const sent = envelope();
  await fixture.service.append({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    event: sent,
  });

  await fixture.lanes.markLaneLeft(WORKSPACE, LANE, START);

  const retried = await fixture.service.append({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    event: sent,
  });
  assert.equal(retried.ok, true, "an in-flight retry survives the lane leaving");

  const fresh = await append(fixture, { runSequence: 2, type: "status_changed" });
  assert.equal(fresh.ok === false && fresh.reason, "conflict");
  assert.equal(fresh.ok === false && "conflict" in fresh ? fresh.conflict : undefined, "lane_left");
});

// ---------------------------------------------------------------------------
// Scope and authorization
// ---------------------------------------------------------------------------

test("a foreign session or lane is answered exactly like an absent one", async () => {
  const fixture = await seeded();

  const absentLane = await append(fixture, {}, EDITOR, randomUUID() as LaneId);
  assert.equal(absentLane.ok === false && absentLane.reason, "not_found");

  // A lane in another session, addressed through this one, is not found either.
  await fixture.sessions.createSession(
    {
      sessionId: OTHER_SESSION,
      workspaceId: WORKSPACE,
      goal: "another session",
      baseCommit: BASE_COMMIT,
      state: "open",
      createdBy: OWNER,
      createdAt: START,
    },
    {
      sessionId: OTHER_SESSION,
      workspaceId: WORKSPACE,
      userId: OWNER,
      joinedAsRole: "owner",
      joinedAt: START,
    },
  );
  await fixture.lanes.saveLane({
    laneId: OTHER_LANE,
    workspaceId: WORKSPACE,
    sessionId: OTHER_SESSION,
    actorId: EDITOR,
    providerId: "opencode",
    capabilities: CAPABILITIES,
    agentStatus: "idle",
    coordinationState: "active",
    joinedAt: START,
  });

  const foreign = await append(fixture, {}, EDITOR, OTHER_LANE);
  assert.equal(foreign.ok === false && foreign.reason, "not_found");
  assert.deepEqual(
    { ok: foreign.ok, reason: foreign.ok ? undefined : foreign.reason },
    { ok: absentLane.ok, reason: absentLane.ok ? undefined : absentLane.reason },
    "a foreign lane must not be distinguishable from an absent one",
  );
});

test("only the lane's actor may append, and only while they are a live participant", async () => {
  const fixture = await seeded();

  // The owner may update the session, but the lane belongs to the editor.
  const notTheActor = await append(fixture, {}, OWNER);
  assert.equal(notTheActor.ok === false && notTheActor.reason, "forbidden");

  // An editor in the workspace who was never added to this session.
  const notParticipant = await append(fixture, {}, OTHER_EDITOR);
  assert.equal(notParticipant.ok === false && notParticipant.reason, "forbidden");

  // A viewer fails the session-update gate outright.
  const viewer = await append(fixture, {}, VIEWER);
  assert.equal(viewer.ok === false && viewer.reason, "forbidden");

  assert.equal(stored(fixture).length, 0, "no refusal stored anything");
});

test("any member may replay the lane, and the read must name the same session", async () => {
  const fixture = await seeded();
  await append(fixture);

  const read = await fixture.service.read({
    ...actor(VIEWER),
    sessionId: SESSION,
    laneId: LANE,
    after: 0,
    limit: 10,
  });
  assert.equal(read.ok, true);
  assert.equal(read.ok && read.value.events.length, 1);

  const wrongSession = await fixture.service.read({
    ...actor(VIEWER),
    sessionId: OTHER_SESSION,
    laneId: LANE,
    after: 0,
    limit: 10,
  });
  assert.equal(wrongSession.ok, false);
  assert.equal(wrongSession.ok === false ? wrongSession.reason : undefined, "not_found");
});

// ---------------------------------------------------------------------------
// Lifecycle and replay
// ---------------------------------------------------------------------------

test("a closed session still replays but refuses a new run", async () => {
  const fixture = await seeded();
  await append(fixture);
  await fixture.sessions.closeSession(WORKSPACE, SESSION, START);

  const restarted = await append(fixture, { runId: randomUUID(), runSequence: 1 });
  assert.equal(restarted.ok === false && restarted.reason, "session_closed");

  const read = await fixture.service.read({
    ...actor(VIEWER),
    sessionId: SESSION,
    laneId: LANE,
    after: 0,
    limit: 10,
  });
  assert.equal(read.ok, true, "a closed session remains readable for replay");
  assert.equal(read.ok && read.value.events.length, 1);
});

test("replay pages by cursor, reports the latest and clamps the page size", async () => {
  const fixture = await seeded();
  const runId = randomUUID();
  for (let index = 1; index <= 3; index += 1) {
    await append(fixture, {
      runId,
      runSequence: index,
      type: index === 1 ? "session_started" : "status_changed",
    });
  }

  const first = await fixture.service.read({
    ...actor(VIEWER),
    sessionId: SESSION,
    laneId: LANE,
    after: 0,
    limit: 2,
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.deepEqual(
    first.value.events.map((event) => event.laneSequence),
    [1, 2],
  );
  assert.equal(first.value.nextCursor, 2);
  assert.equal(first.value.latest, 3);
  assert.equal(first.value.caughtUp, false);

  const rest = await fixture.service.read({
    ...actor(VIEWER),
    sessionId: SESSION,
    laneId: LANE,
    after: first.value.nextCursor,
    limit: 2,
  });
  assert.equal(rest.ok && rest.value.events.length, 1);
  assert.equal(rest.ok && rest.value.caughtUp, true);

  const oversized = await fixture.service.read({
    ...actor(VIEWER),
    sessionId: SESSION,
    laneId: LANE,
    after: 0,
    limit: LANE_EVENT_PAGE_LIMIT * 100,
  });
  assert.equal(oversized.ok, true, "a page larger than the ceiling is clamped, not refused");
});

test("the projection follows the event type and never invents a completion", async () => {
  const fixture = await seeded();
  const runId = randomUUID();
  await append(fixture, { runId, type: "session_started", agentState: "running" });
  assert.equal(fixture.lanes.lanes.get(LANE)?.agentStatus, "working");

  await append(fixture, {
    runId,
    runSequence: 2,
    type: "approval_waiting",
    agentState: "waiting-approval",
  });
  assert.equal(fixture.lanes.lanes.get(LANE)?.agentStatus, "waiting");

  // A provider error is evidence, not a terminal outcome. The lane keeps the
  // state it had; the run lifecycle keeps the distinction.
  await append(fixture, {
    runId,
    runSequence: 3,
    type: "session_error",
    agentState: "failed" as AgentState,
  });
  assert.equal(fixture.lanes.lanes.get(LANE)?.agentStatus, "waiting");

  await append(fixture, {
    runId,
    runSequence: 4,
    type: "session_finished",
    agentState: "completed",
  });
  assert.equal(fixture.lanes.lanes.get(LANE)?.agentStatus, "idle");
});

// ---------------------------------------------------------------------------
// The privacy boundary
// ---------------------------------------------------------------------------

test("a rejected envelope is invalid and its value is never echoed", async () => {
  const fixture = await seeded();

  const absolute = await append(fixture, { changedPaths: ["/home/someone/secret.ts"] });
  assert.equal(absolute.ok === false && absolute.reason, "invalid");
  assert.ok(!JSON.stringify(absolute).includes("secret.ts"), "a refused path is not echoed");

  const unknownKey = await append(fixture, { prompt: "a transcript that must not travel" });
  assert.equal(unknownKey.ok === false && unknownKey.reason, "invalid");
  assert.ok(!JSON.stringify(unknownKey).includes("transcript"));

  const badSequence = await append(fixture, { runSequence: 0 });
  assert.equal(badSequence.ok === false && badSequence.reason, "invalid");
  assert.equal(stored(fixture).length, 0);
});
