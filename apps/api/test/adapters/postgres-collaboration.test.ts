import assert from "node:assert/strict";
import test from "node:test";
import type {
  LaneId,
  LaneWorktreeMetadata,
  PlanStepId,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import type { Pool, QueryResult } from "pg";
import { createPostgresPorts } from "../../src/adapters/postgres.ts";
import type {
  StoredLane,
  StoredPlanStep,
  StoredSession,
  StoredSessionParticipant,
  StoredStepDependency,
} from "../../src/ports.ts";

/**
 * The control-plane adapters, proved without a database.
 *
 * Same reasoning as `postgres-ports.test.ts`: what a recording fake can prove is
 * the part most likely to be wrong — which statement is emitted, with which
 * parameters, inside which transaction. For this half of the surface that is
 * more than usual, because three of the guarantees are structural rather than
 * behavioural:
 *
 * 1. `createSession` is TWO inserts inside ONE transaction. A fake that saw the
 *    session insert on the pool and the participant insert on a client would
 *    catch exactly the defect the port was reshaped to prevent.
 * 2. `replaceStep` carries the version in the WHERE clause. A forgotten `and
 *    version = $n` still compiles, still returns a row, and silently turns
 *    compare-and-set into last-write-wins.
 * 3. `addDependency` locks the session's steps BEFORE it reads the edges, and
 *    the cycle predicate is consulted between the read and the insert. Order is
 *    the guarantee; a fake is the only thing that can see it.
 *
 * The live suite (`postgres-ports-live.test.ts`) proves the behaviour against
 * PostgreSQL 16; this one proves the shape on a machine with no database.
 */

const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const SESSION = "33333333-3333-4333-8333-333333333333" as SessionId;
const LANE = "55555555-5555-4555-8555-555555555555" as LaneId;
const STEP_A = "66666666-6666-4666-8666-666666666666" as PlanStepId;
const STEP_B = "66666666-6666-4666-8666-666666666667" as PlanStepId;
const GENERATED_ID = "44444444-4444-4444-8444-444444444444";
const NOW = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-01T00:15:00.000Z";
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const WORKTREE: LaneWorktreeMetadata = {
  label: "lane-one",
  branch: "codehaven/session/lane-one",
  baseCommit: BASE_COMMIT,
  state: "ready",
};

type Reply = { readonly rows?: readonly unknown[]; readonly rowCount?: number };
type Responder = (sql: string, values?: readonly unknown[]) => Reply;
type Call = {
  readonly sql: string;
  readonly values?: readonly unknown[] | undefined;
  readonly via: "pool" | "client";
};

type FakePool = { readonly pool: Pool; readonly calls: Call[] };

const fakePool = (respond: Responder): FakePool => {
  const calls: Call[] = [];

  const queryFor =
    (via: Call["via"]) =>
    async (sql: string, values?: readonly unknown[]): Promise<QueryResult> => {
      calls.push({ sql, values, via });
      const reply = respond(sql, values);
      const rows = [...(reply.rows ?? [])];
      return {
        command: "",
        rowCount: reply.rowCount ?? rows.length,
        oid: 0,
        fields: [],
        rows,
      } as unknown as QueryResult;
    };

  const client = { query: queryFor("client"), release: () => undefined };
  return {
    pool: { query: queryFor("pool"), connect: async () => client } as unknown as Pool,
    calls,
  };
};

const fakeWith = (respond: Responder) => {
  const fake = fakePool(respond);
  return {
    fake,
    ports: createPostgresPorts({ pool: fake.pool, nextId: () => GENERATED_ID }),
  };
};

/** Everything except the transaction envelope. */
const statements = (calls: readonly Call[]): Call[] =>
  calls.filter((call) => !/^(begin|commit|rollback)$/i.test(call.sql.trim()));

/** The one `set_config` a context-scoped operation emits, if any. */
const setting = (calls: readonly Call[]): { name: string; value: unknown } | undefined => {
  const call = calls.find((entry) => entry.sql.includes("set_config"));
  if (call === undefined) {
    return undefined;
  }
  const name = /set_config\('([a-z_.]+)'/.exec(call.sql)?.[1];
  return name === undefined ? undefined : { name, value: call.values?.[0] };
};

/** The first statement that is neither the transaction envelope nor a setting. */
const body = (calls: readonly Call[]): Call => {
  const found = statements(calls).find((call) => !call.sql.includes("set_config"));
  assert.ok(found !== undefined, "the operation must issue a statement");
  return found;
};

const session = (overrides: Partial<StoredSession> = {}): StoredSession => ({
  sessionId: SESSION,
  workspaceId: WORKSPACE,
  goal: "ship the control plane",
  baseCommit: BASE_COMMIT,
  state: "open",
  createdBy: USER,
  createdAt: NOW,
  ...overrides,
});

const participant = (
  overrides: Partial<StoredSessionParticipant> = {},
): StoredSessionParticipant => ({
  sessionId: SESSION,
  workspaceId: WORKSPACE,
  userId: USER,
  joinedAsRole: "editor" as WorkspaceRole,
  joinedAt: NOW,
  ...overrides,
});

const step = (overrides: Partial<StoredPlanStep> = {}): StoredPlanStep => ({
  stepId: STEP_A,
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  ordinal: 0,
  title: "first",
  state: "pending",
  version: 1,
  createdBy: USER,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const edge = (overrides: Partial<StoredStepDependency> = {}): StoredStepDependency => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  stepId: STEP_B,
  dependsOnStepId: STEP_A,
  createdAt: NOW,
  ...overrides,
});

const CAPABILITIES = {
  structuredEvents: true,
  approvals: false,
  cancellation: true,
  resume: false,
  hooks: false,
  modelSelection: true,
  transcriptExport: true,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
} as unknown as StoredLane["capabilities"];

const lane = (overrides: Partial<StoredLane> = {}): StoredLane => ({
  laneId: LANE,
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  actorId: USER,
  providerId: "claude-code" as StoredLane["providerId"],
  capabilities: CAPABILITIES,
  agentStatus: "idle",
  coordinationState: "active",
  joinedAt: NOW,
  ...overrides,
});

const sessionRow = (overrides: Record<string, unknown> = {}) => ({
  id: SESSION,
  workspace_id: WORKSPACE,
  goal: "ship the control plane",
  base_commit: BASE_COMMIT,
  state: "open",
  created_by: USER,
  created_at: new Date(NOW),
  closed_at: null,
  ...overrides,
});

const participantRow = (overrides: Record<string, unknown> = {}) => ({
  id: GENERATED_ID,
  workspace_id: WORKSPACE,
  session_id: SESSION,
  user_id: USER,
  joined_as_role: "editor",
  joined_at: new Date(NOW),
  removed_at: null,
  ...overrides,
});

const laneRow = (overrides: Record<string, unknown> = {}) => ({
  id: LANE,
  workspace_id: WORKSPACE,
  session_id: SESSION,
  actor_id: USER,
  provider_id: "claude-code",
  capabilities: { transcriptExport: true },
  agent_status: "idle",
  coordination_state: "active",
  joined_at: new Date(NOW),
  left_at: null,
  worktree_label: null,
  worktree_branch: null,
  worktree_base_commit: null,
  worktree_state: null,
  ...overrides,
});

const stepRow = (overrides: Record<string, unknown> = {}) => ({
  id: STEP_A,
  workspace_id: WORKSPACE,
  session_id: SESSION,
  lane_id: null,
  ordinal: 0,
  title: "first",
  state: "pending",
  version: 1,
  created_by: USER,
  created_at: new Date(NOW),
  updated_at: new Date(NOW),
  ...overrides,
});

// ---------------------------------------------------------------------------
// SessionPort
// ---------------------------------------------------------------------------

test("createSession writes the session and its creator in one transaction", async () => {
  const { fake, ports } = fakeWith((sql) =>
    /insert into sessions/i.test(sql) ? { rows: [{ id: SESSION }] } : { rows: [] },
  );

  const created = await ports.sessions.createSession(session(), participant());

  assert.equal(created, true);
  const writes = statements(fake.calls).filter((call) => !call.sql.includes("set_config"));
  assert.equal(writes.length, 2, "one session insert and one participant insert");
  assert.match(writes[0]?.sql ?? "", /insert into sessions/);
  assert.match(writes[1]?.sql ?? "", /insert into session_participants/);
  // Both on the client, never on the pool: a pool query would be a second
  // autocommit transaction, and the two rows could then land apart.
  assert.deepEqual(
    writes.map((call) => call.via),
    ["client", "client"],
  );
  assert.equal(fake.calls[0]?.sql, "begin");
  assert.equal(fake.calls.at(-1)?.sql, "commit");
});

test("createSession writes no participant when the session id is taken", async () => {
  // `on conflict do nothing` returns zero rows, which is the whole decision.
  const { fake, ports } = fakeWith(() => ({ rows: [] }));

  const created = await ports.sessions.createSession(session(), participant());

  assert.equal(created, false);
  assert.ok(
    !fake.calls.some((call) => /insert into session_participants/i.test(call.sql)),
    "a refused create must leave no participant row behind",
  );
});

test("createSession binds the participant's id from the injected generator", async () => {
  const { fake, ports } = fakeWith((sql) =>
    /insert into sessions/i.test(sql) ? { rows: [{ id: SESSION }] } : { rows: [] },
  );

  await ports.sessions.createSession(session(), participant({ joinedAsRole: "owner" }));

  const insert = statements(fake.calls).find((call) => /session_participants/i.test(call.sql));
  assert.deepEqual(insert?.values, [GENERATED_ID, WORKSPACE, SESSION, USER, "owner", NOW, null]);
});

test("findSession runs under the workspace setting and filters on both ids", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [sessionRow()] }));

  const found = await ports.sessions.findSession(WORKSPACE, SESSION);

  assert.deepEqual(setting(fake.calls), { name: "codehaven.workspace_id", value: WORKSPACE });
  assert.deepEqual(body(fake.calls).values, [SESSION, WORKSPACE]);
  assert.equal(found?.sessionId, SESSION);
  assert.equal(found?.closedAt, undefined);
});

test("closeSession keeps the first closing time in the statement, not the caller", async () => {
  const { fake, ports } = fakeWith(() => ({
    rows: [sessionRow({ state: "closed", closed_at: new Date(LATER) })],
  }));

  const closed = await ports.sessions.closeSession(WORKSPACE, SESSION, LATER);

  const update = body(fake.calls);
  assert.match(update.sql, /closed_at = coalesce\(closed_at, \$3\)/);
  assert.deepEqual(update.values, [SESSION, WORKSPACE, LATER]);
  assert.equal(closed?.closedAt, LATER);
});

test("closeSession reports undefined only when no row matched", async () => {
  const { ports } = fakeWith(() => ({ rows: [] }));

  assert.equal(await ports.sessions.closeSession(WORKSPACE, SESSION, LATER), undefined);
});

test("addParticipant reactivates a removed row and refuses a live one", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [{ id: GENERATED_ID }] }));

  assert.equal(await ports.sessions.addParticipant(participant()), true);

  const insert = body(fake.calls);
  assert.match(insert.sql, /on conflict \(session_id, user_id\) do update/);
  // The guard is what makes a live row a no-op rather than a silent re-join.
  assert.match(insert.sql, /where session_participants\.removed_at is not null/);
  assert.deepEqual(insert.values, [GENERATED_ID, WORKSPACE, SESSION, USER, "editor", NOW, null]);
});

test("addParticipant reports false when the guarded update matched nothing", async () => {
  const { ports } = fakeWith(() => ({ rows: [] }));

  assert.equal(await ports.sessions.addParticipant(participant()), false);
});

test("removeParticipant keeps the first removal time", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [] }));

  await ports.sessions.removeParticipant(WORKSPACE, SESSION, USER, LATER);

  const update = body(fake.calls);
  assert.match(update.sql, /removed_at = coalesce\(removed_at, \$4\)/);
  assert.deepEqual(update.values, [WORKSPACE, SESSION, USER, LATER]);
});

test("listParticipants runs under the tenant setting and orders by join time", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [participantRow()] }));

  const listed = await ports.sessions.listParticipants(WORKSPACE, SESSION);

  assert.equal(setting(fake.calls)?.name, "codehaven.workspace_id");
  assert.match(body(fake.calls).sql, /order by joined_at, user_id/);
  assert.equal(listed[0]?.joinedAsRole, "editor");
});

// ---------------------------------------------------------------------------
// LanePort
// ---------------------------------------------------------------------------

test("saveLane inserts the capability set as JSON and reports a taken id", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [{ id: LANE }] }));

  assert.equal(await ports.lanes.saveLane(lane()), true);

  const insert = body(fake.calls);
  assert.match(insert.sql, /on conflict \(id\) do nothing/);
  // A jsonb column: the document goes over as text, not as whatever the driver
  // would infer from the object.
  assert.equal(typeof insert.values?.[5], "string");
  assert.deepEqual(JSON.parse(String(insert.values?.[5])), CAPABILITIES);
});

test("saveLane reports false when the lane id is taken", async () => {
  const { ports } = fakeWith(() => ({ rows: [] }));

  assert.equal(await ports.lanes.saveLane(lane()), false);
});

test("setLaneAgentStatus refuses a lane that has left and never moves coordination state", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [laneRow({ agent_status: "working" })] }));

  const updated = await ports.lanes.setLaneAgentStatus(WORKSPACE, LANE, "working", LATER);

  const update = body(fake.calls);
  assert.match(update.sql, /where id = \$1 and workspace_id = \$3 and left_at is null/);
  // The engine's column is not in the SET list — it is only read back by
  // RETURNING. One column would let a heartbeat release another lane's claim.
  const assigned = /update lanes\s+set([\s\S]*?)\swhere\s/i.exec(update.sql)?.[1] ?? "";
  assert.match(assigned, /agent_status = \$2/);
  assert.ok(!/coordination_state/.test(assigned), "a heartbeat must not move the engine's state");
  assert.deepEqual(update.values, [LANE, "working", WORKSPACE, LATER]);
  assert.equal(updated?.agentStatus, "working");
});

test("markLaneLeft stamps once", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [laneRow({ left_at: new Date(LATER) })] }));

  const left = await ports.lanes.markLaneLeft(WORKSPACE, LANE, LATER);

  assert.match(body(fake.calls).sql, /left_at = coalesce\(left_at, \$3\)/);
  assert.equal(left?.leftAt, LATER);
});

test("attachLaneWorktree writes metadata without accepting a local path", async () => {
  const { fake, ports } = fakeWith((sql) =>
    /update lanes/i.test(sql)
      ? {
          rows: [
            laneRow({
              worktree_label: WORKTREE.label,
              worktree_branch: WORKTREE.branch,
              worktree_base_commit: WORKTREE.baseCommit,
              worktree_state: WORKTREE.state,
            }),
          ],
        }
      : { rows: [] },
  );

  const attached = await ports.lanes.attachLaneWorktree(WORKSPACE, LANE, WORKTREE, LATER);

  assert.ok(attached !== undefined && attached !== "conflict");
  assert.deepEqual(attached.worktree, WORKTREE);
  const update = body(fake.calls);
  assert.match(update.sql, /worktree_label/);
  assert.match(update.sql, /worktree_branch/);
  assert.match(update.sql, /worktree_base_commit/);
  assert.match(update.sql, /worktree_state/);
  assert.ok(!/worktree_path|source/i.test(update.sql));
  assert.deepEqual(update.values, [
    LANE,
    WORKSPACE,
    WORKTREE.label,
    WORKTREE.branch,
    WORKTREE.baseCommit,
    WORKTREE.state,
    LATER,
  ]);
});

test("attachLaneWorktree returns conflict for different existing metadata", async () => {
  const existing = laneRow({
    worktree_label: WORKTREE.label,
    worktree_branch: WORKTREE.branch,
    worktree_base_commit: WORKTREE.baseCommit,
    worktree_state: WORKTREE.state,
  });
  const { ports } = fakeWith((sql) =>
    /update lanes/i.test(sql)
      ? { rows: [] }
      : /from lanes/i.test(sql)
        ? { rows: [existing] }
        : { rows: [] },
  );

  assert.equal(
    await ports.lanes.attachLaneWorktree(WORKSPACE, LANE, { ...WORKTREE, state: "missing" }, LATER),
    "conflict",
  );
});

// ---------------------------------------------------------------------------
// PlanPort
// ---------------------------------------------------------------------------

test("replaceStep carries the version into the WHERE clause", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [stepRow({ version: 2, title: "renamed" })] }));

  const written = await ports.plan.replaceStep(step({ version: 2, title: "renamed" }), 1);

  const update = body(fake.calls);
  assert.match(update.sql, /where workspace_id = \$1 and id = \$2 and version = \$9/);
  assert.match(update.sql, /set[\s\S]*version = \$7/);
  assert.equal(update.values?.[6], 2);
  assert.equal(update.values?.[8], 1, "the expected version is the last parameter");
  assert.equal(written?.version, 2);
});

test("replaceStep reports undefined when the version lost the race", async () => {
  const { ports } = fakeWith(() => ({ rows: [] }));

  assert.equal(await ports.plan.replaceStep(step({ version: 2 }), 1), undefined);
});

test("addDependency locks the session's steps before it reads the edges", async () => {
  const { fake, ports } = fakeWith((sql) =>
    /from step_dependencies/i.test(sql) ? { rows: [] } : { rows: [{ id: GENERATED_ID }] },
  );

  const result = await ports.plan.addDependency(edge(), () => false);

  assert.equal(result, "added");
  const order = statements(fake.calls)
    .filter((call) => !call.sql.includes("set_config"))
    .map((call) =>
      /for update/.test(call.sql) ? "lock" : /insert/i.test(call.sql) ? "insert" : "read",
    );
  assert.deepEqual(order, ["lock", "read", "insert"]);
  // The lock is on the session's steps, which is what serializes two opposite
  // edges. A lock on the edges alone would leave the phantom between the read
  // and the insert.
  const lock = statements(fake.calls).find((call) => /for update/.test(call.sql));
  assert.match(lock?.sql ?? "", /from plan_steps/);
  assert.deepEqual(lock?.values, [WORKSPACE, SESSION]);
});

test("addDependency asks the predicate with the edges it just read", async () => {
  const existingEdge = {
    workspace_id: WORKSPACE,
    session_id: SESSION,
    step_id: STEP_A,
    depends_on_step_id: STEP_B,
    created_at: new Date(NOW),
  };
  const { ports } = fakeWith((sql) =>
    /from step_dependencies/i.test(sql) ? { rows: [existingEdge] } : { rows: [] },
  );

  let seen: readonly StoredStepDependency[] = [];
  const result = await ports.plan.addDependency(edge(), (existing) => {
    seen = existing;
    return true;
  });

  assert.equal(result, "cycle");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.stepId, STEP_A);
  assert.equal(seen[0]?.dependsOnStepId, STEP_B);
});

test("addDependency reports a duplicate before it asks about cycles", async () => {
  const sameEdge = {
    workspace_id: WORKSPACE,
    session_id: SESSION,
    step_id: STEP_B,
    depends_on_step_id: STEP_A,
    created_at: new Date(NOW),
  };
  const { fake, ports } = fakeWith((sql) =>
    /from step_dependencies/i.test(sql) ? { rows: [sameEdge] } : { rows: [] },
  );

  let asked = false;
  const result = await ports.plan.addDependency(edge(), () => {
    asked = true;
    return true;
  });

  assert.equal(result, "exists");
  assert.equal(asked, false, "a stored edge is a duplicate whatever the graph says");
  assert.ok(!fake.calls.some((call) => /insert into step_dependencies/i.test(call.sql)));
});

test("a refused edge is never inserted", async () => {
  const { fake, ports } = fakeWith((sql) =>
    /from step_dependencies/i.test(sql) ? { rows: [] } : { rows: [] },
  );

  assert.equal(await ports.plan.addDependency(edge(), () => true), "cycle");
  assert.ok(!fake.calls.some((call) => /insert into step_dependencies/i.test(call.sql)));
});

test("listSteps orders by (ordinal, id) so two steps may share an ordinal", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [stepRow()] }));

  await ports.plan.listSteps(WORKSPACE, SESSION);

  assert.match(body(fake.calls).sql, /order by ordinal, id/);
});

test("removeDependency is scoped to the workspace and the session", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [] }));

  await ports.plan.removeDependency(WORKSPACE, SESSION, STEP_B, STEP_A);

  const remove = body(fake.calls);
  assert.match(remove.sql, /delete from step_dependencies/);
  assert.deepEqual(remove.values, [WORKSPACE, SESSION, STEP_B, STEP_A]);
});

// ---------------------------------------------------------------------------
// ActivityPort
// ---------------------------------------------------------------------------

const eventRow = (overrides: Record<string, unknown> = {}) => ({
  id: "77777777-7777-4777-8777-777777777777",
  workspace_id: WORKSPACE,
  session_id: SESSION,
  lane_id: null,
  actor_id: USER,
  type: "plan.step.updated",
  schema_version: 1,
  workspace_sequence: "1",
  session_sequence: "1",
  payload: { stepId: STEP_A },
  occurred_at: new Date(NOW),
  recorded_at: new Date(NOW),
  ...overrides,
});

const appendInput = (overrides: Record<string, unknown> = {}) => ({
  outboxId: "88888888-8888-4888-8888-888888888888",
  eventId: "77777777-7777-4777-8777-777777777777",
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  actorId: USER,
  type: "plan.step.updated",
  schemaVersion: 1,
  sessionSequence: 1,
  payload: { stepId: STEP_A },
  occurredAt: NOW,
  ...overrides,
});

test("append takes the workspace lock before it reads anything", async () => {
  const { fake, ports } = fakeWith((sql) => {
    if (/pg_advisory_xact_lock/i.test(sql)) return { rows: [] };
    if (/from activity_events\s+where id/i.test(sql)) return { rows: [] };
    if (/max\(session_sequence\)/i.test(sql)) return { rows: [{ latest: "0" }] };
    if (/max\(workspace_sequence\)/i.test(sql)) return { rows: [{ latest: "0" }] };
    if (/insert into activity_events/i.test(sql)) return { rows: [eventRow()] };
    return { rows: [] };
  });

  await ports.activity.append(appendInput());

  const order = statements(fake.calls)
    .filter((call) => !call.sql.includes("set_config"))
    .map((call) =>
      /pg_advisory_xact_lock/i.test(call.sql)
        ? "lock"
        : /insert into activity_events/i.test(call.sql)
          ? "event"
          : /insert into outbox_events/i.test(call.sql)
            ? "outbox"
            : /max\(session_sequence\)/i.test(call.sql)
              ? "session"
              : /max\(workspace_sequence\)/i.test(call.sql)
                ? "workspace"
                : "read",
    );
  // Allocation is a read-then-insert that no constraint can arbitrate, so the
  // lock has to come first — before the duplicate read, because a concurrent
  // append of the same id must also serialize.
  assert.deepEqual(order, ["lock", "read", "session", "workspace", "event", "outbox"]);
});

test("append writes the event and its queue row in one transaction", async () => {
  const { fake, ports } = fakeWith((sql) => {
    if (/max\(/i.test(sql)) return { rows: [{ latest: "0" }] };
    if (/insert into activity_events/i.test(sql)) return { rows: [eventRow()] };
    return { rows: [] };
  });

  const result = await ports.activity.append(appendInput());

  assert.equal(result.status, "appended");
  const writes = statements(fake.calls).filter((call) => /insert into/i.test(call.sql));
  assert.equal(writes.length, 2);
  assert.deepEqual(
    writes.map((call) => call.via),
    ["client", "client"],
  );
  const outbox = writes[1];
  assert.match(outbox?.sql ?? "", /insert into outbox_events/);
  assert.equal(outbox?.values?.[0], "88888888-8888-4888-8888-888888888888");
  assert.equal(outbox?.values?.[2], "77777777-7777-4777-8777-777777777777");
});

test("append allocates the next workspace sequence from the stored maximum", async () => {
  const { fake, ports } = fakeWith((sql) => {
    if (/max\(session_sequence\)/i.test(sql)) return { rows: [{ latest: "4" }] };
    if (/max\(workspace_sequence\)/i.test(sql)) return { rows: [{ latest: "9" }] };
    if (/insert into activity_events/i.test(sql))
      return { rows: [eventRow({ workspace_sequence: "10", session_sequence: "5" })] };
    return { rows: [] };
  });

  const result = await ports.activity.append(appendInput({ sessionSequence: 5 }));

  assert.equal(result.status, "appended");
  const insert = statements(fake.calls).find((call) =>
    /insert into activity_events/i.test(call.sql),
  );
  assert.equal(insert?.values?.[7], 10, "workspace_sequence is max + 1");
  assert.equal(
    insert?.values?.[8],
    5,
    "session_sequence is the producer's number, carried verbatim",
  );
});

test("append refuses a session number that is not the next one", async () => {
  const { fake, ports } = fakeWith((sql) => {
    if (/max\(session_sequence\)/i.test(sql)) return { rows: [{ latest: "4" }] };
    return { rows: [] };
  });

  const result = await ports.activity.append(appendInput({ sessionSequence: 9 }));

  assert.deepEqual(result, { status: "session-sequence", expected: 5 });
  assert.ok(!fake.calls.some((call) => /insert into activity_events/i.test(call.sql)));
});

test("append refuses a session-less event that claims a session number", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [] }));

  const result = await ports.activity.append(
    appendInput({ sessionId: undefined, sessionSequence: 3 }),
  );

  assert.deepEqual(result, { status: "session-sequence", expected: 0 });
  assert.ok(!fake.calls.some((call) => /max\(session_sequence\)/i.test(call.sql)));
});

test("append reports a retried event as a duplicate, and compares the payload in SQL", async () => {
  const { fake, ports } = fakeWith((sql) =>
    /from activity_events\s+where id/i.test(sql)
      ? { rows: [eventRow({ same_event: true })] }
      : { rows: [] },
  );

  const result = await ports.activity.append(appendInput());

  assert.equal(result.status, "duplicate");
  const read = statements(fake.calls).find((call) => /from activity_events/i.test(call.sql));
  // `payload = $7::jsonb` is the store's own equality. A JSON.stringify
  // comparison would call every retry a collision, because jsonb does not
  // preserve key order.
  assert.match(read?.sql ?? "", /payload = \$7::jsonb/);
  assert.match(read?.sql ?? "", /session_id is not distinct from \$4::uuid/);
  assert.ok(!fake.calls.some((call) => /insert into activity_events/i.test(call.sql)));
});

test("append reports the same id with different content as reused", async () => {
  const { ports } = fakeWith((sql) =>
    /from activity_events\s+where id/i.test(sql)
      ? { rows: [eventRow({ same_event: false })] }
      : { rows: [] },
  );

  assert.equal((await ports.activity.append(appendInput())).status, "event-id-reused");
});

test("eventsAfter is strictly greater than the cursor and bounded", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [eventRow()] }));

  await ports.activity.eventsAfter(WORKSPACE, 4, 25);

  const select = body(fake.calls);
  assert.match(select.sql, /workspace_sequence > \$2/);
  assert.match(select.sql, /order by workspace_sequence/);
  assert.match(select.sql, /limit \$3/);
  assert.deepEqual(select.values, [WORKSPACE, 4, 25]);
});

test("markDelivered is idempotent and markFailed refuses a delivered row", async () => {
  const { fake, ports } = fakeWith(() => ({
    rows: [{ id: "88888888-8888-4888-8888-888888888888" }],
  }));

  assert.equal(
    await ports.activity.markDelivered(WORKSPACE, "88888888-8888-4888-8888-888888888888", LATER),
    true,
  );
  const delivered = body(fake.calls);
  assert.match(delivered.sql, /and status <> 'delivered'/);
  assert.equal(delivered.values?.[2], LATER);

  const failed = fakeWith(() => ({ rows: [{ id: "88888888-8888-4888-8888-888888888888" }] }));
  assert.equal(
    await failed.ports.activity.markFailed(
      WORKSPACE,
      "88888888-8888-4888-8888-888888888888",
      "sink_timeout",
      LATER,
    ),
    true,
  );
  const update = body(failed.fake.calls);
  assert.match(update.sql, /attempts = attempts \+ 1/);
  // The table's `(status = 'delivered') = (delivered_at is not null)` check
  // makes a failed row carrying a delivery stamp unwritable, so the guard is in
  // the statement rather than in a caller's memory.
  assert.match(update.sql, /and status <> 'delivered'/);
});

test("listOutbox filters by status without a second statement", async () => {
  const { fake, ports } = fakeWith(() => ({ rows: [] }));

  await ports.activity.listOutbox(WORKSPACE, { status: "pending" });

  const select = body(fake.calls);
  assert.match(select.sql, /\$2::text is null or status = \$2::text/);
  assert.deepEqual(select.values, [WORKSPACE, "pending"]);
});
