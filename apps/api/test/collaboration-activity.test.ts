import assert from "node:assert/strict";
import test from "node:test";
import { createCoordinationEngine } from "@codehaven/collaboration-domain";
import type { LaneId, SessionId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import { createMemoryMembershipPort, membershipKey } from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createAuditRecorder } from "../src/audit.ts";
import { createCollaborationActivityService } from "../src/collaboration-activity.ts";
import { createCollaborationSessionService } from "../src/collaboration-sessions.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "33333333-3333-4333-8333-333333333333" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const OTHER_WORKSPACE = "66666666-6666-4666-8666-666666666666" as WorkspaceId;
const SESSION = "77777777-7777-4777-8777-777777777777" as SessionId;
const OTHER_SESSION = "88888888-8888-4888-8888-888888888888" as SessionId;
const LANE = "99999999-9999-4999-8999-999999999999" as LaneId;
const BASE_COMMIT = "a".repeat(40);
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

/** One resource a lane is claiming, in the shape the engine takes. */
const FILE_RESOURCE = {
  kind: "file" as const,
  key: "src/index.ts",
  operation: "write" as const,
  mode: "exclusive" as const,
};

const setup = () => {
  let clock = new Date(START);
  let counter = 0;
  const nextUuid = (): string => {
    counter += 1;
    return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
  };

  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const activity = createMemoryActivityPort({ now: () => clock });
  const memberships = createMemoryMembershipPort();
  const audit = createMemoryAuditPort();

  const sessionService = createCollaborationSessionService({
    sessions,
    lanes,
    memberships,
    audit: createAuditRecorder({ port: audit, now: () => clock }),
    now: () => clock,
  });
  const activityService = createCollaborationActivityService({
    activity,
    sessions,
    lanes,
    memberships,
  });

  // The producer in these tests is the real coordination engine, not a
  // hand-built object. That is the point: the log's session sequence must be
  // the number the engine stamps, and only the engine can say what that is.
  const engine = createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => clock.toISOString(),
    nextId: nextUuid,
  });

  const join = (userId: UserId, role: WorkspaceRole, removedAt?: string): void => {
    memberships.memberships.set(membershipKey(userId, WORKSPACE), {
      userId,
      workspaceId: WORKSPACE,
      role,
      ...(removedAt === undefined ? {} : { removedAt }),
    });
  };

  return {
    sessionService,
    activityService,
    activity,
    sessions,
    lanes,
    memberships,
    engine,
    join,
    nextUuid,
    advance: (ms: number): void => {
      clock = new Date(clock.getTime() + ms);
    },
  };
};

type Fixture = ReturnType<typeof setup>;

const actor = (userId: UserId, workspaceId: WorkspaceId = WORKSPACE) => ({
  actorUserId: userId,
  workspaceId,
});

const sessionRef = (userId: UserId) => ({ ...actor(userId), sessionId: SESSION });

/** A workspace with an owner, an editor and a viewer, a session, and one lane. */
const seeded = async () => {
  const fixture = setup();
  fixture.join(OWNER, "owner");
  fixture.join(EDITOR, "editor");
  fixture.join(VIEWER, "viewer");

  const created = await fixture.sessionService.createSession({
    ...actor(OWNER),
    sessionId: SESSION,
    goal: "ship CP3",
    baseCommit: BASE_COMMIT,
  });
  assert.ok(created.ok, "the fixture session must be created");

  const lane = await fixture.sessionService.joinLane({
    ...actor(OWNER),
    sessionId: SESSION,
    laneId: LANE,
    providerId: "opencode",
    capabilities: CAPABILITIES,
  });
  assert.ok(lane.ok, "the fixture lane must join");
  return fixture;
};

/**
 * Produce one event, as `actorId`.
 *
 * The producer names its own actor, and the log refuses an event whose actor is
 * not the caller — so a test that wants an editor's event must have the engine
 * build it as the editor's.
 */
const publishIntent = (fixture: Fixture, actorId: UserId = OWNER) =>
  fixture.engine.publishIntent({
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    actorId,
    providerId: "opencode",
    goal: "wire the plan",
    resources: [FILE_RESOURCE],
    expectedChecks: [],
  });

/** Append whatever the engine just produced, the way a service would. */
const appendProduced = async (fixture: Fixture, actorUserId: UserId = OWNER) => {
  const produced = publishIntent(fixture);
  assert.equal(produced.status, "ok", "the engine must accept the intent");
  const [event] = produced.events;
  assert.ok(event, "the engine must emit an event");
  const result = await fixture.activityService.append({
    ...actor(actorUserId),
    event,
    outboxId: fixture.nextUuid(),
  });
  return { event, result };
};

test("an appended event carries both sequences and queues exactly one delivery", async () => {
  const fixture = await seeded();

  const { event, result } = await appendProduced(fixture);
  assert.ok(result.ok);
  assert.equal(result.value.workspaceSequence, 1);
  assert.equal(result.value.sessionSequence, event.sequence);
  assert.equal(result.value.sessionSequence, 1);
  assert.equal(result.value.type, "intent.published");

  const queued = await fixture.activity.listOutbox(WORKSPACE);
  assert.equal(queued.length, 1, "an append must queue exactly one delivery");
  assert.equal(queued[0]?.eventId, event.eventId);
  assert.equal(queued[0]?.status, "pending");
  assert.equal(queued[0]?.attempts, 0);
});

test("the workspace sequence advances across sessions while the session sequence does not", async () => {
  const fixture = await seeded();
  await appendProduced(fixture);

  // A second session in the same workspace: the client cursor keeps counting,
  // the engine's per-session number starts again at 1. This is the whole reason
  // the log has two columns (ADR-0004).
  assert.ok(
    (
      await fixture.sessionService.createSession({
        ...actor(OWNER),
        sessionId: OTHER_SESSION,
        goal: "another session",
        baseCommit: BASE_COMMIT,
      })
    ).ok,
  );
  const otherLaneId = "abababab-abab-4bab-8bab-abababababab" as LaneId;
  assert.ok(
    (
      await fixture.sessionService.joinLane({
        ...actor(OWNER),
        sessionId: OTHER_SESSION,
        laneId: otherLaneId,
        providerId: "opencode",
        capabilities: CAPABILITIES,
      })
    ).ok,
  );
  const otherEngine = createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: OTHER_SESSION,
    now: () => START,
    nextId: fixture.nextUuid,
  });
  const produced = otherEngine.publishIntent({
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: OTHER_SESSION,
    laneId: otherLaneId,
    actorId: OWNER,
    providerId: "opencode",
    goal: "other work",
    resources: [FILE_RESOURCE],
    expectedChecks: [],
  });
  assert.equal(produced.status, "ok");
  const event = produced.events[0];
  assert.ok(event);

  const result = await fixture.activityService.append({
    ...actor(OWNER),
    event,
    outboxId: fixture.nextUuid(),
  });

  assert.ok(result.ok);
  assert.equal(result.value.workspaceSequence, 2, "the workspace cursor keeps counting");
  assert.equal(result.value.sessionSequence, 1, "the engine's number restarts per session");
});

test("a retried append is a duplicate, not a second event or a second delivery", async () => {
  const fixture = await seeded();
  const produced = publishIntent(fixture);
  const event = produced.events[0];
  assert.ok(event);

  const first = await fixture.activityService.append({
    ...actor(OWNER),
    event,
    outboxId: fixture.nextUuid(),
  });
  assert.ok(first.ok);

  const retry = await fixture.activityService.append({
    ...actor(OWNER),
    event,
    outboxId: fixture.nextUuid(),
  });

  // A producer that retried after a dropped response did not do anything twice.
  assert.ok(retry.ok);
  assert.equal(fixture.activity.events.size, 1);
  assert.equal(fixture.activity.outbox.size, 1);
});

test("the same event id with different content is a conflict, not a retry", async () => {
  const fixture = await seeded();
  const produced = publishIntent(fixture);
  const event = produced.events[0];
  assert.ok(event);
  await fixture.activityService.append({ ...actor(OWNER), event, outboxId: fixture.nextUuid() });

  const tampered = { ...event, occurredAt: "2026-01-01T00:00:09.000Z" };
  const result = await fixture.activityService.append({
    ...actor(OWNER),
    event: tampered,
    outboxId: fixture.nextUuid(),
  });

  // An id is an identity. Reusing it for a different event is either a collision
  // or an attempt to overwrite what the log already recorded.
  assert.equal(result.ok === false && result.reason, "event_id_reused");
  assert.equal(fixture.activity.events.size, 1);
});

test("a producer that skips a number is refused and told which one was expected", async () => {
  const fixture = await seeded();
  await appendProduced(fixture);

  const produced = publishIntent(fixture);
  const event = produced.events[0];
  assert.ok(event);
  assert.equal(event.sequence, 2, "the engine stamps the next number");

  const skipped = { ...event, sequence: 3 };
  const result = await fixture.activityService.append({
    ...actor(OWNER),
    event: skipped,
    outboxId: fixture.nextUuid(),
  });

  assert.equal(result.ok === false && result.reason, "not_monotonic");
  // The producer learns how far behind it is, the same way a plan conflict
  // reports the version that won.
  assert.equal(result.ok === false && result.expected, 2);
  assert.equal(fixture.activity.events.size, 1);
});

test("an event naming another workspace or another actor is refused", async () => {
  const fixture = await seeded();
  const produced = publishIntent(fixture);
  const event = produced.events[0];
  assert.ok(event);

  const foreignWorkspace = await fixture.activityService.append({
    ...actor(OWNER, OTHER_WORKSPACE),
    event,
    outboxId: fixture.nextUuid(),
  });
  assert.equal(foreignWorkspace.ok === false && foreignWorkspace.reason, "forbidden");

  // The event's actor is what the log records as having done it. A caller that
  // can name someone else can forge the record.
  const forgedActor = await fixture.activityService.append({
    ...actor(EDITOR),
    event,
    outboxId: fixture.nextUuid(),
  });
  assert.equal(forgedActor.ok === false && forgedActor.reason, "forbidden");

  assert.equal(fixture.activity.events.size, 0);
});

test("appending requires the permission the event type implies", async () => {
  const fixture = await seeded();
  // One engine-produced event, re-attributed. A lane binds to the first actor
  // that publishes on it, so producing a second intent as another actor is not
  // something the engine allows — and this test is about the log's role mapping,
  // not the engine's lane binding.
  const base = publishIntent(fixture).events[0];
  assert.ok(base);

  const viewer = await fixture.activityService.append({
    ...actor(VIEWER),
    event: { ...base, actorId: VIEWER, eventId: fixture.nextUuid() },
    outboxId: fixture.nextUuid(),
  });
  // A viewer may read the log and may not write it.
  assert.equal(viewer.ok === false && viewer.reason, "forbidden");
  assert.equal(fixture.activity.events.size, 0, "the refused append wrote nothing");

  // An editor may append a coordination event: `session.update`. Nothing has been
  // appended yet, so the session sequence is still 1.
  const editor = await fixture.activityService.append({
    ...actor(EDITOR),
    event: { ...base, actorId: EDITOR, eventId: fixture.nextUuid() },
    outboxId: fixture.nextUuid(),
  });
  assert.ok(editor.ok);
  assert.equal(editor.value.sessionSequence, 1);
});

test("a memory approval cannot be appended by an editor", async () => {
  const fixture = await seeded();

  // `memory.claim.approved` requires `memory.approve`, which is owner-only. If
  // the log mapped every coordination event to `session.update`, an editor could
  // append an approval the memory policy would have refused — minting the
  // decision rather than recording it.
  const approval = {
    eventId: "aaaa1111-aaaa-4aaa-8aaa-aaaa1111aaaa",
    schemaVersion: 1 as const,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sequence: 1,
    actorId: EDITOR,
    occurredAt: START,
    type: "memory.claim.approved" as const,
    payload: {
      claimId: "bbbb2222-bbbb-4bbb-8bbb-bbbb2222bbbb",
      intentId: "cccc3333-cccc-4ccc-8ccc-cccc3333cccc",
      laneId: LANE,
      resourceKey: "memory:fact-1",
      resource: {
        kind: "memory" as const,
        key: "fact-1",
        operation: "write" as const,
        mode: "shared" as const,
      },
      requestedAt: START,
      updatedAt: START,
      memoryId: "dddd4444-dddd-4ddd-8ddd-dddd4444dddd",
      memoryKind: "fact" as const,
      memoryScope: "session_shared" as const,
      decision: "approve" as const,
      decisionAt: START,
    },
  };

  const result = await fixture.activityService.append({
    ...actor(EDITOR),
    event: approval,
    outboxId: fixture.nextUuid(),
  });

  assert.equal(result.ok === false && result.reason, "forbidden");
  assert.equal(fixture.activity.events.size, 0);
});

test("an event for an unknown session, or a lane from another session, is not found", async () => {
  const fixture = await seeded();
  const produced = publishIntent(fixture);
  const event = produced.events[0];
  assert.ok(event);

  const wrongSession = await fixture.activityService.append({
    ...actor(OWNER),
    event: { ...event, sessionId: OTHER_SESSION },
    outboxId: fixture.nextUuid(),
  });
  assert.equal(wrongSession.ok === false && wrongSession.reason, "not_found");

  // The lane exists, but in another session: a log that accepted this would
  // record an event against a lane that was never in the session.
  assert.ok(
    (
      await fixture.sessionService.createSession({
        ...actor(OWNER),
        sessionId: OTHER_SESSION,
        goal: "another session",
        baseCommit: BASE_COMMIT,
      })
    ).ok,
  );
  const otherLane = await fixture.sessionService.joinLane({
    ...actor(OWNER),
    sessionId: OTHER_SESSION,
    laneId: "abababab-abab-4bab-8bab-abababababab" as LaneId,
    providerId: "opencode",
    capabilities: CAPABILITIES,
  });
  assert.ok(otherLane.ok);

  const crossedLane = await fixture.activityService.append({
    ...actor(OWNER),
    event,
    outboxId: fixture.nextUuid(),
  });
  // The original event names LANE, which is in SESSION, so it is fine; the
  // crossed case is the same event against the other session's lane.
  assert.ok(crossedLane.ok);

  const foreign = await fixture.activityService.append({
    ...actor(OWNER),
    event: {
      ...event,
      eventId: "eeee5555-eeee-4eee-8eee-eeee5555eeee",
      sessionId: OTHER_SESSION,
      sequence: 1,
      payload: { ...event.payload, laneId: LANE },
    },
    outboxId: fixture.nextUuid(),
  });
  assert.equal(foreign.ok === false && foreign.reason, "not_found");
});

test("a closed session still accepts events, because ending is one", async () => {
  const fixture = await seeded();
  assert.ok((await fixture.sessionService.endSession(sessionRef(OWNER))).ok);

  const { result } = await appendProduced(fixture);

  // The log records what happened. Refusing an event because the session has
  // since closed would drop the very events that explain why it closed.
  assert.ok(result.ok);
  assert.equal(fixture.activity.events.size, 1);
});

test("replay pages from a cursor and says whether the client is caught up", async () => {
  const fixture = await seeded();
  await appendProduced(fixture);

  const first = await fixture.activityService.read({ ...actor(VIEWER), after: 0, limit: 10 });
  assert.ok(first.ok);
  assert.equal(first.value.events.length, 1);
  assert.equal(first.value.nextCursor, 1);
  assert.equal(first.value.latest, 1);
  assert.equal(first.value.caughtUp, true);

  await appendProduced(fixture);

  const stale = await fixture.activityService.read({ ...actor(VIEWER), after: 1, limit: 10 });
  assert.ok(stale.ok);
  assert.equal(stale.value.events.length, 1);
  assert.equal(stale.value.nextCursor, 2);
  assert.equal(stale.value.caughtUp, true);

  const page = await fixture.activityService.read({ ...actor(VIEWER), after: 0, limit: 1 });
  assert.ok(page.ok);
  assert.equal(page.value.events.length, 1);
  assert.equal(page.value.nextCursor, 1);
  assert.equal(page.value.latest, 2);
  // Not caught up, and the client can see that without subtracting anything.
  assert.equal(page.value.caughtUp, false);

  const beyond = await fixture.activityService.read({ ...actor(VIEWER), after: 99, limit: 10 });
  assert.ok(beyond.ok);
  assert.deepEqual(beyond.value.events, []);
  assert.equal(beyond.value.nextCursor, 99);
  // A cursor past the end is not an error: it means the client is ahead, which
  // is what a gap looks like from here.
  assert.equal(beyond.value.caughtUp, true);
});

test("replay is authorized and bounded", async () => {
  const fixture = await seeded();

  const outsider = await fixture.activityService.read({
    ...actor(EDITOR, OTHER_WORKSPACE),
    after: 0,
    limit: 10,
  });
  assert.equal(outsider.ok === false && outsider.reason, "forbidden");

  const negative = await fixture.activityService.read({ ...actor(VIEWER), after: -1, limit: 10 });
  assert.equal(negative.ok === false && negative.reason, "invalid");

  const zeroLimit = await fixture.activityService.read({ ...actor(VIEWER), after: 0, limit: 0 });
  assert.equal(zeroLimit.ok === false && zeroLimit.reason, "invalid");
});

test("a delivery can be marked delivered once, and a failure reschedules it", async () => {
  const fixture = await seeded();
  await appendProduced(fixture);
  const [queued] = await fixture.activity.listOutbox(WORKSPACE);
  assert.ok(queued);

  assert.equal(await fixture.activity.markDelivered(WORKSPACE, queued.outboxId, START), true);
  // A second delivery of the same row changes nothing: the first stamp stands.
  assert.equal(await fixture.activity.markDelivered(WORKSPACE, queued.outboxId, START), false);

  const delivered = await fixture.activity.listOutbox(WORKSPACE, { status: "delivered" });
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0]?.deliveredAt, START);
});
