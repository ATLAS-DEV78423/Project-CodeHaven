import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentCapabilities,
  LaneId,
  ProviderId,
  SessionId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import {
  type CoordinationEngine,
  createCoordinationEngine,
  type IntentInput,
} from "../src/engine.ts";
import {
  createLaneRegistry,
  type LaneJoinInput,
  type LaneRecord,
  type LaneRegistry,
  type LaneRejectionCode,
  type LaneResult,
} from "../src/lanes.ts";
import {
  closeSession,
  createSession,
  type SessionInput,
  type SessionPrincipal,
  type SessionRecord,
} from "../src/session.ts";

const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "10000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "10000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "10000000-0000-4000-8000-000000000004" as UserId;
const REVIEWER = "10000000-0000-4000-8000-000000000005" as UserId;
const ALEX_LANE = "10000000-0000-4000-8000-000000000006" as LaneId;
const ALEX_SECOND_LANE = "10000000-0000-4000-8000-00000000000a" as LaneId;
const PRIYA_LANE = "10000000-0000-4000-8000-000000000007" as LaneId;

const BASE_COMMIT_40 = "0123456789abcdef0123456789abcdef01234567";
const CREATED_AT = "2026-10-23T09:00:00.000Z";
const JOINED_AT = "2026-10-23T09:05:00.000Z";
const LEFT_AT = "2026-10-23T10:00:00.000Z";

const CAPABILITIES: AgentCapabilities = {
  structuredEvents: true,
  approvals: true,
  cancellation: true,
  resume: true,
  hooks: true,
  modelSelection: true,
  // A lane may be able to export transcripts; the record still carries no
  // transcript, only the boolean flag the contracts schema defines.
  transcriptExport: true,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
};

/**
 * The contracts capability schema carries a `transcriptExport` flag, so the
 * scan matches whole words only — the same rule the integration suite's
 * `assertNoPrivateWords` applies. No private word may appear as a standalone
 * token anywhere in a publishable record.
 */
const PRIVATE_WORDS = ["prompt", "transcript", "stdout", "credential", "secret", "source"];

const assertNoPrivateWords = (value: unknown): void => {
  const serialized = JSON.stringify(value);
  for (const word of PRIVATE_WORDS) {
    assert.equal(
      new RegExp(`\\b${word}\\b`, "i").test(serialized),
      false,
      `private word leaked: ${word}`,
    );
  }
};

const clock =
  (stamp: string): (() => string) =>
  () =>
    stamp;

const principal = (
  userId: UserId,
  role: SessionPrincipal["role"] = "editor",
): SessionPrincipal => ({
  userId,
  role,
});

const sessionInput = (overrides: Partial<SessionInput> = {}): SessionInput => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  goal: "coordinate two lanes over one shared contract",
  baseCommit: BASE_COMMIT_40,
  principals: [principal(ALEX), principal(PRIYA)],
  ...overrides,
});

const openSession = (overrides: Partial<SessionInput> = {}): SessionRecord => {
  const result = createSession(sessionInput(overrides), clock(CREATED_AT));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") throw new Error("session fixture did not open");
  return result.value;
};

const joinInput = (
  laneId: LaneId,
  actorId: UserId,
  overrides: Partial<LaneJoinInput> = {},
): LaneJoinInput => ({
  laneId,
  actorId,
  providerId: "opencode",
  capabilities: { ...CAPABILITIES },
  ...overrides,
});

/** A JS caller can add any field; the type system cannot stop it. */
const carryPrivateField = (word: string): LaneJoinInput => {
  const input: Record<string, unknown> = { ...joinInput(ALEX_LANE, ALEX) };
  input[word] = "private context";
  return input as unknown as LaneJoinInput;
};

const expectRejection = (
  result: LaneResult<LaneRecord>,
  code: LaneRejectionCode,
): void => {
  assert.equal(result.status, "rejected");
  if (result.status === "rejected") assert.equal(result.code, code);
};

const joinOk = (registry: LaneRegistry, laneId: LaneId, actorId: UserId): LaneRecord => {
  const result = registry.join(joinInput(laneId, actorId));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") throw new Error("join fixture did not succeed");
  return result.value;
};

const makeEngine = (): CoordinationEngine => {
  let nowTick = 0;
  let nextId = 0;
  return createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => `2026-10-20T10:00:${String(nowTick++).padStart(2, "0")}.000Z`,
    nextId: () => `20000000-0000-4000-8000-${String(nextId++ + 1).padStart(12, "0")}`,
  });
};

const intentInput = (laneId: LaneId, actorId: UserId): IntentInput => ({
  schemaVersion: 1,
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId,
  actorId,
  providerId: "opencode",
  goal: "coordinate changes",
  resources: [
    { kind: "file", key: "packages/contracts/src/index.ts", operation: "write", mode: "exclusive" },
  ],
  expectedChecks: ["typecheck"],
});

test("rejects a join input that is not an object", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  for (const candidate of [null, undefined, "lane", 42, []]) {
    expectRejection(
      registry.join(candidate as unknown as LaneJoinInput),
      "invalid-lane",
    );
  }
  assert.deepEqual(registry.lanes(), []);
});

test("rejects a lane id the contracts schema refuses", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  for (const laneId of ["not-a-uuid", "", "10000000-0000-4000-8000-00000000000A"]) {
    expectRejection(registry.join(joinInput(laneId as LaneId, ALEX)), "invalid-lane");
  }
});

test("rejects an actor id the contracts schema refuses", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  expectRejection(registry.join(joinInput(ALEX_LANE, "not-a-user" as UserId)), "invalid-actor");
  expectRejection(registry.join(joinInput(ALEX_LANE, undefined as unknown as UserId)), "invalid-actor");
});

test("rejects a provider id the contracts schema refuses", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  for (const providerId of ["cursor", "OpenCode", ""]) {
    expectRejection(
      registry.join(joinInput(ALEX_LANE, ALEX, { providerId: providerId as ProviderId })),
      "invalid-provider",
    );
  }
});

test("rejects capabilities the contracts schema refuses", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  const invalid: readonly AgentCapabilities[] = [
    { ...CAPABILITIES, approvals: "yes" } as unknown as AgentCapabilities,
    { ...CAPABILITIES, localOnly: false } as unknown as AgentCapabilities,
    { ...CAPABILITIES, extra: true } as unknown as AgentCapabilities,
  ];
  for (const capabilities of invalid) {
    expectRejection(
      registry.join(joinInput(ALEX_LANE, ALEX, { capabilities })),
      "invalid-capabilities",
    );
  }
  const missing: Record<string, unknown> = { ...CAPABILITIES };
  delete missing.hooks;
  expectRejection(
    registry.join(joinInput(ALEX_LANE, ALEX, { capabilities: missing as AgentCapabilities })),
    "invalid-capabilities",
  );
  assert.deepEqual(registry.lanes(), []);
});

test("reports the earliest schema failure when several fields are invalid", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  const badCapabilities = { approvals: "yes" } as unknown as AgentCapabilities;
  expectRejection(
    registry.join({
      laneId: "not-a-lane" as LaneId,
      actorId: "not-a-user" as UserId,
      providerId: "cursor" as ProviderId,
      capabilities: badCapabilities,
    }),
    "invalid-lane",
  );
  expectRejection(
    registry.join({
      laneId: ALEX_LANE,
      actorId: "not-a-user" as UserId,
      providerId: "cursor" as ProviderId,
      capabilities: badCapabilities,
    }),
    "invalid-actor",
  );
  expectRejection(
    registry.join({
      laneId: ALEX_LANE,
      actorId: ALEX,
      providerId: "cursor" as ProviderId,
      capabilities: badCapabilities,
    }),
    "invalid-provider",
  );
});

test("rejects a join carrying a private field through the engine guard", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  // The same list the engine enforces.
  for (const word of ["prompt", "transcript", "stdout", "credential", "source"]) {
    expectRejection(registry.join(carryPrivateField(word)), "private-payload");
  }
  // The guard runs before the schemas, as it does in the engine.
  expectRejection(
    registry.join({
      ...joinInput("not-a-lane" as LaneId, ALEX),
      transcript: "private context",
    } as LaneJoinInput),
    "private-payload",
  );
  assert.deepEqual(registry.lanes(), []);
});

test("a lane joins idle with joinedAt from the injected clock", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  const result = registry.join(joinInput(ALEX_LANE, ALEX));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.value, {
    laneId: ALEX_LANE,
    actorId: ALEX,
    providerId: "opencode",
    capabilities: { ...CAPABILITIES },
    agentStatus: "idle",
    joinedAt: JOINED_AT,
  });
  assert.equal("leftAt" in result.value, false);
});

test("fills the defaulted capability flags from the contracts schema", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  const minimal = {
    structuredEvents: true,
    approvals: true,
    cancellation: true,
    resume: true,
    hooks: true,
    modelSelection: true,
    transcriptExport: false,
    localOnly: true,
  } as unknown as AgentCapabilities;
  const result = registry.join(joinInput(ALEX_LANE, ALEX, { capabilities: minimal }));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.value.capabilities.memoryContext, false);
  assert.equal(result.value.capabilities.structuredMemoryProposals, false);
});

test("refuses an actor that is not a session principal", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  expectRejection(registry.join(joinInput(ALEX_LANE, REVIEWER)), "actor-not-authorized");
  assert.deepEqual(registry.lanes(), []);
});

test("refuses a join on a closed session", () => {
  const record = openSession();
  const closed = closeSession(record, clock(LEFT_AT));
  assert.equal(closed.status, "ok");
  if (closed.status !== "ok") return;
  const registry = createLaneRegistry(closed.value, clock(JOINED_AT));
  expectRejection(registry.join(joinInput(ALEX_LANE, ALEX)), "session-closed");
  // A closed session refuses everyone, even an actor it never authorized.
  expectRejection(registry.join(joinInput(PRIYA_LANE, REVIEWER)), "session-closed");
  assert.deepEqual(registry.lanes(), []);
});

test("refuses a second join of the same lane id", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  joinOk(registry, ALEX_LANE, ALEX);
  expectRejection(registry.join(joinInput(ALEX_LANE, ALEX)), "lane-already-joined");
  expectRejection(registry.join(joinInput(ALEX_LANE, PRIYA)), "lane-already-joined");
  // Authorization is reported before the duplicate lane id.
  expectRejection(registry.join(joinInput(ALEX_LANE, REVIEWER)), "actor-not-authorized");
  assert.equal(registry.lanes().length, 1);
});

test("allows two lanes for the same principal", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  const first = joinOk(registry, ALEX_LANE, ALEX);
  const second = joinOk(registry, ALEX_SECOND_LANE, ALEX);
  assert.equal(first.actorId, ALEX);
  assert.equal(second.actorId, ALEX);
  assert.notEqual(first.laneId, second.laneId);
  assert.equal(registry.lanes().length, 2);
});

test("lanes() returns the shared fields only", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  const joined = joinOk(registry, ALEX_LANE, ALEX);
  assert.deepEqual(Object.keys(joined).sort(), [
    "actorId",
    "agentStatus",
    "capabilities",
    "joinedAt",
    "laneId",
    "providerId",
  ]);
  const left = registry.leave(ALEX_LANE);
  assert.equal(left.status, "ok");
  assertNoPrivateWords(registry.lanes());
});

test("leave stamps leftAt once and a second leave returns the record unchanged", () => {
  let stamp = JOINED_AT;
  const registry = createLaneRegistry(openSession(), () => stamp);
  joinOk(registry, ALEX_LANE, ALEX);
  stamp = LEFT_AT;
  const first = registry.leave(ALEX_LANE);
  assert.equal(first.status, "ok");
  if (first.status !== "ok") return;
  assert.equal(first.value.leftAt, LEFT_AT);
  assert.equal(first.value.agentStatus, "idle");
  assert.equal(first.value.joinedAt, JOINED_AT);
  stamp = "2026-10-23T11:00:00.000Z";
  const second = registry.leave(ALEX_LANE);
  assert.equal(second.status, "ok");
  if (second.status !== "ok") return;
  assert.deepEqual(second.value, first.value);
});

test("leave of an unknown lane is lane-not-found", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  expectRejection(registry.leave(PRIYA_LANE), "lane-not-found");
});

test("setAgentStatus moves a joined lane through every agent status", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  joinOk(registry, ALEX_LANE, ALEX);
  for (const status of ["working", "waiting", "interrupted", "idle"] as const) {
    const result = registry.setAgentStatus(ALEX_LANE, status);
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.value.agentStatus, status);
    assert.equal(registry.lane(ALEX_LANE)?.agentStatus, status);
  }
});

test("a left lane rejects setAgentStatus with lane-left", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  joinOk(registry, ALEX_LANE, ALEX);
  assert.equal(registry.leave(ALEX_LANE).status, "ok");
  expectRejection(registry.setAgentStatus(ALEX_LANE, "working"), "lane-left");
});

test("setAgentStatus of an unknown lane is lane-not-found", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  expectRejection(registry.setAgentStatus(PRIYA_LANE, "working"), "lane-not-found");
});

test("lane() returns the record or undefined", () => {
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  assert.equal(registry.lane(ALEX_LANE), undefined);
  const joined = joinOk(registry, ALEX_LANE, ALEX);
  assert.deepEqual(registry.lane(ALEX_LANE), joined);
  const left = registry.leave(ALEX_LANE);
  assert.equal(left.status, "ok");
  if (left.status !== "ok") return;
  assert.deepEqual(registry.lane(ALEX_LANE), left.value);
  assert.equal(registry.lane(PRIYA_LANE), undefined);
});

test("the registry writes no engine state and never changes the engine snapshot", () => {
  const engine = makeEngine();
  const registry = createLaneRegistry(openSession(), clock(JOINED_AT));
  const joined = registry.join(joinInput(ALEX_LANE, ALEX));
  assert.equal(joined.status, "ok");
  // The registry knows the lane; the engine has not heard of it.
  assert.equal(registry.lanes().length, 1);
  assert.deepEqual(engine.snapshot().lanes, []);

  // The lane publishes an intent: now both know the lane.
  const published = engine.publishIntent(intentInput(ALEX_LANE, ALEX));
  assert.equal(published.status, "ok");
  assert.deepEqual(engine.snapshot().lanes, [{ laneId: ALEX_LANE, state: "active" }]);
  assert.deepEqual(
    registry.lanes().map((record) => record.laneId),
    [ALEX_LANE],
  );

  // Registry calls never change the engine snapshot.
  const before = engine.snapshot();
  assert.equal(registry.setAgentStatus(ALEX_LANE, "working").status, "ok");
  assert.equal(registry.leave(ALEX_LANE).status, "ok");
  assert.equal(registry.join(joinInput(PRIYA_LANE, PRIYA)).status, "ok");
  assert.deepEqual(engine.snapshot(), before);
});

test("produces deep-equal lanes() output for the same call sequence with a fixed clock", () => {
  const sequence = (registry: LaneRegistry): void => {
    joinOk(registry, ALEX_LANE, ALEX);
    joinOk(registry, PRIYA_LANE, PRIYA);
    assert.equal(registry.setAgentStatus(ALEX_LANE, "working").status, "ok");
    assert.equal(registry.setAgentStatus(PRIYA_LANE, "waiting").status, "ok");
    assert.equal(registry.leave(PRIYA_LANE).status, "ok");
  };
  const first = createLaneRegistry(openSession(), clock(JOINED_AT));
  const second = createLaneRegistry(openSession(), clock(JOINED_AT));
  sequence(first);
  sequence(second);
  assert.deepEqual(first.lanes(), second.lanes());
});

test("join does not mutate the session record", () => {
  const session = openSession();
  const registry = createLaneRegistry(session, clock(JOINED_AT));
  const before = JSON.stringify(session);
  joinOk(registry, ALEX_LANE, ALEX);
  assert.equal(JSON.stringify(session), before);
  assert.deepEqual(session, openSession());
});
