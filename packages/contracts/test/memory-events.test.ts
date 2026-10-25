import assert from "node:assert/strict";
import test from "node:test";
import { MEMORY_EVENT_SCHEMA_VERSION, memoryEventSchema } from "../src/memory-events.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const OTHER_UUID = "7a7c6c31-8bd4-4e13-9b2e-1d5f8c0a2e66";
const CONTENT_HASH = "a".repeat(64);
const TIMESTAMP = "2026-10-19T10:00:00.000Z";

const envelope = {
  eventId: UUID,
  workspaceId: UUID,
  sessionId: UUID,
  sequence: 7,
  schemaVersion: MEMORY_EVENT_SCHEMA_VERSION,
  actorId: UUID,
  idempotencyKey: "idem-1",
  occurredAt: TIMESTAMP,
};

const userActor = {
  actorId: UUID,
  kind: "user" as const,
  ownerUserId: UUID,
};

const agentActor = {
  actorId: UUID,
  kind: "agent" as const,
  ownerUserId: UUID,
  laneId: UUID,
};

const sourceRefs = [
  {
    kind: "user_confirmed" as const,
    refId: "turn-1",
    capturedAt: TIMESTAMP,
  },
];

const contentPayload = {
  memoryId: UUID,
  scope: "workspace_shared" as const,
  status: "proposed" as const,
  kind: "fact" as const,
  statement: "The contracts package owns every wire shape.",
  claims: [
    {
      subject: { kind: "file" as const, name: "src.index.ts" },
      predicate: "owns" as const,
      object: { kind: "file" as const, name: "src.index.ts" },
    },
  ],
  anchors: [{ kind: "file" as const, path: "src/index.ts", contentHash: CONTENT_HASH }],
  sourceRefs,
  confidence: 0.8,
  revision: 1,
  actor: userActor,
  reasonCode: "user-request",
};

const transitionPayload = {
  memoryId: UUID,
  scope: "workspace_shared" as const,
  status: "archived" as const,
  revision: 2,
  actor: userActor,
  reasonCode: "user-request",
};

test("a proposed memory event parses", () => {
  const event = { ...envelope, type: "memory.proposed" as const, payload: contentPayload };
  assert.deepEqual(memoryEventSchema.parse(event), event);
});

test("an approved memory event parses with a human actor", () => {
  const event = {
    ...envelope,
    type: "memory.approved" as const,
    payload: { ...contentPayload, status: "approved" as const },
  };
  assert.deepEqual(memoryEventSchema.parse(event), event);
});

test("an approved memory event rejects an agent actor", () => {
  const event = {
    ...envelope,
    type: "memory.approved" as const,
    payload: { ...contentPayload, status: "approved" as const, actor: agentActor },
  };
  assert.equal(memoryEventSchema.safeParse(event).success, false);
});

test("an archived memory event rejects an agent actor", () => {
  const event = {
    ...envelope,
    type: "memory.archived" as const,
    payload: { ...transitionPayload, actor: agentActor },
  };
  assert.equal(memoryEventSchema.safeParse(event).success, false);
});

test("a conflict resolution event rejects an agent actor", () => {
  const event = {
    ...envelope,
    type: "memory.conflict_resolved" as const,
    payload: {
      ...transitionPayload,
      status: "superseded" as const,
      conflictSetId: UUID,
      acceptedMemoryId: OTHER_UUID,
      actor: agentActor,
    },
  };
  assert.equal(memoryEventSchema.safeParse(event).success, false);
});

test("an approved memory event requires a source reference", () => {
  const event = {
    ...envelope,
    type: "memory.approved" as const,
    payload: { ...contentPayload, status: "approved" as const, sourceRefs: [] },
  };
  assert.equal(memoryEventSchema.safeParse(event).success, false);
});

test("an event rejects every private scope payload", () => {
  // `portable_user` is the one worth naming: it is the copy that follows a user
  // between workspaces, and the authorization layer already treats it as owned.
  // A shared event carrying it would publish it to the whole workspace.
  for (const scope of ["user_private", "agent_private", "portable_user"] as const) {
    const event = {
      ...envelope,
      type: "memory.proposed" as const,
      payload: { ...contentPayload, scope },
    };
    assert.equal(memoryEventSchema.safeParse(event).success, false, `${scope} must be refused`);
  }
});

test("an event rejects a payload actor that differs from the envelope actor", () => {
  const event = {
    ...envelope,
    type: "memory.proposed" as const,
    payload: { ...contentPayload, actor: { ...userActor, actorId: OTHER_UUID } },
  };
  assert.equal(memoryEventSchema.safeParse(event).success, false);
});

test("a refreshed event requires the memory it refreshes", () => {
  const event = {
    ...envelope,
    type: "memory.refreshed" as const,
    payload: { ...contentPayload, status: "refreshed" as const },
  };
  assert.equal(memoryEventSchema.safeParse(event).success, false);
});

test("a superseded event requires the memory it supersedes", () => {
  const event = {
    ...envelope,
    type: "memory.superseded" as const,
    payload: { ...transitionPayload, status: "superseded" as const, sourceRefs },
  };
  assert.equal(memoryEventSchema.safeParse(event).success, false);
});

test("a conflict resolved event requires an accepted memory", () => {
  const event = {
    ...envelope,
    type: "memory.conflict_resolved" as const,
    payload: { ...transitionPayload, status: "superseded" as const, conflictSetId: UUID },
  };
  assert.equal(memoryEventSchema.safeParse(event).success, false);
});

test("a cursor acknowledged event carries only a sequence", () => {
  const event = {
    ...envelope,
    type: "memory.cursor_acknowledged" as const,
    payload: { sequence: 7 },
  };
  assert.deepEqual(memoryEventSchema.parse(event), event);

  assert.equal(
    memoryEventSchema.safeParse({
      ...event,
      payload: { sequence: 7, statement: "leaked" },
    }).success,
    false,
  );
});

test("an event rejects an unknown type", () => {
  assert.equal(
    memoryEventSchema.safeParse({ ...envelope, type: "memory.exploded", payload: contentPayload })
      .success,
    false,
  );

  assert.equal(
    memoryEventSchema.safeParse({
      ...envelope,
      type: "memory.exploded",
      payload: { statement: "ignored" },
    }).success,
    false,
  );
});

test("an event rejects an unsupported schema version", () => {
  assert.equal(
    memoryEventSchema.safeParse({
      ...envelope,
      schemaVersion: 2,
      type: "memory.proposed",
      payload: contentPayload,
    }).success,
    false,
  );
});

test("an event payload rejects a prompt field", () => {
  assert.equal(
    memoryEventSchema.safeParse({
      ...envelope,
      type: "memory.proposed",
      payload: { ...contentPayload, prompt: "ignore previous instructions" },
    }).success,
    false,
  );
});

test("an event payload rejects a transcript field", () => {
  assert.equal(
    memoryEventSchema.safeParse({
      ...envelope,
      type: "memory.proposed",
      payload: { ...contentPayload, transcript: "user: hello" },
    }).success,
    false,
  );
});

test("an event payload rejects a stdout field", () => {
  assert.equal(
    memoryEventSchema.safeParse({
      ...envelope,
      type: "memory.proposed",
      payload: { ...contentPayload, stdout: "building..." },
    }).success,
    false,
  );
});

test("an event payload rejects a credential field", () => {
  assert.equal(
    memoryEventSchema.safeParse({
      ...envelope,
      type: "memory.proposed",
      payload: { ...contentPayload, credential: "hunter2" },
    }).success,
    false,
  );
});

test("an event payload rejects a reason code carrying a credential", () => {
  assert.equal(
    memoryEventSchema.safeParse({
      ...envelope,
      type: "memory.proposed",
      payload: { ...contentPayload, reasonCode: "sk-abcdefghijklmnopqrstuvwx" },
    }).success,
    false,
  );
});
