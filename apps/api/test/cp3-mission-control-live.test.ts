// The fixture-session seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import path from "node:path";
import test, { after, before, type TestContext } from "node:test";
import type { LaneId, PlanStepId, SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../packages/db/src/index.ts";
import {
  deriveMissionControl,
  type MissionControlPresentation,
  type MissionControlSnapshot,
} from "../../desktop-extension/src/session/mission-control.ts";
import { missionControlFromWire } from "../../desktop-extension/src/session/mission-control-wire.ts";
import { createPostgresPorts } from "../src/adapters/postgres.ts";
import { createApiServer } from "../src/server.ts";

/**
 * Mission Control's data path, over HTTP against a real database.
 *
 * WHAT THIS FILE IS FOR
 *
 * The surface's model is tested against snapshots a person wrote, and its wire
 * adapter against payloads copied from the DTO builders. Neither proves the
 * bodies the server actually sends: a fixture copied by hand is a claim about
 * the wire, and this repository has already paid for trusting one of those.
 *
 * So this file starts the real server over the real schema, creates a session
 * through the public routes, reads the five route bodies a client would read,
 * and feeds them through the same adapter and model the extension runs. What it
 * asserts is therefore about the composition, not about a mock.
 *
 * WHAT IT DOES NOT CLAIM
 *
 * It does not prove the editor paints anything — that needs a display, and CI
 * under xvfb is where that runs. It does not prove two desktop clients converge:
 * the extension holds no API credential until the identity checkpoint, so the
 * client half of CP3.5's check is not reachable from here.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../packages/db/migrations");

const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";

const CAPABILITIES = {
  structuredEvents: true,
  approvals: false,
  cancellation: true,
  resume: true,
  hooks: false,
  modelSelection: true,
  transcriptExport: true,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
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
  schema = `api_mission_control_${randomUUID().replaceAll("-", "")}`;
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

const get = (url: string, token: string): Promise<Json> => send(url, { token });

type Workspace = {
  readonly workspaceId: WorkspaceId;
  readonly owner: UserId;
  readonly editor: UserId;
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

/** A workspace with an owner and an editor, inserted the way the gate does it. */
const seedWorkspace = async (): Promise<Workspace> => {
  const workspaceId = randomUUID() as WorkspaceId;
  const owner = randomUUID() as UserId;
  const editor = randomUUID() as UserId;
  const setup = pool();

  for (const userId of [owner, editor]) {
    await setup.query("insert into users (id, email, display_name) values ($1, $2, $3)", [
      userId,
      `${userId}@example.test`,
      "Mission Control User",
    ]);
  }
  await setup.query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Mission Control Workspace",
    owner,
  ]);
  for (const member of [
    { userId: owner, role: "owner" },
    { userId: editor, role: "editor" },
  ] as const) {
    // `memberships` is policed, so the insert needs the workspace context in the
    // same transaction — the same rule every adapter lives by.
    await inWorkspace(setup, workspaceId, async (client) => {
      await client.query(
        "insert into memberships (id, workspace_id, user_id, role) values ($1, $2, $3, $4)",
        [randomUUID(), workspaceId, member.userId, member.role],
      );
    });
  }

  return { workspaceId, owner, editor };
};

/** Sign in through the real route, so the device row is a real Postgres row. */
const signIn = async (
  process: Process,
  workspaceId: WorkspaceId,
  userId: UserId,
  role: "owner" | "editor",
): Promise<string> => {
  const result = await send(`${process.baseUrl}/v1/auth/fixture-session`, {
    method: "POST",
    body: { userId, workspaceId, role },
  });
  assert.equal(result.status, 200, "the fixture sign-in must succeed");
  const token = asObject(result.body).accessToken;
  assert.ok(typeof token === "string");
  return token;
};

/** Every string the surface would paint. */
const renderedText = (presentation: MissionControlPresentation): string[] => {
  const texts: string[] = [presentation.title, presentation.subtitle, presentation.nextAction.text];
  for (const section of presentation.sections) {
    texts.push(section.title);
    for (const row of section.rows) {
      texts.push(row.id, row.label, row.description, row.tooltip);
    }
  }
  return texts;
};

/**
 * Read the five bodies a client reads and hand them to the extension's adapter.
 *
 * This is the whole client half of the surface: fetch, decode, derive. If a
 * route's shape drifts, the adapter refuses it and this helper fails.
 */
const readMissionControl = async (
  process: Process,
  workspaceId: WorkspaceId,
  sessionId: SessionId,
  token: string,
  access: MissionControlSnapshot["access"],
): Promise<MissionControlSnapshot> => {
  const base = `${process.baseUrl}/v1/workspaces/${workspaceId}`;
  const [session, lanes, plan, activity, comments, presence] = await Promise.all([
    get(`${base}/sessions/${sessionId}`, token),
    get(`${base}/sessions/${sessionId}/lanes`, token),
    get(`${base}/sessions/${sessionId}/plan`, token),
    get(`${base}/activity?after=0`, token),
    get(`${base}/sessions/${sessionId}/comments?includeResolved=true`, token),
    get(`${base}/presence?sessionId=${sessionId}`, token),
  ]);
  for (const [name, response] of Object.entries({
    session,
    lanes,
    plan,
    activity,
    comments,
    presence,
  })) {
    assert.equal(response.status, 200, `GET ${name} must succeed`);
  }

  const bodies = {
    session: session.body,
    lanes: lanes.body,
    plan: plan.body,
    activity: activity.body,
    comments: comments.body,
    presence: presence.body,
  };
  const at = new Date().toISOString();
  const result = missionControlFromWire({ access, connection: "live", at, ...bodies });
  if (!result.ok) {
    // Name the body the adapter refused. "malformed" alone would send the next
    // reader through five payloads by hand, and the point of this test is that
    // the server and the adapter disagree about a shape — which one matters.
    const culprit = Object.keys(bodies).find((key) => {
      const probe = missionControlFromWire({
        access,
        connection: "live",
        at,
        [key]: bodies[key as keyof typeof bodies],
      });
      return !probe.ok;
    });
    assert.fail(
      `the wire adapter refused the ${culprit ?? "combined"} body: ${JSON.stringify(bodies[culprit as keyof typeof bodies] ?? bodies)}`,
    );
  }
  return result.snapshot;
};

test("Mission Control reads a live session and names the next action", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const process = await startProcess(t);
  const workspace = await seedWorkspace();
  const ownerToken = await signIn(process, workspace.workspaceId, workspace.owner, "owner");
  const editorToken = await signIn(process, workspace.workspaceId, workspace.editor, "editor");

  const base = `${process.baseUrl}/v1/workspaces/${workspace.workspaceId}`;
  const sessionId = randomUUID() as SessionId;
  const laneId = randomUUID() as LaneId;
  const stepId = randomUUID() as PlanStepId;
  const commentId = randomUUID();

  assert.equal(
    (
      await post(
        `${base}/sessions`,
        { sessionId, goal: "Close the CP3 gate", baseCommit: BASE_COMMIT },
        ownerToken,
      )
    ).status,
    201,
  );
  // Presence inside a session requires being in it, so the editor joins first.
  assert.equal(
    (
      await post(
        `${base}/sessions/${sessionId}/participants`,
        { userId: workspace.editor },
        ownerToken,
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await post(
        `${base}/sessions/${sessionId}/lanes`,
        { laneId, providerId: "claude-code", capabilities: CAPABILITIES },
        editorToken,
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await post(
        `${base}/sessions/${sessionId}/plan/steps`,
        { stepId, title: "Write the surface" },
        ownerToken,
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await post(
        `${base}/sessions/${sessionId}/comments`,
        {
          commentId,
          body: "this reads well",
          anchor: { kind: "path", path: "src/session/mission-control.ts", commit: BASE_COMMIT },
        },
        ownerToken,
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await post(
        `${base}/presence`,
        { sessionId, path: "src/session/mission-control.ts", ttlMs: 60_000 },
        editorToken,
      )
    ).status,
    200,
  );

  const snapshot = await readMissionControl(
    process,
    workspace.workspaceId,
    sessionId,
    ownerToken,
    "owner",
  );
  const presentation = deriveMissionControl(snapshot);

  assert.equal(snapshot.session?.goal, "Close the CP3 gate");
  assert.equal(snapshot.plan[0]?.title, "Write the surface");
  assert.equal(snapshot.comments[0]?.body, "this reads well");
  assert.equal(snapshot.lanes[0]?.providerId, "claude-code");
  assert.equal(snapshot.presence[0]?.path, "src/session/mission-control.ts");

  // Two participants, one of them present. The count is what the row says.
  assert.equal(
    presentation.sections.find((section) => section.id === "people")?.title,
    "People (2, 1 here now)",
  );
  // One pending step and nothing blocked: the next action names it.
  assert.equal(presentation.nextAction.id, "start-next-step");
  assert.match(presentation.nextAction.text, /Write the surface/);
  assert.match(
    renderedText(presentation).join("\n"),
    /this reads well/,
    "a shared comment body is what the comments section is for",
  );
});

test("a private activity payload never reaches the surface", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const SECRET = "PRIVATE_TRANSCRIPT_SENTINEL";
  const process = await startProcess(t);
  const workspace = await seedWorkspace();
  const ownerToken = await signIn(process, workspace.workspaceId, workspace.owner, "owner");

  const sessionId = randomUUID() as SessionId;
  const base = `${process.baseUrl}/v1/workspaces/${workspace.workspaceId}`;
  assert.equal(
    (
      await post(
        `${base}/sessions`,
        { sessionId, goal: "Prove the payload is dropped", baseCommit: BASE_COMMIT },
        ownerToken,
      )
    ).status,
    201,
  );

  // The durable log stores whatever a producer records. This is the worst case:
  // a producer that put an agent transcript in the payload.
  const appended = await process.ports.activity.append({
    outboxId: randomUUID(),
    eventId: randomUUID(),
    workspaceId: workspace.workspaceId,
    sessionId,
    actorId: workspace.owner,
    type: "lane.output",
    schemaVersion: 1,
    sessionSequence: 1,
    payload: { transcript: SECRET, source: SECRET, prompt: SECRET },
    occurredAt: new Date().toISOString(),
  });
  assert.equal(appended.status, "appended");

  const snapshot = await readMissionControl(
    process,
    workspace.workspaceId,
    sessionId,
    ownerToken,
    "owner",
  );
  // The event is in the snapshot, without the payload it was recorded with.
  const laneEvent = snapshot.activity.find((event) => event.type === "lane.output");
  assert.ok(laneEvent !== undefined, "the appended event must be readable");
  assert.deepEqual(Object.keys(laneEvent).sort(), ["actorId", "at", "sequence", "type"]);

  const texts = renderedText(deriveMissionControl(snapshot));
  assert.equal(
    texts.some((text) => text.includes(SECRET)),
    false,
    "a private payload reached the surface",
  );
});
