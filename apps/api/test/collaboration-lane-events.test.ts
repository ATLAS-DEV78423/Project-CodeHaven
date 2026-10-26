import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentEvent,
  EventId,
  LaneId,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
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

const event = (detail: string): AgentEvent => ({
  type: "progress_summary",
  agentState: "running",
  occurredAt: "2026-10-26T10:00:00.000Z",
  detail,
});

const append = (
  fixture: Fixture,
  events: readonly { eventId: EventId; event: AgentEvent }[],
  actorId: UserId = OWNER,
) =>
  fixture.activityService.appendAgentEvents({
    ...actor(actorId),
    sessionId: SESSION,
    laneId: LANE,
    events: events.map((item) => ({ ...item, outboxId: fixture.nextUuid() })),
  });

test("a batch is stored in order, typed agent.*, attributed to the lane's actor", async () => {
  const fixture = await seeded();
  const result = await append(fixture, [
    { eventId: "00000000-0000-4000-8000-000000000001" as EventId, event: event("one") },
    { eventId: "00000000-0000-4000-8000-000000000002" as EventId, event: event("two") },
  ]);

  assert.ok(result.ok);
  assert.deepEqual(result.value, { appended: 2, duplicates: 0, lastSequence: 2 });

  const page = await fixture.activityService.read({
    ...actor(OWNER),
    after: 0,
    limit: 100,
  });
  assert.ok(page.ok);
  assert.deepEqual(
    page.value.events.map((stored) => stored.type),
    ["agent.progress_summary", "agent.progress_summary"],
  );
  assert.equal(page.value.events[0]?.laneId, LANE);
  assert.equal(page.value.events[0]?.actorId, OWNER);
  assert.equal(page.value.events[0]?.sessionSequence, undefined, "the engine's number was consumed");
});

test("the normalized event is the payload, unmodified", async () => {
  const fixture = await seeded();
  const produced = event("read a file");
  await append(fixture, [
    { eventId: "00000000-0000-4000-8000-000000000001" as EventId, event: produced },
  ]);

  const page = await fixture.activityService.read({ ...actor(OWNER), after: 0, limit: 10 });
  assert.ok(page.ok);
  assert.deepEqual(page.value.events[0]?.payload, produced);
});

test("a retry with the same ids is idempotent, not a duplicate line", async () => {
  const fixture = await seeded();
  const batch = [
    { eventId: "00000000-0000-4000-8000-000000000001" as EventId, event: event("one") },
  ];
  await append(fixture, batch);
  const again = await append(fixture, batch);

  assert.ok(again.ok);
  assert.deepEqual(again.value, { appended: 0, duplicates: 1 });
  const page = await fixture.activityService.read({ ...actor(OWNER), after: 0, limit: 10 });
  assert.ok(page.ok);
  assert.equal(page.value.events.length, 1);
});

test("an event id already carrying different content is refused, and it is not an overwrite", async () => {
  const fixture = await seeded();
  const id = "00000000-0000-4000-8000-000000000001" as EventId;
  await append(fixture, [{ eventId: id, event: event("one") }]);
  const reused = await append(fixture, [{ eventId: id, event: event("two") }]);

  assert.deepEqual(reused, { ok: false, reason: "event_id_reused" });
});

test("a caller who does not own the lane is refused", async () => {
  const fixture = await seeded();
  // An editor holds `session.update` (OWNER_AND_EDITOR), so the refusal here can
  // only be the lane-actor rule. A viewer would refuse earlier, for the wrong reason.
  const result = await append(
    fixture,
    [{ eventId: "00000000-0000-4000-8000-000000000001" as EventId, event: event("one") }],
    EDITOR,
  );
  assert.deepEqual(result, { ok: false, reason: "forbidden" });
});

test("a lane from another session is not found, never appended", async () => {
  const fixture = await seeded();
  const result = await fixture.activityService.appendAgentEvents({
    ...actor(OWNER),
    sessionId: OTHER_SESSION,
    laneId: LANE,
    events: [
      {
        eventId: "00000000-0000-4000-8000-000000000001" as EventId,
        outboxId: fixture.nextUuid(),
        event: event("one"),
      },
    ],
  });
  assert.deepEqual(result, { ok: false, reason: "not_found" });
});

test("a workspace the caller is not a member of is refused, and existence is not revealed", async () => {
  const fixture = await seeded();
  const result = await fixture.activityService.appendAgentEvents({
    ...actor(OWNER, OTHER_WORKSPACE),
    sessionId: SESSION,
    laneId: LANE,
    events: [
      {
        eventId: "00000000-0000-4000-8000-000000000001" as EventId,
        outboxId: fixture.nextUuid(),
        event: event("one"),
      },
    ],
  });
  // `forbidden`, not `not_found`: authorization runs before any store is read, so
  // the answer cannot be used to probe which sessions exist in someone else's workspace.
  assert.deepEqual(result, { ok: false, reason: "forbidden" });
});

test("a partial failure reports the refusal and keeps what was written", async () => {
  const fixture = await seeded();
  const first = {
    eventId: "00000000-0000-4000-8000-000000000001" as EventId,
    event: event("one"),
  };
  await append(fixture, [first]);

  const mixed = await append(fixture, [
    { eventId: "00000000-0000-4000-8000-000000000002" as EventId, event: event("two") },
    { eventId: first.eventId, event: event("different") },
  ]);
  assert.deepEqual(mixed, { ok: false, reason: "event_id_reused" });

  const page = await fixture.activityService.read({ ...actor(OWNER), after: 0, limit: 10 });
  assert.ok(page.ok);
  assert.equal(page.value.events.length, 2, "the second event was lost, or the first was not kept");
});

test("an empty batch is refused before anything is written", async () => {
  const fixture = await seeded();
  assert.deepEqual(await append(fixture, []), { ok: false, reason: "invalid" });
});
