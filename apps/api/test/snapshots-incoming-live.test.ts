// The fixture-session seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import path from "node:path";
import test, { after, before, type TestContext } from "node:test";
import type {
  DeviceId,
  GitDiffPayload,
  GitDiffResult,
  LaneId,
  SessionId,
  SnapshotId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../packages/db/src/index.ts";
import { createApiClient } from "../../desktop-extension/src/session/api-client.ts";
import type {
  IncomingChangeCommands,
  IncomingLane,
} from "../../desktop-extension/src/session/incoming-changes.ts";
import { readIncomingChanges } from "../../desktop-extension/src/session/incoming-changes-read.ts";
import { createPostgresPorts } from "../src/adapters/postgres.ts";
import { createApiServer } from "../src/server.ts";

/**
 * S2's gate, driven rather than watched.
 *
 * WHAT IS REAL
 *
 * The server, the database, the client and the model. This file starts the real
 * `createApiServer` over Postgres ports in its own schema, signs three clients
 * in through the real fixture-session route, publishes through the real
 * snapshot route, and then drives the extension's own `createApiClient`,
 * `readIncomingChanges` and `deriveIncomingChanges`. Nothing between the HTTP
 * response and the row's sentence is a stand-in.
 *
 * THE ONE STUB
 *
 * The bridge. `git.diff` is a function in this file that answers for the
 * published commits, because this suite has no repository and no worktree to
 * point one at. Passing `undefined` instead would make every row read "Apply
 * needs the local bridge", which would make this test prove the opposite of
 * what it claims. The diff is the only stubbed thing.
 *
 * WHAT IT DOES NOT PROVE
 *
 * That a person saw anything. There is no contributed view in this branch —
 * the paint is the UI lane's — and this file stops at the presentation the
 * paint consumes.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../packages/db/migrations");

const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const SNAPSHOT_COMMIT = "1123456789abcdef0123456789abcdef01234567";
const SNAPSHOT_TREE = "2123456789abcdef0123456789abcdef01234567";

/** The closed capability set a lane joins with; nothing private fits in it. */
const CAPABILITIES = {
  structuredEvents: true,
  approvals: true,
  cancellation: true,
  resume: true,
  hooks: false,
  modelSelection: true,
  transcriptExport: true,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
} as const;

/** The commands a row's verbs point at; the contribution names them in the UI lane. */
const COMMANDS: IncomingChangeCommands = {
  review: "codehaven.reviewSnapshot",
  apply: "codehaven.applySnapshot",
};

let schema: string | undefined;
const openPools: Pool[] = [];

const admin = (): Pool => {
  if (DATABASE_URL === undefined) {
    throw new Error("DATABASE_URL is not set");
  }
  return new Pool({ connectionString: DATABASE_URL });
};

const pool = (): Pool => {
  if (DATABASE_URL === undefined || schema === undefined) {
    throw new Error("the DATABASE_URL-gated setup did not run");
  }
  const created = new Pool({
    connectionString: DATABASE_URL,
    options: `-c search_path=${schema}`,
  });
  openPools.push(created);
  return created;
};

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  // One schema per suite, dropped afterwards. `node --test` runs files
  // concurrently, and migrating the shared database while another suite reads
  // it is how CI failed once already.
  schema = `api_snapshot_incoming_${randomUUID().replaceAll("-", "")}`;
  const setup = admin();
  await setup.query(`create schema ${schema}`);
  await setup.end();

  const database = pool();
  await applyMigrations({
    migrationsDir: MIGRATIONS_DIR,
    execute: async (sql) => {
      await database.query(sql);
    },
    readApplied: async () => {
      const result = await database.query<{ version: string }>(
        "select version from schema_migrations order by version",
      );
      return result.rows.map((row) => row.version);
    },
  });
});

after(async () => {
  await Promise.all(openPools.map((entry) => entry.end().catch(() => undefined)));
  openPools.length = 0;
  if (schema !== undefined && DATABASE_URL !== undefined) {
    const teardown = admin();
    await teardown.query(`drop schema if exists ${schema} cascade`);
    await teardown.end();
  }
  schema = undefined;
});

type Process = {
  readonly baseUrl: string;
  readonly ports: ReturnType<typeof createPostgresPorts>;
};

const startProcess = async (t: TestContext): Promise<Process> => {
  const database = pool();
  const ports = createPostgresPorts({ pool: database });
  const server: Server = createApiServer({
    ports: { devices: ports.devices, memberships: ports.memberships },
    sessionPorts: ports.collaboration,
    commentPorts: ports.commentPorts,
    presencePorts: ports.presencePorts,
    invitationPorts: {
      invitations: ports.invitations,
      membershipWrites: ports.membershipWrites,
      repositoryLinks: ports.repositoryLinks,
      audit: ports.audit,
    },
    // The slice's own surface: the store plus the three ports its
    // authorization reads.
    snapshotPorts: {
      snapshots: ports.snapshots,
      sessions: ports.sessions,
      lanes: ports.lanes,
      memberships: ports.memberships,
      audit: ports.audit,
    },
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  // A listening server keeps the process alive, so the test closes it. Without
  // this the runner hangs instead of failing, which is worse than a red test.
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return { baseUrl: `http://127.0.0.1:${address.port}`, ports };
};

type Json = { readonly status: number; readonly body: unknown };

const asObject = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === "object" && value !== null, "the body must be an object");
  return value as Record<string, unknown>;
};

const send = async (
  url: string,
  init: { readonly method?: string; readonly body?: unknown; readonly token?: string },
): Promise<Json> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.token !== undefined) {
    headers.authorization = `Bearer ${init.token}`;
  }
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: response.status, body: await response.json() };
};

const post = (url: string, body: unknown, token: string): Promise<Json> =>
  send(url, { method: "POST", body, token });

type Workspace = {
  readonly workspaceId: WorkspaceId;
  readonly author: UserId;
  readonly reviewer: UserId;
  readonly observer: UserId;
};

/** Run a statement with the workspace setting in the same transaction. */
const inWorkspace = async <T>(
  database: Pool,
  workspaceId: WorkspaceId,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await database.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('codehaven.workspace_id', $1, true)", [workspaceId]);
    const result = await run(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
};

/**
 * A workspace with three members: the author, the reviewer, and an observer
 * who never touches the snapshot but reads the same row.
 */
const seedWorkspace = async (): Promise<Workspace> => {
  const workspaceId = randomUUID() as WorkspaceId;
  const author = randomUUID() as UserId;
  const reviewer = randomUUID() as UserId;
  const observer = randomUUID() as UserId;
  const setup = pool();

  for (const userId of [author, reviewer, observer]) {
    await setup.query("insert into users (id, email, display_name) values ($1, $2, $3)", [
      userId,
      `${userId}@example.test`,
      "Incoming Changes User",
    ]);
  }
  await setup.query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Incoming Changes Workspace",
    author,
  ]);
  for (const member of [
    { userId: author, role: "owner" },
    { userId: reviewer, role: "editor" },
    { userId: observer, role: "editor" },
  ] as const) {
    // `memberships` is policed, so the insert needs the workspace context in
    // the same transaction — the same rule every adapter lives by.
    await inWorkspace(setup, workspaceId, async (client) => {
      await client.query(
        "insert into memberships (id, workspace_id, user_id, role) values ($1, $2, $3, $4)",
        [randomUUID(), workspaceId, member.userId, member.role],
      );
    });
  }

  return { workspaceId, author, reviewer, observer };
};

/** Sign in through the real route, so the device row is a real Postgres row. */
const deviceSession = async (
  process: Process,
  workspaceId: WorkspaceId,
  userId: UserId,
  role: "owner" | "editor",
): Promise<Record<string, unknown>> => {
  const result = await send(`${process.baseUrl}/v1/auth/fixture-session`, {
    method: "POST",
    body: { userId, workspaceId, role },
  });
  assert.equal(result.status, 200, "the fixture sign-in must succeed");
  return asObject(result.body);
};

const tokenOf = (session: Record<string, unknown>): string => {
  const token = session.accessToken;
  assert.ok(typeof token === "string");
  return token;
};

const deviceOf = (session: Record<string, unknown>): DeviceId => {
  const deviceId = session.deviceId;
  assert.ok(typeof deviceId === "string");
  return deviceId as DeviceId;
};

/**
 * A session the author creates and the other two join, each with its own lane.
 *
 * A lane's actor is whoever joined it, which is what lets the reviewer apply
 * into its own lane and what the server checks before recording the result.
 */
const seedSession = async (
  process: Process,
  workspace: Workspace,
  tokens: { readonly author: string; readonly reviewer: string; readonly observer: string },
): Promise<{
  sessionId: SessionId;
  authorLane: LaneId;
  reviewerLane: LaneId;
  observerLane: LaneId;
}> => {
  const base = `${process.baseUrl}/v1/workspaces/${workspace.workspaceId}`;
  const sessionId = randomUUID() as SessionId;
  const authorLane = randomUUID() as LaneId;
  const reviewerLane = randomUUID() as LaneId;
  const observerLane = randomUUID() as LaneId;

  assert.equal(
    (
      await post(
        `${base}/sessions`,
        { sessionId, goal: "Review an incoming snapshot", baseCommit: BASE_COMMIT },
        tokens.author,
      )
    ).status,
    201,
  );
  for (const userId of [workspace.reviewer, workspace.observer]) {
    assert.equal(
      (await post(`${base}/sessions/${sessionId}/participants`, { userId }, tokens.author)).status,
      201,
    );
  }
  for (const [laneId, token] of [
    [authorLane, tokens.author],
    [reviewerLane, tokens.reviewer],
    [observerLane, tokens.observer],
  ] as const) {
    assert.equal(
      (
        await post(
          `${base}/sessions/${sessionId}/lanes`,
          { laneId, providerId: "opencode", capabilities: CAPABILITIES },
          token,
        )
      ).status,
      201,
    );
  }
  return { sessionId, authorLane, reviewerLane, observerLane };
};

/**
 * The stub bridge: it answers for any commit, because this suite has no
 * repository. Its shape is the contract's, so a model that reads a real diff
 * reads this one the same way.
 */
const stubBridge = {
  gitDiff: async (input: GitDiffPayload): Promise<GitDiffResult> => ({
    workspaceId: input.workspaceId,
    sessionId: input.sessionId,
    laneId: input.laneId,
    baseCommit: input.baseCommit,
    changedPaths: ["src/session/incoming-changes.ts", "apps/api/src/snapshots.ts"],
    fileCount: 2,
    insertions: 41,
    deletions: 7,
    binaryFiles: 0,
    resultCode: "ok",
  }),
};

/**
 * The bridge id the stub is addressed by.
 *
 * No bridge mints an id in this suite, and the read requires one beside a
 * bridge, so the stub takes this fixed branded value. It is deliberately not
 * `workspace.workspaceId`: the tenant's id and the bridge's id are different
 * namespaces, and a call site that swapped them would swap visibly here too.
 */
const STUB_BRIDGE_WORKSPACE = "00000000-0000-4000-8000-000000000000" as WorkspaceId;

test("a second lane sees a snapshot, reviews it, applies it, and the row says so", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const process = await startProcess(t);
  const workspace = await seedWorkspace();
  const base = `${process.baseUrl}/v1/workspaces/${workspace.workspaceId}`;

  const authorSession = await deviceSession(
    process,
    workspace.workspaceId,
    workspace.author,
    "owner",
  );
  const reviewerSession = await deviceSession(
    process,
    workspace.workspaceId,
    workspace.reviewer,
    "editor",
  );
  const observerSession = await deviceSession(
    process,
    workspace.workspaceId,
    workspace.observer,
    "editor",
  );
  const authorToken = tokenOf(authorSession);
  const reviewerToken = tokenOf(reviewerSession);
  const observerToken = tokenOf(observerSession);

  const { sessionId, authorLane, reviewerLane, observerLane } = await seedSession(
    process,
    workspace,
    {
      author: authorToken,
      reviewer: reviewerToken,
      observer: observerToken,
    },
  );

  // 1. A publishes through the real route. The body cannot name a state or a
  // reviewer; the server stamps `published` and the three nulls.
  const snapshotId = randomUUID() as SnapshotId;
  const published = await post(
    `${base}/sessions/${sessionId}/lanes/${authorLane}/snapshots`,
    {
      snapshotId,
      baseCommit: BASE_COMMIT,
      commit: SNAPSHOT_COMMIT,
      tree: SNAPSHOT_TREE,
      ref: `refs/cosession/${sessionId}/${authorLane}/${snapshotId}`,
      authorId: workspace.author,
      deviceId: deviceOf(authorSession),
      idempotencyKey: "incoming-changes-1",
      createdAt: new Date().toISOString(),
    },
    authorToken,
  );
  assert.equal(published.status, 201);
  const publishedRow = asObject(asObject(published.body).snapshot);
  assert.equal(publishedRow.state, "published");
  assert.equal(publishedRow.reviewedBy, null);
  assert.equal(publishedRow.appliedLaneId, null);
  assert.equal(publishedRow.appliedResult, null);

  // 2. B reads A's page with the real client. The snapshot lives under A's
  // lane — B's own page is empty — which is why the read fans out per lane.
  const client = createApiClient({ baseUrl: process.baseUrl });
  const page = await client.readSnapshots(
    reviewerToken,
    workspace.workspaceId,
    sessionId,
    authorLane,
  );
  assert.equal(page.ok, true);
  assert.ok(page.ok);
  const incoming = page.value[0];
  assert.ok(incoming !== undefined);
  assert.equal(incoming.state, "published");
  assert.equal(incoming.reviewedBy, null);
  assert.equal(incoming.appliedLaneId, null);

  // 3. B reviews it. `reviewedBy` is the field this slice added; before it, the
  // row could not say who had reviewed it at all.
  const reviewed = await client.reviewSnapshot(
    reviewerToken,
    workspace.workspaceId,
    sessionId,
    authorLane,
    snapshotId,
  );
  assert.equal(reviewed.ok, true);
  assert.ok(reviewed.ok);
  assert.equal(reviewed.value.state, "reviewed");
  assert.equal(reviewed.value.reviewedBy, workspace.reviewer);

  // 4. B applies it into B's own lane. The source lane is A's; the lane it
  // landed in travels in the body, and the server records both facts.
  const applied = await client.recordSnapshotApply(
    reviewerToken,
    workspace.workspaceId,
    sessionId,
    authorLane,
    snapshotId,
    { targetLaneId: reviewerLane, resultCode: "ok", conflictedPaths: [] },
  );
  assert.equal(applied.ok, true);
  assert.ok(applied.ok);
  assert.equal(applied.value.state, "applied");
  assert.equal(applied.value.appliedLaneId, reviewerLane);
  assert.equal(applied.value.appliedResult, "ok");

  const lanes: readonly IncomingLane[] = [
    { laneId: authorLane, label: "Author lane", actorId: workspace.author },
    { laneId: reviewerLane, label: "Reviewer lane", actorId: workspace.reviewer },
    { laneId: observerLane, label: "Observer lane", actorId: workspace.observer },
  ];
  const read = (accessToken: string, laneId: LaneId, viewerId: UserId) =>
    readIncomingChanges({
      client,
      bridge: stubBridge,
      // The stub echoes ids and accepts any, so the bridge id here is the
      // suite's own fixed value, deliberately not the tenant's: the read's two
      // id namespaces stay visibly separate even against a stub.
      bridgeWorkspaceId: STUB_BRIDGE_WORKSPACE,
      accessToken,
      apiWorkspaceId: workspace.workspaceId,
      sessionId,
      laneId,
      viewerId,
      lanes,
      commands: COMMANDS,
    });

  // 5. B re-reads: the snapshot landed in B's lane, so the row says so.
  const reviewerView = await read(reviewerToken, reviewerLane, workspace.reviewer);
  assert.equal(reviewerView.ok, true);
  assert.ok(reviewerView.ok);
  assert.equal(reviewerView.value.rows.length, 1);
  const reviewerRow = reviewerView.value.rows[0];
  assert.ok(reviewerRow !== undefined);
  assert.equal(reviewerRow.description, "Applied to your lane");
  assert.equal(reviewerRow.id, snapshotId);

  // 6. A third client reads the same row and paints the other sentence. Same
  // snapshot, same database; only the lane it was applied into tells them
  // apart, and only the viewer's own lane makes that sentence differ.
  const observerPage = await client.readSnapshots(
    observerToken,
    workspace.workspaceId,
    sessionId,
    authorLane,
  );
  assert.equal(observerPage.ok, true);
  assert.ok(observerPage.ok);
  const observerRaw = observerPage.value[0];
  assert.ok(observerRaw !== undefined);
  assert.equal(observerRaw.appliedLaneId, reviewerLane);

  const observerView = await read(observerToken, observerLane, workspace.observer);
  assert.equal(observerView.ok, true);
  assert.ok(observerView.ok);
  assert.equal(observerView.value.rows.length, 1);
  const observerRow = observerView.value.rows[0];
  assert.ok(observerRow !== undefined);
  assert.equal(observerRow.id, reviewerRow.id);
  assert.equal(observerRow.description, "Applied to another lane");
});
