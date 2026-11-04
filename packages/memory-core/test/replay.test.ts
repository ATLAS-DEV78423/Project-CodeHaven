import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentId,
  ConflictSetId,
  EventId,
  MemoryActorRef,
  MemoryClaimInput,
  MemoryEvent,
  MemoryEventType,
  MemoryId,
  MemoryScope,
  MemorySourceRef,
  MemoryStatus,
  SessionId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { createMemoryProjection } from "../src/replay.ts";

const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "10000000-0000-4000-8000-000000000002" as SessionId;
const USER = "10000000-0000-4000-8000-000000000003" as UserId;
const AGENT = "10000000-0000-4000-8000-000000000004" as AgentId;
const MEMORY_A = "30000000-0000-4000-8000-000000000030" as MemoryId;
const MEMORY_B = "30000000-0000-4000-8000-000000000031" as MemoryId;
const CREATED_AT = "2026-10-22T10:00:00.000Z";

const userActor: MemoryActorRef = { actorId: USER, kind: "user", ownerUserId: USER };
const agentActor: MemoryActorRef = {
  actorId: AGENT,
  kind: "agent",
  ownerUserId: USER,
  laneId: "10000000-0000-4000-8000-000000000005" as MemoryActorRef["laneId"],
};

const SOURCE_REF: MemorySourceRef = {
  kind: "user_confirmed",
  refId: "src-1",
  capturedAt: CREATED_AT,
};

const BIOME_CLAIM: MemoryClaimInput = {
  subject: { kind: "workspace", name: "codehaven" },
  predicate: "works_on",
  object: { kind: "resource", name: "biome" },
};

const ESLINT_CLAIM: MemoryClaimInput = {
  subject: { kind: "workspace", name: "codehaven" },
  predicate: "works_on",
  object: { kind: "resource", name: "eslint" },
};

const CONTENT_TYPES = new Set<MemoryEventType>([
  "memory.proposed",
  "memory.approved",
  "memory.edited",
  "memory.refreshed",
]);

type EventInput = {
  eventId: string;
  sequence: number;
  type: MemoryEventType;
  actor: MemoryActorRef;
  memoryId?: MemoryId;
  scope?: MemoryScope;
  status?: MemoryStatus;
  statement?: string;
  claims?: MemoryClaimInput[];
  confidence?: number;
  sourceRefs?: MemorySourceRef[];
  supersedesMemoryId?: MemoryId;
  conflictSetId?: ConflictSetId;
  acceptedMemoryId?: MemoryId;
  cursorSequence?: number;
  reasonCode?: string;
};

const buildEvent = (input: EventInput): MemoryEvent => {
  const envelope = {
    eventId: input.eventId as EventId,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sequence: input.sequence,
    schemaVersion: 1 as const,
    type: input.type,
    actorId: input.actor.actorId,
    idempotencyKey: `idem-${input.eventId}`,
    occurredAt: CREATED_AT,
  };

  if (input.type === "memory.cursor_acknowledged") {
    return {
      ...envelope,
      type: input.type,
      payload: { sequence: input.cursorSequence ?? 0 },
    } as MemoryEvent;
  }

  if (CONTENT_TYPES.has(input.type)) {
    return {
      ...envelope,
      type: input.type,
      payload: {
        memoryId: input.memoryId ?? MEMORY_A,
        scope: input.scope ?? "workspace_shared",
        status: input.status ?? "proposed",
        kind: "fact",
        statement: input.statement ?? "the workspace lints with biome",
        claims: input.claims ?? [BIOME_CLAIM],
        anchors: [],
        sourceRefs: input.sourceRefs ?? [SOURCE_REF],
        confidence: input.confidence ?? 0.8,
        revision: 1,
        actor: input.actor,
        reasonCode: input.reasonCode ?? "test-event",
        ...(input.supersedesMemoryId === undefined
          ? {}
          : { supersedesMemoryId: input.supersedesMemoryId }),
      },
    } as MemoryEvent;
  }

  return {
    ...envelope,
    type: input.type,
    payload: {
      memoryId: input.memoryId ?? MEMORY_A,
      scope: input.scope ?? "workspace_shared",
      status: input.status ?? "rejected",
      revision: 1,
      actor: input.actor,
      reasonCode: input.reasonCode ?? "test-event",
      ...(input.conflictSetId === undefined ? {} : { conflictSetId: input.conflictSetId }),
      ...(input.acceptedMemoryId === undefined ? {} : { acceptedMemoryId: input.acceptedMemoryId }),
    },
  } as MemoryEvent;
};

const proposedEvent = (input: Partial<EventInput> = {}): MemoryEvent =>
  buildEvent({
    eventId: "50000000-0000-4000-8000-000000000001",
    sequence: 1,
    type: "memory.proposed",
    actor: agentActor,
    memoryId: MEMORY_A,
    ...input,
  });

const approvedEvent = (input: Partial<EventInput> = {}): MemoryEvent =>
  buildEvent({
    eventId: "50000000-0000-4000-8000-000000000002",
    sequence: 2,
    type: "memory.approved",
    actor: userActor,
    memoryId: MEMORY_A,
    ...input,
  });

test("a proposed event creates a proposed item", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  const result = projection.apply(proposedEvent());
  assert.equal(result.status, "ok");
  const snapshot = projection.snapshot();
  assert.equal(snapshot.items.length, 1);
  assert.equal(snapshot.items[0]?.id, MEMORY_A);
  assert.equal(snapshot.items[0]?.status, "proposed");
  assert.equal(snapshot.items[0]?.statement, "the workspace lints with biome");
  assert.equal(snapshot.items[0]?.workspaceId, WORKSPACE);
  assert.equal(snapshot.items[0]?.kind, "fact");
  assert.equal(snapshot.items[0]?.confidence, 0.8);
  assert.equal(snapshot.claims.length, 1);
  assert.equal(snapshot.claims[0]?.memoryId, MEMORY_A);
  assert.equal(snapshot.claims[0]?.status, "active");
  assert.equal(snapshot.lastEventSequence, 1);
});

test("an approved event makes its claims current", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  assert.equal(projection.snapshot().edges[0]?.current, false);

  const result = projection.apply(approvedEvent());
  assert.equal(result.status, "ok");
  const snapshot = projection.snapshot();
  assert.equal(snapshot.items[0]?.status, "approved");
  assert.equal(snapshot.edges.length, 1);
  assert.equal(snapshot.edges[0]?.current, true);
  assert.equal(snapshot.edges[0]?.provenance, "confirmed");
});

test("a duplicate event with an identical payload is ignored", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  const event = proposedEvent();
  projection.apply(event);
  const result = projection.apply(event);
  assert.equal(result.status, "ok");
  assert.equal(result.status === "ok" ? result.applied : -1, 0);
  assert.equal(projection.snapshot().items.length, 1);
  assert.equal(projection.snapshot().lastEventSequence, 1);
});

test("an event id reused with a different payload is rejected", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  const result = projection.apply(
    proposedEvent({ statement: "the workspace lints with eslint", sequence: 2 }),
  );
  assert.equal(result.status, "rejected");
  assert.equal(result.status === "rejected" ? result.code : "", "event_id_reuse");
  assert.equal(projection.snapshot().items[0]?.statement, "the workspace lints with biome");
});

test("a second proposal of an existing memory id is rejected, not an overwrite", () => {
  // The `memoryId` is client-supplied, so a new event (new id, correct sequence)
  // could otherwise quietly replace an already-proposed memory — and reset its
  // status to `proposed`, clobbering any approval. `memory.proposed` creates; a
  // change to an existing memory is `memory.edited`. Refusing the reuse is the
  // rule; the original proposal must stand untouched.
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  const result = projection.apply(
    proposedEvent({
      eventId: "50000000-0000-4000-8000-00000000000c",
      sequence: 2,
      statement: "the workspace lints with eslint",
    }),
  );
  assert.equal(result.status, "rejected");
  assert.equal(result.status === "rejected" ? result.code : "", "memory_id_reuse");
  assert.equal(projection.snapshot().items.length, 1);
  assert.equal(projection.snapshot().items[0]?.statement, "the workspace lints with biome");
});

test("a sequence gap is rejected without mutating the projection", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  const result = projection.apply(
    proposedEvent({
      eventId: "50000000-0000-4000-8000-000000000009",
      sequence: 3,
    }),
  );
  assert.equal(result.status, "rejected");
  assert.equal(result.status === "rejected" ? result.code : "", "sequence_gap");
  assert.equal(projection.snapshot().items.length, 1);
  assert.equal(projection.snapshot().lastEventSequence, 1);
});

test("an out-of-order event is rejected without mutating the projection", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  const result = projection.apply(
    proposedEvent({
      eventId: "50000000-0000-4000-8000-00000000000a",
      sequence: 1,
    }),
  );
  assert.equal(result.status, "rejected");
  assert.equal(result.status === "rejected" ? result.code : "", "out_of_order");
  assert.equal(projection.snapshot().items.length, 1);
  assert.equal(projection.snapshot().lastEventSequence, 1);
});

test("a batch that fails applies nothing", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  const result = projection.applyBatch([
    proposedEvent(),
    proposedEvent({
      eventId: "50000000-0000-4000-8000-00000000000b",
      sequence: 3,
      memoryId: MEMORY_B,
    }),
  ]);
  assert.equal(result.status, "rejected");
  assert.equal(projection.snapshot().items.length, 0);
  assert.equal(projection.snapshot().lastEventSequence, 0);
  assert.equal(projection.eventsAfter(0).length, 0);
});

test("a replayed stream rebuilds an identical snapshot", () => {
  const events = [proposedEvent(), approvedEvent()];
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.applyBatch(events);
  const live = projection.snapshot();
  const rebuilt = createMemoryProjection({ workspaceId: WORKSPACE }).rebuild(events);
  assert.equal(JSON.stringify(rebuilt), JSON.stringify(live));
});

test("a superseded claim stays queryable as history", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  projection.apply(approvedEvent());
  const result = projection.apply(
    buildEvent({
      eventId: "50000000-0000-4000-8000-00000000000c",
      sequence: 3,
      type: "memory.superseded",
      actor: userActor,
      memoryId: MEMORY_A,
      status: "superseded",
      supersedesMemoryId: MEMORY_B,
    }),
  );
  assert.equal(result.status, "ok");
  const snapshot = projection.snapshot();
  assert.equal(snapshot.claims.length, 1);
  assert.equal(snapshot.claims[0]?.status, "superseded");
  assert.equal(snapshot.items[0]?.status, "superseded");
  assert.equal(snapshot.edges.length, 1);
  assert.equal(snapshot.edges[0]?.current, false);
});

test("an archived memory leaves the current edge set but stays in the snapshot", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  projection.apply(approvedEvent());
  const result = projection.apply(
    buildEvent({
      eventId: "50000000-0000-4000-8000-00000000000d",
      sequence: 3,
      type: "memory.archived",
      actor: userActor,
      memoryId: MEMORY_A,
      status: "archived",
    }),
  );
  assert.equal(result.status, "ok");
  const snapshot = projection.snapshot();
  assert.equal(snapshot.items.length, 1);
  assert.equal(snapshot.items[0]?.status, "archived");
  assert.equal(snapshot.edges.length, 1);
  assert.equal(snapshot.edges[0]?.current, false);
});

test("every private scope event is rejected, portable_user included", () => {
  // A shared projection that accepted `portable_user` would put a user's
  // private memory into every member's replay, and the item would carry no
  // workspace id — a record that does not know where it lives.
  for (const scope of ["user_private", "agent_private", "portable_user"] as const) {
    const projection = createMemoryProjection({ workspaceId: WORKSPACE });
    const result = projection.apply(proposedEvent({ scope }));
    assert.equal(result.status, "rejected", `${scope} must be refused`);
    assert.equal(result.status === "rejected" ? result.code : "", "private_scope");
    assert.equal(projection.snapshot().items.length, 0);
  }
});

test("events after a sequence returns the later events only", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  projection.apply(approvedEvent());
  projection.apply(
    buildEvent({
      eventId: "50000000-0000-4000-8000-00000000000e",
      sequence: 3,
      type: "memory.cursor_acknowledged",
      actor: userActor,
      cursorSequence: 2,
    }),
  );
  const later = projection.eventsAfter(1);
  assert.equal(later.length, 2);
  assert.deepEqual(
    later.map((event) => event.sequence),
    [2, 3],
  );
});

test("a refreshed event creates a successor item and stales its predecessor", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  projection.apply(approvedEvent());
  const result = projection.apply(
    buildEvent({
      eventId: "50000000-0000-4000-8000-00000000000f",
      sequence: 3,
      type: "memory.refreshed",
      actor: userActor,
      memoryId: MEMORY_B,
      status: "refreshed",
      supersedesMemoryId: MEMORY_A,
    }),
  );
  assert.equal(result.status, "ok");
  const snapshot = projection.snapshot();
  assert.equal(snapshot.items.length, 2);
  const successor = snapshot.items.find((item) => item.id === MEMORY_B);
  const predecessor = snapshot.items.find((item) => item.id === MEMORY_A);
  assert.equal(successor?.status, "refreshed");
  assert.equal(successor?.supersedesMemoryId, MEMORY_A);
  assert.equal(predecessor?.id, MEMORY_A);
  const staleClaim = snapshot.claims.find((claim) => claim.memoryId === MEMORY_A);
  assert.equal(staleClaim?.status, "stale");
});

test("a refreshed event stales the predecessor item status", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  projection.apply(approvedEvent());
  const result = projection.apply(
    buildEvent({
      eventId: "50000000-0000-4000-8000-000000000013",
      sequence: 3,
      type: "memory.refreshed",
      actor: userActor,
      memoryId: MEMORY_B,
      status: "refreshed",
      supersedesMemoryId: MEMORY_A,
    }),
  );
  assert.equal(result.status, "ok");
  const snapshot = projection.snapshot();
  const predecessor = snapshot.items.find((item) => item.id === MEMORY_A);
  assert.equal(predecessor?.status, "stale");
  // Default context admits only "approved" or "refreshed" items, so the
  // superseded predecessor must not be among them.
  assert.deepEqual(
    snapshot.items
      .filter((item) => item.status === "approved" || item.status === "refreshed")
      .map((item) => item.id),
    [MEMORY_B],
  );
});

test("a stream may start at sequence 0", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  const first = projection.apply(
    proposedEvent({ eventId: "50000000-0000-4000-8000-000000000014", sequence: 0 }),
  );
  assert.equal(first.status, "ok");
  const second = projection.apply(
    approvedEvent({ eventId: "50000000-0000-4000-8000-000000000015", sequence: 1 }),
  );
  assert.equal(second.status, "ok");
  const snapshot = projection.snapshot();
  assert.equal(snapshot.items[0]?.status, "approved");
  assert.equal(snapshot.lastEventSequence, 1);
});

test("a stream starting at sequence 2 is still a gap", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  const result = projection.apply(
    proposedEvent({ eventId: "50000000-0000-4000-8000-000000000016", sequence: 2 }),
  );
  assert.equal(result.status, "rejected");
  assert.equal(result.status === "rejected" ? result.code : "", "sequence_gap");
  assert.equal(projection.snapshot().items.length, 0);
});

test("a conflict resolution records the accepted memory", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  projection.apply(proposedEvent());
  projection.apply(
    proposedEvent({
      eventId: "50000000-0000-4000-8000-000000000010",
      sequence: 2,
      memoryId: MEMORY_B,
      claims: [ESLINT_CLAIM],
    }),
  );
  const opened = projection.apply(
    buildEvent({
      eventId: "50000000-0000-4000-8000-000000000011",
      sequence: 3,
      type: "memory.conflict_opened",
      actor: userActor,
      memoryId: MEMORY_A,
      status: "proposed",
    }),
  );
  assert.equal(opened.status, "ok");
  const openedConflict = projection.snapshot().conflicts[0];
  assert.equal(openedConflict?.status, "open");
  assert.equal(openedConflict?.memoryIds.length, 2);

  const resolved = projection.apply(
    buildEvent({
      eventId: "50000000-0000-4000-8000-000000000012",
      sequence: 4,
      type: "memory.conflict_resolved",
      actor: userActor,
      memoryId: MEMORY_A,
      status: "approved",
      conflictSetId: openedConflict?.conflictSetId,
      acceptedMemoryId: MEMORY_B,
    }),
  );
  assert.equal(resolved.status, "ok");
  const resolvedConflict = projection.snapshot().conflicts[0];
  assert.equal(resolvedConflict?.status, "resolved");
  assert.equal(resolvedConflict?.acceptedMemoryId, MEMORY_B);
});
