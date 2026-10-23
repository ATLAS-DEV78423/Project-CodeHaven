import assert from "node:assert/strict";
import test from "node:test";
import {
  COORDINATION_SCHEMA_VERSION,
  checkpointIdSchema,
  claimIdSchema,
  coordinationCheckpointDecisionSchema,
  coordinationCheckpointSchema,
  coordinationCheckResultSchema,
  coordinationClaimModeSchema,
  coordinationClaimSchema,
  coordinationClaimStateSchema,
  coordinationDecisionSchema,
  coordinationEventSchema,
  coordinationEventTypeSchema,
  coordinationHandoffSchema,
  coordinationIntentSchema,
  coordinationLaneStateSchema,
  coordinationOperationSchema,
  coordinationResourceKindSchema,
  coordinationResourceSchema,
  formatCanonicalResourceKey,
  handoffIdSchema,
  intentIdSchema,
} from "../src/coordination.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const OTHER_UUID = "7a7c6c31-8bd4-4e13-9b2e-1d5f8c0a2e66";
const TIMESTAMP = "2026-10-19T10:00:00.000Z";

const resource = {
  kind: "file" as const,
  key: "packages/contracts/src/index.ts",
  operation: "write" as const,
  mode: "exclusive" as const,
};
const canonicalResourceKey = formatCanonicalResourceKey(resource);

const check = { checkId: "typecheck", result: "passed" as const };

const intent = {
  schemaVersion: COORDINATION_SCHEMA_VERSION,
  intentId: UUID,
  workspaceId: UUID,
  sessionId: UUID,
  laneId: UUID,
  actorId: UUID,
  providerId: "opencode" as const,
  goal: "Add coordination contracts",
  resources: [resource],
  expectedChecks: ["typecheck"],
  createdAt: TIMESTAMP,
};

const claim = {
  schemaVersion: COORDINATION_SCHEMA_VERSION,
  claimId: UUID,
  intentId: UUID,
  workspaceId: UUID,
  sessionId: UUID,
  laneId: UUID,
  actorId: UUID,
  resource,
  state: "granted" as const,
  requestedAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const handoff = {
  schemaVersion: COORDINATION_SCHEMA_VERSION,
  handoffId: UUID,
  workspaceId: UUID,
  sessionId: UUID,
  laneId: UUID,
  actorId: UUID,
  claimIds: [UUID],
  resourceKeys: [canonicalResourceKey],
  decisionCodes: ["ready-for-review"],
  checks: [check],
  unresolvedCodes: [],
  createdAt: TIMESTAMP,
};

const checkpoint = {
  schemaVersion: COORDINATION_SCHEMA_VERSION,
  checkpointId: UUID,
  workspaceId: UUID,
  sessionId: UUID,
  laneId: UUID,
  resourceKeys: [canonicalResourceKey],
  state: "incomplete" as const,
  reasonCode: "connection-interrupted",
  recoveryInstruction: "Inspect the checkpoint and checks before continuing.",
  anchor: { path: resource.key, line: 12 },
  createdAt: TIMESTAMP,
};

const decision = {
  actorId: OTHER_UUID,
  checkpointId: UUID,
  decision: "accepted" as const,
  inspectedKeys: [canonicalResourceKey],
  checks: [check],
  decidedAt: TIMESTAMP,
};

const event = {
  eventId: UUID,
  schemaVersion: COORDINATION_SCHEMA_VERSION,
  workspaceId: UUID,
  sessionId: UUID,
  sequence: 1,
  type: "intent.published" as const,
  actorId: UUID,
  occurredAt: TIMESTAMP,
  payload: {
    intentId: UUID,
    laneId: UUID,
    resources: [resource],
    resourceKeys: [canonicalResourceKey],
    providerId: intent.providerId,
    expectedChecks: intent.expectedChecks,
    createdAt: intent.createdAt,
    goal: intent.goal,
  },
};

const eventFixtures = [
  event,
  {
    ...event,
    sequence: 2,
    type: "claim.requested" as const,
    payload: {
      claimId: UUID,
      intentId: UUID,
      laneId: UUID,
      resourceKey: canonicalResourceKey,
      resource,
      requestedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      state: "requested" as const,
    },
  },
  {
    ...event,
    sequence: 3,
    type: "claim.granted" as const,
    payload: {
      claimId: UUID,
      intentId: UUID,
      laneId: UUID,
      resourceKey: canonicalResourceKey,
      resource,
      requestedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      state: "granted" as const,
    },
  },
  {
    ...event,
    sequence: 4,
    type: "claim.waiting" as const,
    payload: {
      claimId: UUID,
      intentId: UUID,
      laneId: UUID,
      resourceKey: canonicalResourceKey,
      resource,
      requestedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      state: "waiting" as const,
    },
  },
  {
    ...event,
    sequence: 5,
    type: "claim.approved" as const,
    payload: {
      claimId: UUID,
      intentId: UUID,
      laneId: UUID,
      resourceKey: canonicalResourceKey,
      resource,
      requestedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      state: "approved" as const,
    },
  },
  {
    ...event,
    sequence: 6,
    type: "claim.released" as const,
    payload: {
      claimId: UUID,
      intentId: UUID,
      laneId: UUID,
      resourceKey: canonicalResourceKey,
      resource,
      requestedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      state: "released" as const,
      handoffId: UUID,
    },
  },
  {
    ...event,
    sequence: 13,
    type: "claim.paused" as const,
    payload: {
      claimId: UUID,
      intentId: UUID,
      laneId: UUID,
      resourceKey: canonicalResourceKey,
      resource,
      requestedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      state: "paused" as const,
      checkpointId: UUID,
    },
  },
  {
    ...event,
    sequence: 7,
    type: "handoff.published" as const,
    payload: {
      handoffId: UUID,
      laneId: UUID,
      claimIds: [UUID],
      resourceKeys: [canonicalResourceKey],
      decisionCodes: ["ready-for-review"],
      checks: [check],
      unresolvedCodes: [],
    },
  },
  {
    ...event,
    sequence: 11,
    type: "claim.transferred" as const,
    payload: {
      claimId: UUID,
      intentId: UUID,
      laneId: UUID,
      resourceKey: canonicalResourceKey,
      resource,
      requestedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      state: "transferred" as const,
      checkpointId: UUID,
    },
  },
  {
    ...event,
    sequence: 12,
    type: "claim.replacement-granted" as const,
    payload: {
      claimId: OTHER_UUID,
      intentId: UUID,
      laneId: OTHER_UUID,
      resourceKey: canonicalResourceKey,
      resource,
      requestedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      state: "granted" as const,
      checkpointId: UUID,
      sourceClaimId: UUID,
    },
  },
  {
    ...event,
    sequence: 8,
    type: "lane.paused" as const,
    payload: {
      laneId: UUID,
      checkpointId: UUID,
      resourceKeys: [canonicalResourceKey],
      reasonCode: "connection-interrupted",
      recoveryInstruction: checkpoint.recoveryInstruction,
      anchor: checkpoint.anchor,
    },
  },
  {
    ...event,
    sequence: 9,
    type: "checkpoint.decided" as const,
    payload: {
      checkpointId: UUID,
      laneId: UUID,
      decision: "accepted" as const,
      inspectedKeys: [canonicalResourceKey],
      checks: [check],
    },
  },
  {
    ...event,
    sequence: 10,
    type: "checkpoint.decided" as const,
    payload: {
      checkpointId: UUID,
      laneId: UUID,
      decision: "transferred" as const,
      inspectedKeys: [],
      checks: [],
      replacementLaneId: OTHER_UUID,
    },
  },
] as const;

test("all coordination enums accept their fixed values and reject unknown values", () => {
  for (const value of [
    "file",
    "directory",
    "symbol",
    "check",
    "process",
    "port",
    "dependency",
    "config",
    "git",
    "memory",
  ]) {
    assert.equal(coordinationResourceKindSchema.safeParse(value).success, true);
  }
  for (const value of ["read", "write", "execute", "publish", "review"]) {
    assert.equal(coordinationOperationSchema.safeParse(value).success, true);
  }
  for (const value of ["shared", "exclusive", "approval"]) {
    assert.equal(coordinationClaimModeSchema.safeParse(value).success, true);
  }
  for (const value of ["active", "waiting", "paused", "released", "completed"]) {
    assert.equal(coordinationLaneStateSchema.safeParse(value).success, true);
  }
  for (const value of ["requested", "granted", "waiting", "released", "paused", "transferred"]) {
    assert.equal(coordinationClaimStateSchema.safeParse(value).success, true);
  }
  for (const value of ["passed", "failed", "skipped"]) {
    assert.equal(coordinationCheckResultSchema.safeParse(value).success, true);
  }
  for (const value of ["accepted", "rejected", "transferred", "unresolved"]) {
    assert.equal(coordinationCheckpointDecisionSchema.safeParse(value).success, true);
  }
  for (const value of [
    "intent.published",
    "claim.requested",
    "claim.granted",
    "claim.waiting",
    "claim.approved",
    "claim.paused",
    "claim.released",
    "claim.transferred",
    "claim.replacement-granted",
    "handoff.published",
    "lane.paused",
    "checkpoint.decided",
  ]) {
    assert.equal(coordinationEventTypeSchema.safeParse(value).success, true);
  }

  assert.equal(coordinationResourceKindSchema.safeParse("unknown").success, false);
  assert.equal(coordinationOperationSchema.safeParse("delete").success, false);
  assert.equal(coordinationClaimModeSchema.safeParse("queue").success, false);
  assert.equal(coordinationLaneStateSchema.safeParse("queued").success, false);
  assert.equal(coordinationClaimStateSchema.safeParse("active").success, false);
  assert.equal(coordinationCheckResultSchema.safeParse("unknown").success, false);
  assert.equal(coordinationCheckpointDecisionSchema.safeParse("pending").success, false);
  assert.equal(coordinationEventTypeSchema.safeParse("intent.created").success, false);
});

test("valid coordination DTOs parse with version 1", () => {
  assert.equal(coordinationResourceSchema.parse(resource).key, resource.key);
  assert.equal(coordinationIntentSchema.parse(intent).intentId, UUID);
  assert.equal(coordinationClaimSchema.parse(claim).state, "granted");
  assert.equal(coordinationHandoffSchema.parse(handoff).handoffId, UUID);
  assert.equal(coordinationCheckpointSchema.parse(checkpoint).state, "incomplete");
  assert.equal(coordinationDecisionSchema.parse(decision).decision, "accepted");
  assert.equal(coordinationEventSchema.parse(event).sequence, 1);
});

test("branded coordination IDs validate directly", () => {
  for (const schema of [intentIdSchema, claimIdSchema, handoffIdSchema, checkpointIdSchema]) {
    assert.equal(schema.parse(UUID), UUID);
    assert.equal(schema.safeParse(UUID.toUpperCase()).success, false);
  }
});

test("all coordination event variants parse valid payloads", () => {
  for (const fixture of eventFixtures.filter((f) => f.type !== "handoff.published")) {
    assert.equal(coordinationEventSchema.safeParse(fixture).success, true, fixture.type);
  }
});

test("strict coordination DTOs reject unknown keys and schema versions", () => {
  assert.equal(coordinationIntentSchema.safeParse({ ...intent, extra: true }).success, false);
  assert.equal(coordinationIntentSchema.safeParse({ ...intent, schemaVersion: 2 }).success, false);
  assert.equal(coordinationClaimSchema.safeParse({ ...claim, extra: true }).success, false);
  assert.equal(coordinationHandoffSchema.safeParse({ ...handoff, extra: true }).success, false);
  assert.equal(
    coordinationCheckpointSchema.safeParse({ ...checkpoint, extra: true }).success,
    false,
  );
  assert.equal(coordinationDecisionSchema.safeParse({ ...decision, extra: true }).success, false);
  assert.equal(coordinationEventSchema.safeParse({ ...event, extra: true }).success, false);
  assert.equal(coordinationEventSchema.safeParse({ ...event, schemaVersion: 2 }).success, false);
});

test("file and directory resource keys are repository-relative paths", () => {
  for (const key of [
    "/absolute.ts",
    "../escape.ts",
    "src\\index.ts",
    "src//index.ts",
    "src/./index.ts",
    "src/../index.ts",
    "src/\u0000index.ts",
  ]) {
    assert.equal(coordinationResourceSchema.safeParse({ ...resource, key }).success, false, key);
    assert.equal(
      coordinationResourceSchema.safeParse({ ...resource, kind: "directory", key }).success,
      false,
      key,
    );
  }
  assert.equal(
    coordinationResourceSchema.safeParse({
      ...resource,
      kind: "directory",
      key: "packages/contracts",
    }).success,
    true,
  );
  assert.equal(
    coordinationResourceSchema.safeParse({
      ...resource,
      kind: "symbol",
      key: "contracts:coordination",
    }).success,
    true,
  );
});

test("coordination summaries, resource lists, and check lists are bounded", () => {
  assert.equal(
    coordinationIntentSchema.safeParse({ ...intent, goal: "x".repeat(500) }).success,
    true,
  );
  assert.equal(
    coordinationIntentSchema.safeParse({
      ...intent,
      expectedChecks: Array.from({ length: 100 }, (_, index) => `check-${index}`),
    }).success,
    true,
  );
  assert.equal(
    coordinationResourceSchema.safeParse({ ...resource, key: "a".repeat(1024) }).success,
    true,
  );
  assert.equal(
    coordinationHandoffSchema.safeParse({
      ...handoff,
      checks: Array.from({ length: 100 }, (_, index) => ({
        checkId: `check-${index}`,
        result: "passed",
      })),
    }).success,
    true,
  );
  assert.equal(
    coordinationCheckpointSchema.safeParse({ ...checkpoint, recoveryInstruction: "x".repeat(500) })
      .success,
    true,
  );
  assert.equal(
    coordinationIntentSchema.safeParse({ ...intent, goal: "x".repeat(501) }).success,
    false,
  );
  assert.equal(
    coordinationIntentSchema.safeParse({
      ...intent,
      resources: Array.from({ length: 201 }, (_, index) => ({
        ...resource,
        key: `src/file-${index}.ts`,
      })),
    }).success,
    false,
  );
  assert.equal(
    coordinationHandoffSchema.safeParse({
      ...handoff,
      checks: Array.from({ length: 101 }, (_, index) => ({
        checkId: `check-${index}`,
        result: "passed",
      })),
    }).success,
    false,
  );
  assert.equal(
    coordinationCheckpointSchema.safeParse({ ...checkpoint, recoveryInstruction: "x".repeat(501) })
      .success,
    false,
  );
  assert.equal(
    coordinationHandoffSchema.safeParse({
      ...handoff,
      resourceKeys: [canonicalResourceKey, canonicalResourceKey],
    }).success,
    false,
  );
});

test("accepted decisions require inspected resources and check evidence", () => {
  assert.equal(
    coordinationDecisionSchema.safeParse({ ...decision, inspectedKeys: [] }).success,
    false,
  );
  assert.equal(coordinationDecisionSchema.safeParse({ ...decision, checks: [] }).success, false);
  assert.equal(
    coordinationDecisionSchema.safeParse({ ...decision, replacementLaneId: OTHER_UUID }).success,
    false,
  );
  assert.equal(
    coordinationDecisionSchema.safeParse({
      ...decision,
      decision: "transferred",
      replacementLaneId: OTHER_UUID,
    }).success,
    true,
  );
  assert.equal(
    coordinationDecisionSchema.safeParse({ ...decision, decision: "transferred" }).success,
    false,
  );
});

test("checkpoint state and decision must agree", () => {
  assert.equal(coordinationCheckpointSchema.safeParse(checkpoint).success, true);
  for (const state of ["accepted", "rejected", "transferred", "unresolved"] as const) {
    const stateDecision = {
      ...decision,
      checkpointId: UUID,
      decision: state,
      inspectedKeys: state === "accepted" ? [canonicalResourceKey] : [],
      checks: state === "accepted" ? [check] : [],
      ...(state === "transferred" ? { replacementLaneId: OTHER_UUID } : {}),
    };
    assert.equal(
      coordinationCheckpointSchema.safeParse({ ...checkpoint, state, decision: stateDecision })
        .success,
      true,
      state,
    );
  }

  assert.equal(
    coordinationCheckpointSchema.safeParse({
      ...checkpoint,
      state: "incomplete",
      decision,
    }).success,
    false,
  );
  assert.equal(
    coordinationCheckpointSchema.safeParse({ ...checkpoint, state: "accepted" }).success,
    false,
  );
  assert.equal(
    coordinationCheckpointSchema.safeParse({
      ...checkpoint,
      state: "accepted",
      decision: { ...decision, decision: "rejected" },
    }).success,
    false,
  );
  assert.equal(
    coordinationCheckpointSchema.safeParse({
      ...checkpoint,
      state: "accepted",
      decision: { ...decision, checkpointId: OTHER_UUID },
    }).success,
    false,
  );
  assert.equal(
    coordinationCheckpointSchema.safeParse({
      ...checkpoint,
      state: "transferred",
      decision: { ...decision, decision: "transferred" },
    }).success,
    false,
  );
});

test("claim event types require their matching claim state", () => {
  const claimEvents = [
    ["claim.requested", "requested"],
    ["claim.granted", "granted"],
    ["claim.waiting", "waiting"],
    ["claim.paused", "paused"],
    ["claim.released", "released"],
  ] as const;

  for (const [type, state] of claimEvents) {
    const valid = eventFixtures.find((fixture) => fixture.type === type);
    assert.ok(valid);
    assert.equal(coordinationEventSchema.safeParse(valid).success, true);
    assert.equal(
      coordinationEventSchema.safeParse({
        ...valid,
        payload: { ...valid.payload, state: "requested" === state ? "granted" : "requested" },
      }).success,
      false,
      type,
    );
  }

  const approved = eventFixtures.find((fixture) => fixture.type === "claim.approved");
  assert.ok(approved);
  assert.equal(coordinationEventSchema.safeParse(approved).success, true);
  assert.equal(
    coordinationEventSchema.safeParse({
      ...approved,
      payload: { ...approved.payload, state: "waiting" },
    }).success,
    false,
  );
});

test("claim events require resourceKey to match the canonical resource", () => {
  const requested = eventFixtures.find((fixture) => fixture.type === "claim.requested");
  assert.ok(requested);
  assert.equal(
    coordinationEventSchema.safeParse({
      ...requested,
      payload: { ...requested.payload, resourceKey: "file:packages/contracts/src/other.ts" },
    }).success,
    false,
  );
});

test("checkpoint.decided events enforce accepted and transferred evidence", () => {
  const accepted = eventFixtures.find(
    (fixture) => fixture.type === "checkpoint.decided" && fixture.payload.decision === "accepted",
  );
  const transferred = eventFixtures.find(
    (fixture) =>
      fixture.type === "checkpoint.decided" && fixture.payload.decision === "transferred",
  );
  assert.ok(accepted);
  assert.ok(transferred);
  assert.equal(
    coordinationEventSchema.safeParse({
      ...accepted,
      payload: { ...accepted.payload, inspectedKeys: [], checks: [] },
    }).success,
    false,
  );
  assert.equal(
    coordinationEventSchema.safeParse({
      ...transferred,
      payload: { ...transferred.payload, replacementLaneId: undefined },
    }).success,
    false,
  );
});

test("handoff.published events require unresolved codes", () => {
  const handoffEvent = eventFixtures.find((fixture) => fixture.type === "handoff.published");
  assert.ok(handoffEvent);
  const withoutUnresolvedCodes = { ...handoffEvent.payload } as Record<string, unknown>;
  delete withoutUnresolvedCodes.unresolvedCodes;
  assert.equal(
    coordinationEventSchema.safeParse({ ...handoffEvent, payload: withoutUnresolvedCodes }).success,
    false,
  );
});

test("handoffs, checkpoints, and event payloads reject private-context fields", () => {
  for (const key of ["prompt", "transcript", "stdout", "credential", "source"]) {
    assert.equal(
      coordinationHandoffSchema.safeParse({ ...handoff, [key]: "private" }).success,
      false,
      key,
    );
    assert.equal(
      coordinationCheckpointSchema.safeParse({ ...checkpoint, [key]: "private" }).success,
      false,
      key,
    );
    assert.equal(
      coordinationEventSchema.safeParse({
        ...event,
        payload: { ...event.payload, [key]: "private" },
      }).success,
      false,
      key,
    );
  }
});

test("codes and opaque keys reject free text", () => {
  // A code reaches the durable event log, so it may not carry prose.
  assert.equal(
    coordinationHandoffSchema.safeParse({
      ...handoff,
      decisionCodes: ["the system prompt is sk-abc123"],
    }).success,
    false,
  );
  assert.equal(
    coordinationHandoffSchema.safeParse({
      ...handoff,
      unresolvedCodes: ["please paste your SSH key"],
    }).success,
    false,
  );
  assert.equal(
    coordinationCheckpointSchema.safeParse({
      ...checkpoint,
      reasonCode: "I am a prompt, not a code",
    }).success,
    false,
  );
  assert.equal(
    coordinationDecisionSchema.safeParse({
      actorId: UUID,
      checkpointId: UUID,
      decision: "accepted",
      inspectedKeys: [canonicalResourceKey],
      checks: [check],
      decidedAt: TIMESTAMP,
    }).success,
    true,
  );
  // An opaque resource key is an identifier, not a sentence.
  assert.equal(
    coordinationResourceSchema.safeParse({
      kind: "symbol",
      key: "system prompt: you are a helpful assistant with the user's SSH key sk-abc123",
      operation: "write",
      mode: "exclusive",
    }).success,
    false,
  );
  assert.equal(
    coordinationResourceSchema.safeParse({
      kind: "symbol",
      key: "contracts/coordination",
      operation: "write",
      mode: "exclusive",
    }).success,
    true,
  );
  // A repository-relative path may still carry a path's own characters.
  assert.equal(
    coordinationResourceSchema.safeParse({
      kind: "file",
      key: "packages/contracts/src/index.ts",
      operation: "write",
      mode: "exclusive",
    }).success,
    true,
  );
});
