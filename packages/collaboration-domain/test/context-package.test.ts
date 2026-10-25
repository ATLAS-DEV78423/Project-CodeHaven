import assert from "node:assert/strict";
import test from "node:test";
import {
  type CoordinationResourceKind,
  coordinationResourceKindSchema,
  type LaneId,
  type MemoryScope,
  parseCanonicalResourceKey,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import {
  buildSessionContext,
  type MemoryManifestItem,
  type SessionContext,
  type SessionContextRejectionCode,
  type SessionContextResult,
} from "../src/context-package.ts";
import { createSession, GOAL_MAX_LENGTH, type SessionRecord } from "../src/session.ts";

const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "10000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "10000000-0000-4000-8000-000000000003" as UserId;
const ALEX_LANE = "10000000-0000-4000-8000-00000000000a" as LaneId;
const PRIYA_LANE = "10000000-0000-4000-8000-00000000000b" as LaneId;

const GOAL = "coordinate two lanes over one shared contract";
const BASE_COMMIT_40 = "0123456789abcdef0123456789abcdef01234567";
const CREATED_AT = "2026-10-23T09:00:00.000Z";
const CONTENT_HASH = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const PRIVATE_WORDS = ["prompt", "transcript", "stdout", "credential", "secret", "source"];

const FIXTURE_KEYS: Record<CoordinationResourceKind, string> = {
  file: "packages/contracts/src/coordination.ts",
  directory: "packages/collaboration-domain",
  symbol: "buildSessionContext",
  check: "contract-tests",
  process: "node.test.runner",
  port: "5173",
  dependency: "zod",
  config: "tsconfig.base.json",
  git: "session-ref",
  memory: "mem.contract.summary",
};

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

const sessionRecord = (overrides: Partial<SessionRecord> = {}): SessionRecord => {
  const result = createSession(
    {
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      goal: GOAL,
      baseCommit: BASE_COMMIT_40,
      principals: [{ userId: ALEX, role: "editor" }],
    },
    () => CREATED_AT,
  );
  assert.equal(result.status, "ok");
  if (result.status !== "ok") throw new Error("session fixture did not open");
  return { ...result.value, ...overrides };
};

const manifestItem = (overrides: Partial<MemoryManifestItem> = {}): MemoryManifestItem => ({
  memoryId: "mem.contract.summary",
  scope: "workspace_shared",
  contentHash: CONTENT_HASH,
  ...overrides,
});

const MANIFEST: readonly MemoryManifestItem[] = [
  manifestItem(),
  manifestItem({ memoryId: "mem.fixture.table", scope: "session_shared" }),
];

const context = (input: {
  readonly session: SessionRecord;
  readonly laneId: LaneId;
  readonly memoryManifest?: readonly MemoryManifestItem[];
}): SessionContext => {
  const result = buildSessionContext(input);
  assert.equal(result.status, "ok");
  if (result.status !== "ok") throw new Error("context did not build");
  return result.value;
};

const expectRejection = (result: SessionContextResult, code: SessionContextRejectionCode): void => {
  assert.equal(result.status, "rejected");
  if (result.status === "rejected") assert.equal(result.code, code);
};

test("builds a context carrying the session's shared fields and the lane id", () => {
  const built = context({ session: sessionRecord(), laneId: ALEX_LANE, memoryManifest: MANIFEST });
  assert.equal(built.workspaceId, WORKSPACE);
  assert.equal(built.sessionId, SESSION);
  assert.equal(built.laneId, ALEX_LANE);
  assert.equal(built.goal, GOAL);
  assert.equal(built.baseCommit, BASE_COMMIT_40);
  assert.deepEqual(built.memoryManifest, MANIFEST);
});

test("two lanes receive identical shared fields and differ only in laneId", () => {
  const session = sessionRecord();
  const alex = context({ session, laneId: ALEX_LANE, memoryManifest: MANIFEST });
  const priya = context({ session, laneId: PRIYA_LANE, memoryManifest: MANIFEST });
  assert.notEqual(alex.laneId, priya.laneId);
  assert.equal(alex.goal, priya.goal);
  assert.equal(alex.baseCommit, priya.baseCommit);
  assert.deepEqual(alex.resourceKinds, priya.resourceKinds);
  assert.deepEqual(alex.memoryManifest, priya.memoryManifest);
  assert.deepEqual({ ...alex, laneId: priya.laneId }, priya);
});

test("produces deep-equal contexts for identical inputs", () => {
  const session = sessionRecord();
  const first = context({ session, laneId: ALEX_LANE, memoryManifest: MANIFEST });
  const second = context({ session, laneId: ALEX_LANE, memoryManifest: MANIFEST });
  assert.deepEqual(first, second);
});

test("an omitted manifest defaults to an empty list", () => {
  assert.deepEqual(context({ session: sessionRecord(), laneId: ALEX_LANE }).memoryManifest, []);
});

test("copies the manifest into the context", () => {
  const manifest = [manifestItem()];
  const built = context({ session: sessionRecord(), laneId: ALEX_LANE, memoryManifest: manifest });
  assert.notEqual(built.memoryManifest, manifest);
  assert.notEqual(built.memoryManifest[0], manifest[0]);
  assert.deepEqual(built.memoryManifest, manifest);
});

test("rejects a lane id the contracts schema refuses", () => {
  const session = sessionRecord();
  for (const laneId of ["", "not-a-uuid", "ALEX", "10000000-0000-4000-8000-00000000000A"]) {
    expectRejection(buildSessionContext({ session, laneId: laneId as LaneId }), "invalid-lane");
  }
});

test("rejects a session goal outside 1..GOAL_MAX_LENGTH", () => {
  expectRejection(
    buildSessionContext({ session: sessionRecord({ goal: "" }), laneId: ALEX_LANE }),
    "invalid-goal",
  );
  expectRejection(
    buildSessionContext({
      session: sessionRecord({ goal: "x".repeat(GOAL_MAX_LENGTH + 1) }),
      laneId: ALEX_LANE,
    }),
    "invalid-goal",
  );
  expectRejection(
    buildSessionContext({
      session: sessionRecord({ goal: undefined as unknown as string }),
      laneId: ALEX_LANE,
    }),
    "invalid-goal",
  );
});

test("accepts a goal of exactly GOAL_MAX_LENGTH characters", () => {
  const built = context({
    session: sessionRecord({ goal: "x".repeat(GOAL_MAX_LENGTH) }),
    laneId: ALEX_LANE,
  });
  assert.equal(built.goal.length, GOAL_MAX_LENGTH);
});

test("rejects a manifest hash that is not 64 lowercase hex characters", () => {
  const session = sessionRecord();
  for (const contentHash of [
    "",
    CONTENT_HASH.slice(0, 63),
    `${CONTENT_HASH.slice(0, 63)}g`,
    CONTENT_HASH.toUpperCase(),
    ` ${CONTENT_HASH}`,
    `${CONTENT_HASH}0`,
  ]) {
    expectRejection(
      buildSessionContext({
        session,
        laneId: ALEX_LANE,
        memoryManifest: [manifestItem({ contentHash })],
      }),
      "invalid-manifest",
    );
  }
});

test("rejects a scope outside MemoryScope", () => {
  expectRejection(
    buildSessionContext({
      session: sessionRecord(),
      laneId: ALEX_LANE,
      memoryManifest: [manifestItem({ scope: "wizard" as MemoryScope })],
    }),
    "invalid-manifest",
  );
});

test("rejects a duplicate memoryId", () => {
  expectRejection(
    buildSessionContext({
      session: sessionRecord(),
      laneId: ALEX_LANE,
      memoryManifest: [manifestItem(), manifestItem()],
    }),
    "invalid-manifest",
  );
});

test("rejects a memoryId that is not a bounded opaque code", () => {
  const session = sessionRecord();
  for (const memoryId of ["", "-mem", "Mem.contract", "mem contract", "m".repeat(129)]) {
    expectRejection(
      buildSessionContext({
        session,
        laneId: ALEX_LANE,
        memoryManifest: [manifestItem({ memoryId })],
      }),
      "invalid-manifest",
    );
  }
});

test("accepts a memoryId of exactly 128 characters", () => {
  const built = context({
    session: sessionRecord(),
    laneId: ALEX_LANE,
    memoryManifest: [manifestItem({ memoryId: "m".repeat(128) })],
  });
  const item = built.memoryManifest[0];
  assert.ok(item);
  assert.equal(item.memoryId.length, 128);
});

test("rejects an item carrying a fourth field or missing one of the three", () => {
  const session = sessionRecord();
  expectRejection(
    buildSessionContext({
      session,
      laneId: ALEX_LANE,
      memoryManifest: [
        { ...manifestItem(), statement: "the contract seam is shared" } as MemoryManifestItem,
      ],
    }),
    "invalid-manifest",
  );
  expectRejection(
    buildSessionContext({
      session,
      laneId: ALEX_LANE,
      memoryManifest: [{ memoryId: "mem.x", scope: "session_shared" } as MemoryManifestItem],
    }),
    "invalid-manifest",
  );
  expectRejection(
    buildSessionContext({
      session,
      laneId: ALEX_LANE,
      memoryManifest: [null, "mem.x", 7] as unknown as readonly MemoryManifestItem[],
    }),
    "invalid-manifest",
  );
});

test("rejects a manifest that is not an array", () => {
  const session = sessionRecord();
  for (const memoryManifest of [{}, "manifest", 7]) {
    expectRejection(
      buildSessionContext({
        session,
        laneId: ALEX_LANE,
        memoryManifest: memoryManifest as unknown as readonly MemoryManifestItem[],
      }),
      "invalid-manifest",
    );
  }
});

test("reports invalid-lane before invalid-goal before invalid-manifest", () => {
  expectRejection(
    buildSessionContext({
      session: sessionRecord({ goal: "" }),
      laneId: "not-a-uuid" as LaneId,
      memoryManifest: [{ ...manifestItem(), statement: "x" } as MemoryManifestItem],
    }),
    "invalid-lane",
  );
  expectRejection(
    buildSessionContext({
      session: sessionRecord({ goal: "" }),
      laneId: ALEX_LANE,
      memoryManifest: [manifestItem({ scope: "wizard" as MemoryScope })],
    }),
    "invalid-goal",
  );
});

test("a built context carries none of the private words", () => {
  const built = context({ session: sessionRecord(), laneId: ALEX_LANE, memoryManifest: MANIFEST });
  assertNoPrivateWords(built);
});

test("the manifest item shape leaves no channel for statement text", () => {
  const item = context({
    session: sessionRecord(),
    laneId: ALEX_LANE,
    memoryManifest: MANIFEST,
  }).memoryManifest[0];
  assert.ok(item);
  assert.deepEqual(Object.keys(item).sort(), ["contentHash", "memoryId", "scope"]);
});

test("resourceKinds equals the contracts enum options", () => {
  const built = context({ session: sessionRecord(), laneId: ALEX_LANE });
  assert.deepEqual(built.resourceKinds, coordinationResourceKindSchema.options);
});

test("every resource kind round-trips through parseCanonicalResourceKey", () => {
  const kinds = context({ session: sessionRecord(), laneId: ALEX_LANE }).resourceKinds;
  assert.equal(kinds.length, Object.keys(FIXTURE_KEYS).length);
  for (const kind of kinds) {
    const key = FIXTURE_KEYS[kind];
    assert.deepEqual(parseCanonicalResourceKey(`${kind}:${key}`), { kind, key });
  }
});
