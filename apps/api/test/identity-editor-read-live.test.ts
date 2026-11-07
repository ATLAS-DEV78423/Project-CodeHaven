// The fixture-session seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import path from "node:path";
import test, { after, before, type TestContext } from "node:test";
import type { PlanStepId, SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../packages/db/src/index.ts";
import { createApiClient } from "../../desktop-extension/src/session/api-client.ts";
import { CREDENTIAL_KEY } from "../../desktop-extension/src/session/credential.ts";
import type { MissionControlPresentation } from "../../desktop-extension/src/session/mission-control.ts";
import { activateShell } from "../../desktop-extension/src/shell/activate.ts";
import { COMMAND_IDS } from "../../desktop-extension/src/shell/commands.ts";
import type { ShellHost } from "../../desktop-extension/src/shell/host.ts";
import { createPostgresPorts } from "../src/adapters/postgres.ts";
import { createApiServer } from "../src/server.ts";

/**
 * The editor's read, over the real routes against the real database.
 *
 * WHAT THIS FILE IS FOR
 *
 * The reader is proven against a real HTTP server serving the routes' shapes,
 * and the shell against a fake client. Neither proves the composition: the
 * shapes were copied from the DTO builders, and a copy is a claim about the
 * wire. This file starts the real server over the real schema, creates a
 * session through the public routes as one client, and then drives the
 * extension's own `activateShell` — with the real API client, the real
 * credential store behind a fake keychain, and the real reader — as another.
 *
 * WHAT IT DOES NOT CLAIM
 *
 * It does not prove the editor paints anything: that needs a display, and CI
 * under xvfb is where that runs. It does not drive the sign-in prompts: the
 * credential is placed in the keychain the way a previous launch would have
 * left it, and activation's `restore()` verifies it with a real request — the
 * prompt flow itself is `account.test.ts`.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../packages/db/migrations");

const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";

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
  schema = `api_editor_read_${randomUUID().replaceAll("-", "")}`;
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
    // The member-remove route lives behind the invitation ports, and this
    // suite kills a membership through it rather than behind the server's back.
    invitationPorts: {
      invitations: ports.invitations,
      membershipWrites: ports.membershipWrites,
      repositoryLinks: ports.repositoryLinks,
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
      "Editor Read User",
    ]);
  }
  await setup.query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Editor Read Workspace",
    owner,
  ]);
  for (const member of [
    { userId: owner, role: "owner" },
    { userId: editor, role: "editor" },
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

  return { workspaceId, owner, editor };
};

/** Sign in through the real route, so the device row is a real Postgres row. */
const deviceSession = async (
  process: Process,
  workspaceId: WorkspaceId,
  userId: UserId,
  role: "owner" | "editor",
): Promise<Record<string, unknown>> => {
  // The fixture-session route takes no token: it names the user, the workspace
  // and the role straight from the body, which is why it is gated out of
  // production and this suite opts in explicitly.
  const result = await send(`${process.baseUrl}/v1/auth/fixture-session`, {
    method: "POST",
    body: { userId, workspaceId, role },
  });
  assert.equal(result.status, 200, "the fixture sign-in must succeed");
  return asObject(result.body);
};

/**
 * A fake host that records what the shell painted and said.
 *
 * The keychain is a map, which is the seam the credential store lives behind;
 * a test writes a stored session into it the way a previous launch would have.
 */
const createFakeHost = () => {
  const handlers = new Map<string, () => void | Promise<void>>();
  const secrets = new Map<string, string>();
  const information: string[] = [];
  const warnings: string[] = [];
  const surfaces: MissionControlPresentation[] = [];

  const host: ShellHost = {
    workspaceFolders: () => ["/home/ada/project"],
    isWorkspaceTrusted: () => true,
    onWorkspaceTrustGranted: () => () => {},
    registerCommand: (id, handler) => {
      handlers.set(id, handler);
    },
    setStatusBar: () => {},
    setViewItems: () => {},
    setMissionControl: (presentation) => {
      surfaces.push(presentation);
    },
    // The preview surface is a separate view; this suite reads Mission Control,
    // so it only has to satisfy the seam.
    setContextPreview: () => {},
    revealContextPreview: () => {},
    setIncomingChanges: () => {},
    revealIncomingChanges: () => {},
    revealMissionControl: () => {},
    showInformation: (message) => {
      information.push(message);
    },
    showWarning: (message) => {
      warnings.push(message);
    },
    secrets: {
      get: async (key) => secrets.get(key),
      store: async (key, value) => {
        secrets.set(key, value);
      },
      delete: async (key) => {
        secrets.delete(key);
      },
    },
    storagePath: (name) => `/tmp/codehaven-live/${name}`,
    exclusions: {
      read: async () => [],
      write: async () => {},
    },
    input: async () => undefined,
    pick: async () => undefined,
    // No launch is approved in this suite; a denial satisfies the seam.
    confirmLaunch: async () => false,
  };

  return {
    host,
    secrets,
    information,
    warnings,
    /** Every string the surface would paint. */
    rendered: (): string[] => {
      const presentation = surfaces.at(-1);
      if (presentation === undefined) {
        return [];
      }
      return [
        presentation.title,
        presentation.subtitle,
        presentation.nextAction.text,
        ...presentation.sections.flatMap((section) => [
          section.title,
          ...section.rows.flatMap((row) => [row.label, row.description, row.tooltip]),
        ]),
      ];
    },
    lastSurface: (): MissionControlPresentation => {
      const presentation = surfaces.at(-1);
      assert.ok(presentation !== undefined, "Mission Control was never painted");
      return presentation;
    },
    run: async (id: string): Promise<void> => {
      const handler = handlers.get(id);
      assert.ok(handler !== undefined, `no command is registered for "${id}"`);
      await handler();
    },
  };
};

/** Let the shell's fire-and-forget restore, and a read over real sockets, land. */
const settle = async (): Promise<void> => {
  for (let round = 0; round < 40; round += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
  }
};

/**
 * Wait until the surface says what the test is about to assert.
 *
 * WHY THIS EXISTS RATHER THAN ANOTHER `settle`
 *
 * The load behind the open command is seven sequential reads against a real
 * database, and how long it takes varies with the machine — a fixed window
 * passes or fails by jitter. This file flaked about half the time on a loaded
 * Windows box, at `HEAD` as much as anywhere, and a flaky live test makes every
 * number it appears in untrustworthy. Waiting for the condition the assertion
 * checks takes the clock out of it; the deadline is a backstop, not the
 * mechanism, and a condition that never arrives still fails the assertion that
 * follows.
 */
const settleUntil = async (
  fake: ReturnType<typeof createFakeHost>,
  said: (surface: MissionControlPresentation) => boolean,
): Promise<void> => {
  for (let round = 0; round < 300; round += 1) {
    if (said(fake.lastSurface())) {
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
};

/** One workspace's session, created and filled by the owner over the routes. */
const seedSession = async (
  process: Process,
  workspace: Workspace,
  ownerToken: string,
): Promise<SessionId> => {
  const base = `${process.baseUrl}/v1/workspaces/${workspace.workspaceId}`;
  const sessionId = randomUUID() as SessionId;
  const stepId = randomUUID() as PlanStepId;
  const commentId = randomUUID();

  assert.equal(
    (
      await post(
        `${base}/sessions`,
        { sessionId, goal: "Close the gate", baseCommit: BASE_COMMIT },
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
  return sessionId;
};

test("the editor reads the session another client created, over the real routes", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const process = await startProcess(t);
  const workspace = await seedWorkspace();
  const ownerSession = await deviceSession(
    process,
    workspace.workspaceId,
    workspace.owner,
    "owner",
  );
  const ownerToken = ownerSession.accessToken;
  assert.ok(typeof ownerToken === "string");
  const editorSession = await deviceSession(
    process,
    workspace.workspaceId,
    workspace.editor,
    "editor",
  );
  const editorToken = editorSession.accessToken;
  assert.ok(typeof editorToken === "string");

  const sessionId = await seedSession(process, workspace, ownerToken as string);
  const base = `${process.baseUrl}/v1/workspaces/${workspace.workspaceId}`;
  assert.equal(
    (
      await post(
        `${base}/presence`,
        { sessionId, path: "src/session/mission-control.ts", ttlMs: 60_000 },
        editorToken as string,
      )
    ).status,
    200,
  );

  // The editor's shell: the credential a previous launch left in the keychain,
  // and the real client pointed at the real server.
  const fake = createFakeHost();
  fake.secrets.set(CREDENTIAL_KEY, JSON.stringify(editorSession));
  const controller = activateShell(fake.host, {
    sessionFilePath: path.join(path.sep, "tmp", "codehaven", "session.json"),
    account: { client: createApiClient({ baseUrl: process.baseUrl }) },
    // No bridge in this test: the shell's own wiring is not what is being read.
    connect: async () => undefined,
  });
  await settle();

  // Activation restored the credential with one real request and painted the
  // signed-in state with nothing loaded — not signed-out.
  assert.equal(fake.lastSurface().nextAction.id, "no-session");

  await fake.run(COMMAND_IDS.openMissionControl);
  await settleUntil(fake, (surface) => surface.subtitle.includes(sessionId.slice(0, 8)));

  // The session the other client created is the one this editor's surface
  // names, and the next action is the one the plan derives from real rows.
  const surface = fake.lastSurface();
  assert.equal(surface.title, "Close the gate");
  assert.match(surface.subtitle, new RegExp(sessionId.slice(0, 8)));
  assert.equal(surface.nextAction.id, "start-next-step");
  assert.match(surface.nextAction.text, /Write the surface/);
  assert.match(fake.rendered().join("\n"), /this reads well/);
  // Two participants — the session's creator and the editor who joined — and
  // the editor is here now.
  assert.equal(
    surface.sections.find((section) => section.id === "people")?.title,
    "People (2, 1 here now)",
  );

  // Nothing the shell said, and nothing the surface painted, carries the token.
  for (const message of [...fake.information, ...fake.warnings]) {
    assert.equal(message.includes(editorToken as string), false, "a message carried the token");
  }
  assert.equal(
    fake
      .rendered()
      .join("\n")
      .includes(editorToken as string),
    false,
  );

  controller.dispose();
});

test("a session that removed this editor paints revoked, over the real routes", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const process = await startProcess(t);
  const workspace = await seedWorkspace();
  const ownerSession = await deviceSession(
    process,
    workspace.workspaceId,
    workspace.owner,
    "owner",
  );
  const ownerToken = ownerSession.accessToken;
  assert.ok(typeof ownerToken === "string");
  const editorSession = await deviceSession(
    process,
    workspace.workspaceId,
    workspace.editor,
    "editor",
  );

  const sessionId = await seedSession(process, workspace, ownerToken as string);
  const base = `${process.baseUrl}/v1/workspaces/${workspace.workspaceId}`;
  // The owner removes the editor from the session. The workspace membership
  // stands, so the read still answers — with the removal in it.
  assert.equal(
    (
      await post(
        `${base}/sessions/${sessionId}/participants/${workspace.editor}/remove`,
        {},
        ownerToken as string,
      )
    ).status,
    200,
  );

  const fake = createFakeHost();
  fake.secrets.set(CREDENTIAL_KEY, JSON.stringify(editorSession));
  const controller = activateShell(fake.host, {
    sessionFilePath: path.join(path.sep, "tmp", "codehaven", "session.json"),
    account: { client: createApiClient({ baseUrl: process.baseUrl }) },
    connect: async () => undefined,
  });
  await settle();

  await fake.run(COMMAND_IDS.openMissionControl);
  await settleUntil(fake, (surface) => surface.nextAction.id === "access-revoked");

  const surface = fake.lastSurface();
  assert.equal(surface.nextAction.id, "access-revoked");
  assert.match(surface.nextAction.text, /Ask a workspace owner to restore it/);
  // The removed participant is not counted among the people: the creator
  // remains, and this editor is not one of them.
  assert.equal(
    surface.sections.find((section) => section.id === "people")?.title,
    "People (1, 0 here now)",
  );

  controller.dispose();
});

test("a credential the server no longer honours signs the editor out", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const process = await startProcess(t);
  const workspace = await seedWorkspace();
  const ownerSession = await deviceSession(
    process,
    workspace.workspaceId,
    workspace.owner,
    "owner",
  );
  const ownerToken = ownerSession.accessToken;
  assert.ok(typeof ownerToken === "string");
  const editorSession = await deviceSession(
    process,
    workspace.workspaceId,
    workspace.editor,
    "editor",
  );

  const fake = createFakeHost();
  fake.secrets.set(CREDENTIAL_KEY, JSON.stringify(editorSession));
  const controller = activateShell(fake.host, {
    sessionFilePath: path.join(path.sep, "tmp", "codehaven", "session.json"),
    account: { client: createApiClient({ baseUrl: process.baseUrl }) },
    connect: async () => undefined,
  });
  await settle();

  // The credential was good at activation: the surface is signed in with
  // nothing loaded, not signed out.
  assert.equal(fake.lastSurface().nextAction.id, "no-session");

  // The membership is removed behind the editor's back. Every device the
  // removed member holds in this workspace dies now, not at the next refresh.
  assert.equal(
    (
      await post(
        `${process.baseUrl}/v1/members/${workspace.editor}/remove`,
        {},
        ownerToken as string,
      )
    ).status,
    200,
  );

  await fake.run(COMMAND_IDS.openMissionControl);
  await settleUntil(fake, (surface) => surface.nextAction.id === "sign-in");

  assert.equal(fake.lastSurface().nextAction.id, "sign-in");
  // The dead credential is not kept: the next activation must not read it again.
  assert.equal(fake.secrets.has(CREDENTIAL_KEY), false);
  assert.ok(
    fake.warnings.some((message) => /no longer valid|has expired/.test(message)),
    "the sign-out said why",
  );

  controller.dispose();
});
