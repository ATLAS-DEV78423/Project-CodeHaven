// TypeScript 6 no longer auto-includes @types packages, and no tsconfig covers this
// file's own program root; reference it here so `process` resolves.
/// <reference types="node" />
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createFakeAdapter } from "@codehaven/agent-core";
import { type AgentStartMemoryPackage, MEMORY_PROMPT_VERSION } from "@codehaven/context-core";
import {
  canonicalizeRemoteUrl,
  createLogger,
  laneIdSchema,
  type SessionId,
  sessionIdSchema,
  type WorkspaceId,
} from "@codehaven/contracts";
import { type StartedApi, startApi } from "../../api/src/main.ts";
import { bridgeEndpoint } from "../../local-agent-bridge/src/endpoint.ts";
import { type BridgeServer, createBridgeServer } from "../../local-agent-bridge/src/server.ts";
import { writeSessionFile } from "../../local-agent-bridge/src/session-file.ts";
import { createWorkspaceRegistry } from "../../local-agent-bridge/src/workspace.ts";
import { type BridgeClient, connectBridge } from "../src/bridge-client/client.ts";
import { createApiClient } from "../src/session/api-client.ts";
import { resolveBridgeWorkspace } from "../src/session/bridge-workspace.ts";
import { REPOSITORY_REFUSED, runLane } from "../src/session/lane-run.ts";

/**
 * The workspace-id seam over a real wire (I-3, Task 4).
 *
 * WHAT THIS ADDS OVER EVERY FILE BEFORE IT
 *
 * Tasks 1 and 2 proved the id split against a fake bridge and a fake client:
 * those assertions read "the value that reached `joinLane` was the tenant's and
 * the value that reached `createWorktree` was the bridge's". Neither fake mints
 * an id, and neither can refuse one it did not mint. This file runs the same two
 * production functions — `resolveBridgeWorkspace` and `runLane` — over a real
 * bridge connection, a real throwaway checkout on disk and a real API row in a
 * real database, and reads each result back from the authority that owns it:
 *
 * 1. the lane joined — the row is read back from the API under the tenant's
 *    workspace id, and the same read under the bridge's id is refused;
 * 2. the worktree exists on disk inside the approved root, and the original
 *    checkout's own `git worktree list` names it;
 * 3. the lane's events are durable — they are read back from the API;
 * 4. the label on the handoff is the one the bridge derived from the lane id.
 *    Nothing in this file sends a label, so the value that reaches the handoff —
 *    and the API — can only be the bridge's own, which is what the second
 *    `listWorktrees` reconstructs from the worktree's directory;
 * 5. the two workspace ids are different values, which is load-bearing by
 *    construction: the bridge mints a random UUID per root and the server mints
 *    its own, so no fixture can hand one id to both;
 * 6. a workspace linked to a different repository refuses in the `repository`
 *    phase and costs nothing — no lane row, no worktree.
 *
 * WHAT IT DELIBERATELY DOES NOT CLAIM
 *
 * The agent is `@codehaven/agent-core`'s deterministic fake, so no provider
 * process starts and no model is called: the seam under proof is the pair of ids
 * a lane start crosses, not what runs inside the worktree afterwards. The remote
 * is a URL nothing fetches — `git.identity` reads repository metadata only — and
 * nothing is pushed anywhere. The API is the composition root on a throwaway
 * database this file owns, not a deployment. And no display is involved: this
 * proves the wire, not that a surface paints it.
 *
 * A missing real prerequisite is a failure, never a skip: `DATABASE_URL` unset,
 * no `git` on `PATH`, or a checkout the bridge will not read all end this file
 * red, because a green probe that ran nothing is the failure mode AGENTS.md §2
 * forbids. `pnpm test:lane-seam-live` is the command.
 */

const LIVE_TIMEOUT_MS = 180_000;

/** The local IPC secret this probe mints for itself; never a credential of anyone's. */
const BRIDGE_TOKEN = `${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "")}`;

/** A logger with no sink: the servers this file starts must not add noise to stdout. */
const silentLogger = createLogger(() => undefined);

const git = (cwd: string, ...args: readonly string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const tempDirectory = (prefix: string): string =>
  realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));

/**
 * The managed worktree's directory, as the bridge itself builds it.
 *
 * `apps/local-agent-bridge/src/commands/worktree.ts:99` defaults the managed
 * directory to `.git/codehaven/worktrees`, so a lane lives at
 * `<root>/.git/codehaven/worktrees/<session>/<lane>` — inside `.git`, which is
 * why creating one never dirties the checkout.
 */
const managedWorktreePath = (root: string, sessionId: string, laneId: string): string =>
  path.resolve(root, ".git", "codehaven", "worktrees", sessionId, laneId);

type HttpResponse = { readonly status: number; readonly body: unknown };

/** One JSON call. A bearer token travels in the header and nowhere else. */
const postJson = async (
  url: string,
  body: unknown,
  accessToken?: string,
): Promise<HttpResponse> => {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      ...(accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` }),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => undefined) };
};

/** One authorized JSON read, with the same one-place rule for the token. */
const getJson = async (url: string, accessToken: string): Promise<HttpResponse> => {
  const response = await fetch(url, {
    headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
  });
  return { status: response.status, body: await response.json().catch(() => undefined) };
};

/** A checkout this machine can actually read: one commit, one branch, one remote. */
type RealCheckout = {
  readonly root: string;
  readonly baseCommit: string;
  /** The canonical identity `git.identity` answers for this checkout. */
  readonly canonicalOrigin: string;
};

/**
 * A throwaway repository: `git init`, one committed file, one origin.
 *
 * `baseCommit` is the checkout's real HEAD, because the bridge's preflight
 * refuses any other value (`worktree.ts:373`, `stale_base`) and the honest thing
 * a probe can do about a base commit is read it from the repository it just
 * made. The tree is left clean, because a dirty checkout is refused for reasons
 * outside this task (`worktree.ts:365`). The remote is never fetched: the
 * identity read is `git config` plus `rev-parse`.
 *
 * The directory is the caller's, and made by `takeDirectory` before this runs:
 * a repository that fails half-initialised is still a directory that has to go,
 * and the only way to guarantee that is for the removal to be registered before
 * the first command that could fail.
 */
const createRealCheckout = (root: string, slug: string): RealCheckout => {
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "lane-seam@example.test");
  git(root, "config", "user.name", "lane-seam probe");
  writeFileSync(path.join(root, "README.md"), "the lane seam probe base\n", "utf8");
  git(root, "add", "README.md");
  git(root, "commit", "-qm", "the base commit");
  const baseCommit = git(root, "rev-parse", "HEAD");
  const rawOrigin = `https://github.com/codehaven-probe/${slug}.git`;
  git(root, "remote", "add", "origin", rawOrigin);
  const canonicalOrigin = canonicalizeRemoteUrl(rawOrigin);
  if (canonicalOrigin === undefined) {
    throw new Error("the fixture's own origin is not a remote the contract can canonicalize");
  }
  if (git(root, "status", "--porcelain=v1", "--untracked-files=all") !== "") {
    throw new Error("the fixture checkout is not clean, so the bridge would refuse it");
  }
  return { root, baseCommit, canonicalOrigin };
};

/**
 * The verification code the API delivered to the file mail port.
 *
 * `POST /v1/auth/register` awaits `email.send` before it answers, so the message
 * exists by the time the route returns — there is nothing to wait for and no
 * sleep to add (AGENTS.md §5.4). The directory is never named in a failure: it
 * is a local absolute path (AGENTS.md §5.3).
 */
const readDeliveredCode = (mailDirectory: string, address: string): string => {
  for (const entry of readdirSync(mailDirectory)) {
    const message = readFileSync(path.join(mailDirectory, entry), "utf8");
    if (!message.includes(`To: ${address}`)) {
      continue;
    }
    const code = /code is (\d{6})/.exec(message)?.[1];
    if (code !== undefined) {
      return code;
    }
  }
  throw new Error("the account could not be verified: nothing was delivered to this run's mail");
};

/** Which repository the tenant workspace is linked to, relative to the checkout. */
type LinkedRepository = "the checkout itself" | "a different repository";

/** Everything one scenario owns, and the one way to put it all back. */
type Fixture = {
  readonly bridge: BridgeClient;
  readonly client: ReturnType<typeof createApiClient>;
  readonly accessToken: string;
  /**
   * The API's own base URL, kept so the one call that must bypass the client can
   * be made. The negative check — does the bridge's id resolve a control-plane
   * route? — has to read the status code the server actually answered with, and
   * `createApiClient` never surfaces one: it maps every status to a failure kind
   * (`apps/desktop-extension/src/session/api-client.ts:763-773`), folding `404`
   * and `403` into an outcome that says only "not ok". A refusal is the whole
   * point of this read, so the raw status it carries goes through `fetch`.
   */
  readonly baseUrl: string;
  /** The tenant's workspace id, minted by the API. */
  readonly apiWorkspaceId: string;
  /** The bridge's id for the approved root, minted by the bridge. */
  readonly bridgeWorkspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly checkout: RealCheckout;
  readonly teardown: () => Promise<void>;
};

/**
 * One complete set of real servers for one scenario.
 *
 * Nothing here is re-implemented: the bridge is the product's server and the
 * product's client, the API is `startApi` (the composition root `pnpm dev`
 * runs), the account is registered and verified through the API's own routes and
 * signed in through the real sign-in route, and the workspace's linked
 * repository is written by `POST /v1/workspaces/:id/repository` and read by the
 * client method Task 2 added. The bridge id comes from
 * `resolveBridgeWorkspace(bridge, folder)` — the function under proof — so the
 * ids the assertions below use are the ids the production code chose, not ones
 * this file picked.
 */
const openFixture = async (link: LinkedRepository): Promise<Fixture> => {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error(
      "lane-seam live prerequisite unavailable: DATABASE_URL is not set, so there is no real API to drive",
    );
  }

  const slug = randomUUID().replaceAll("-", "").slice(0, 16);

  // Every resource is registered for removal in the step that makes it, so a run
  // that dies half-built still leaves nothing in `tmpdir()`. The list is torn
  // down in reverse, which puts the three directories — the first things created
  // here — last: Windows refuses to remove a directory a live handle still
  // holds, so the client and the servers close before them.
  const teardowns: Array<() => Promise<void>> = [];
  const takeDirectory = (prefix: string): string => {
    const directory = tempDirectory(prefix);
    teardowns.push(() =>
      rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
    );
    return directory;
  };

  const cleanUp = async (): Promise<void> => {
    let unreleased = 0;
    for (const teardown of [...teardowns].reverse()) {
      // Every resource is attempted even after one fails, and a failure is
      // counted rather than swallowed: a close that cannot release a live handle
      // leaves a worktree or a named pipe behind, and a probe that reports green
      // while it leaks is the failure AGENTS.md §2 forbids. The cause travels as
      // a count and not as the error, because an `rm` or a socket failure carries
      // the local path it could not remove (§5.3).
      try {
        await teardown();
      } catch {
        unreleased += 1;
      }
    }
    if (unreleased > 0) {
      throw new Error(`the lane-seam probe could not release ${unreleased} of its resources`);
    }
  };

  try {
    const checkout = createRealCheckout(takeDirectory("codehaven-lane-seam-checkout-"), slug);
    const sessionDirectory = takeDirectory("codehaven-lane-seam-session-");
    const mailDirectory = takeDirectory("codehaven-lane-seam-mail-");

    // ── The real bridge: it mints the only id it will later accept ─────────
    const socketPath = bridgeEndpoint(sessionDirectory);
    const workspaces = createWorkspaceRegistry([checkout.root]);
    // Registered before it is awaited: `listen` can reject after the server
    // object exists, and a close of a server that never listened is a no-op
    // (`server.ts:982` guards on `listening`), so this costs nothing on the
    // passing path and leaves no bound pipe behind on the failing one.
    const server: BridgeServer = createBridgeServer({
      token: BRIDGE_TOKEN,
      workspaces,
      logger: silentLogger,
    });
    teardowns.push(async () => {
      await server.close();
    });
    await server.listen(socketPath);
    const sessionFile = writeSessionFile(sessionDirectory, {
      socketPath,
      token: BRIDGE_TOKEN,
      protocolVersion: 1,
      bridgeVersion: "0.1.0",
      pid: process.pid,
      workspaces: workspaces.workspaces,
    });
    const bridge = await connectBridge({ sessionFilePath: sessionFile });
    teardowns.push(async () => {
      await bridge.close();
    });

    // ── The real API: the composition root, on a real database ─────────────
    const api: StartedApi = await startApi({
      DATABASE_URL: databaseUrl,
      PORT: "0",
      HOST: "127.0.0.1",
      CODEHAVEN_AUTH_HMAC_KEY: `lane-seam-hmac-${randomUUID()}${randomUUID()}`,
      CODEHAVEN_MAIL_DIR: mailDirectory,
    });
    teardowns.push(async () => {
      await api.close();
    });

    const client = createApiClient({ baseUrl: api.url });
    const email = `lane-seam-${slug}@example.test`;
    const password = `lane-seam-${randomUUID()}`;

    const registered = await postJson(new URL("/v1/auth/register", api.url).href, {
      email,
      password,
    });
    assert.equal(
      registered.status,
      201,
      "the API refused to register the account this probe needs",
    );

    const verified = await postJson(new URL("/v1/auth/email/verify", api.url).href, {
      email,
      code: readDeliveredCode(mailDirectory, email),
    });
    assert.equal(verified.status, 200, "the API refused the code it just delivered");

    // The credential the run signs with comes from the real sign-in route.
    const session = await client.signIn({ email, password });
    if (!session.ok) {
      throw new Error("the real sign-in route refused the account the API itself registered");
    }
    const accessToken = session.value.accessToken;

    const workspaceAnswer = await postJson(
      new URL("/v1/workspaces", api.url).href,
      { name: `lane seam ${slug}` },
      accessToken,
    );
    assert.equal(workspaceAnswer.status, 201, "the API refused to create the tenant workspace");
    const apiWorkspaceId = (workspaceAnswer.body as { workspaceId?: string }).workspaceId;
    if (apiWorkspaceId === undefined) {
      throw new Error("the workspace the API created carried no id");
    }

    const selected = await client.selectWorkspace(accessToken, apiWorkspaceId);
    assert.equal(selected.ok, true, "the owner could not select the workspace it just created");

    const linkedRemoteUrl =
      link === "the checkout itself"
        ? checkout.canonicalOrigin
        : "github.com/codehaven-probe/other";
    const linked = await postJson(
      new URL(`/v1/workspaces/${encodeURIComponent(apiWorkspaceId)}/repository`, api.url).href,
      { remoteUrl: linkedRemoteUrl, defaultBranch: "main", headCommit: checkout.baseCommit },
      accessToken,
    );
    assert.equal(linked.status, 200, "the API refused the repository link this probe needs");

    const sessionId = sessionIdSchema.parse(randomUUID());
    const opened = await postJson(
      new URL(`/v1/workspaces/${encodeURIComponent(apiWorkspaceId)}/sessions`, api.url).href,
      { sessionId, goal: "the lane starts for real", baseCommit: checkout.baseCommit },
      accessToken,
    );
    assert.equal(opened.status, 201, "the API refused the session the lane joins into");

    // ── The seam itself: the bridge's id, learned from the bridge ──────────
    const choice = await resolveBridgeWorkspace(bridge, checkout.root);
    if (!choice.ok) {
      throw new Error(
        `the bridge published no approved workspace for the root it was started on: ${choice.reason}`,
      );
    }

    return {
      bridge,
      client,
      accessToken,
      baseUrl: api.url,
      apiWorkspaceId,
      bridgeWorkspaceId: choice.workspaceId,
      sessionId,
      checkout,
      teardown: cleanUp,
    };
  } catch (error) {
    // A setup failure is the diagnosis and must survive; a teardown failure on
    // top of it is a leak and must not be swallowed either. Both travel, and
    // `cleanUp` names only a count, so nothing adds a path to the message (§5.3).
    const leaked = await cleanUp().catch((teardownError: unknown) => teardownError);
    throw leaked === undefined
      ? error
      : new AggregateError(
          [error, leaked],
          "the lane-seam probe failed and could not fully tear itself down",
        );
  }
};

/** The package a person reviewed, in the shape the preview produces. */
const reviewedPackage = (): AgentStartMemoryPackage => ({
  promptVersion: MEMORY_PROMPT_VERSION,
  renderedInstructions: "Read README.md and report what it says.",
  approvedMemory: [],
  contextManifest: { entries: [], approxBytes: 42 },
  promptHash: "e".repeat(64),
  excluded: [],
});

/** Two events, so the durable log has a first and a last. */
const SCRIPT = {
  steps: [
    { kind: "emit", type: "session_started", state: "running" },
    { kind: "emit", type: "session_finished", state: "completed", detail: "completed" },
  ],
} as const;

/**
 * The label the bridge is expected to answer with, for a lane id.
 *
 * An expected value, computed here and not imported: `managedLabel` in
 * `apps/local-agent-bridge/src/commands/worktree.ts` is the single authority and
 * the product never sends a label at all, so the only thing a caller can check
 * is that the bridge's own derivation — `lane-` plus the lane id's first twelve
 * characters — is what reached the handoff. If the rule changes, this assertion
 * fails loudly instead of quietly agreeing.
 */
const expectedManagedLabel = (laneId: string): string => `lane-${laneId.slice(0, 12)}`;

const runOneLane = async (fixture: Fixture) => {
  const laneId = laneIdSchema.parse(randomUUID());
  const result = await runLane({
    lane: {
      bridge: fixture.bridge,
      client: fixture.client,
      accessToken: fixture.accessToken,
      apiWorkspaceId: fixture.apiWorkspaceId,
      bridgeWorkspaceId: fixture.bridgeWorkspaceId,
      sessionId: fixture.sessionId,
      laneId,
      baseCommit: fixture.checkout.baseCommit,
    },
    package: reviewedPackage(),
    adapterFactory: () => createFakeAdapter({ script: SCRIPT }).adapter,
    // A live probe is run by a person who has just chosen to start it.
    confirm: async () => true,
  });
  return { laneId, result };
};

test("a lane starts for real: two different workspace ids, one join row, one worktree on disk", {
  timeout: LIVE_TIMEOUT_MS,
}, async (t) => {
  const fixture = await openFixture("the checkout itself");
  t.after(async () => {
    await fixture.teardown();
  });
  const { client, accessToken, baseUrl, apiWorkspaceId, bridgeWorkspaceId, sessionId, checkout } =
    fixture;

  // Load-bearing by construction: one id is the server's UUID, the other the
  // bridge's, and no fixture can make them the same value.
  assert.notEqual(apiWorkspaceId, bridgeWorkspaceId);

  const { laneId, result } = await runOneLane(fixture);
  if (!result.ok) {
    // Both halves of this are safe to print: `phase` is one of the union's
    // literals and `message` is one of the contract's fixed sentences, so
    // nothing local about the checkout or the remote travels in it
    // (AGENTS.md §5.3).
    throw new Error(`the lane did not start: ${result.phase} — ${result.message}`);
  }

  // The handoff carries both ids, and they are the two this fixture made: no
  // stub chose either of them.
  assert.equal(result.handoff.apiWorkspaceId, apiWorkspaceId);
  assert.equal(result.handoff.bridgeWorkspaceId, bridgeWorkspaceId);

  const delivered = await result.posted;
  assert.equal(delivered, 2, "the run's events were not all handed to the durable route");

  // (1) The join row, read back from the API under the tenant's id.
  const lanesAnswer = await client.get(
    accessToken,
    `/v1/workspaces/${encodeURIComponent(apiWorkspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes`,
  );
  assert.equal(lanesAnswer.ok, true, "the lane list could not be read back from the API");
  if (!lanesAnswer.ok) {
    return;
  }
  const rows = (lanesAnswer.value as { lanes?: { laneId?: string; worktree?: unknown }[] }).lanes;
  const joinedRow = (rows ?? []).find((row) => row.laneId === laneId);
  assert.ok(joinedRow !== undefined, "the joined lane is not in the API's own lane list");
  assert.ok(
    joinedRow.worktree !== undefined,
    "the lane row carries no worktree metadata, so the attach never landed",
  );

  // The bridge's id addresses nothing on the control plane, which is the whole
  // reason the split exists: one id used in both spaces is a refusal, not a
  // convenience.
  const wrongSpace = await getJson(
    new URL(
      `/v1/workspaces/${encodeURIComponent(bridgeWorkspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes`,
      baseUrl,
    ).href,
    accessToken,
  );
  assert.ok(
    wrongSpace.status === 404 || wrongSpace.status === 403,
    "the bridge's workspace id resolved a control-plane route it was never minted for",
  );

  // (2) The worktree exists on disk, inside the approved root, and the
  // original checkout names it.
  assert.ok(existsSync(result.handoff.cwd), "the handoff's worktree directory is not on disk");
  const insideRoot = path.relative(checkout.root, result.handoff.cwd);
  assert.ok(
    insideRoot !== "" && !insideRoot.startsWith("..") && !path.isAbsolute(insideRoot),
    "the lane's worktree is outside the approved root",
  );
  const listed = git(checkout.root, "worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => path.resolve(line.slice("worktree ".length)));
  assert.ok(
    listed.includes(path.resolve(result.handoff.cwd)),
    "git worktree list in the original checkout does not show the lane's worktree",
  );
  assert.equal(
    result.handoff.metadata.branch,
    `codehaven/${sessionId}/${laneId}`,
    "the attached branch is not the one the bridge creates for this lane",
  );
  // Nobody sent a label anywhere in this run, so the label on the handoff is the
  // one the bridge derived from the lane id — and it is the value that reached
  // the API. This is the assertion the whole task rests on: had `create` still
  // echoed a caller's label and `activate.ts` still sent eight characters, the
  // lane would have joined, the worktree would exist, and verification would have
  // failed and left it behind.
  assert.equal(
    result.handoff.metadata.label,
    expectedManagedLabel(laneId),
    "the label on the handoff is not the one the bridge derives from the lane id",
  );

  // (3) The events are readable back from the API for that lane.
  const replay = await client.readLaneEvents(accessToken, apiWorkspaceId, sessionId, laneId, 0);
  assert.equal(replay.ok, true, "the lane's events could not be read back from the API");
  if (!replay.ok) {
    return;
  }
  assert.ok(replay.value.events.length >= 1, "the API holds no event for the lane it joined");
  assert.equal(
    replay.value.events.at(-1)?.type,
    "session_finished",
    "the durable log does not end where the run ended",
  );
});

test("a workspace linked to another repository refuses before the join, and creates nothing", {
  timeout: LIVE_TIMEOUT_MS,
}, async (t) => {
  const fixture = await openFixture("a different repository");
  t.after(async () => {
    await fixture.teardown();
  });
  const { client, accessToken, apiWorkspaceId, sessionId, checkout } = fixture;
  const { laneId, result } = await runOneLane(fixture);

  if (result.ok) {
    throw new Error("the run joined a lane and provisioned a worktree for another repository");
  }
  assert.equal(result.phase, "repository");
  // The fixed sentence the surface shows, not one built from the values: a
  // refusal that named the remote or the path would leak a local fact
  // (AGENTS.md §5.3).
  assert.equal(result.message, REPOSITORY_REFUSED.remote_mismatch);

  // The join row was never created: the session still lists no lanes.
  const lanesAnswer = await client.get(
    accessToken,
    `/v1/workspaces/${encodeURIComponent(apiWorkspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes`,
  );
  assert.equal(lanesAnswer.ok, true, "the lane list could not be read back from the API");
  if (lanesAnswer.ok) {
    const rows = (lanesAnswer.value as { lanes?: unknown[] }).lanes ?? [];
    assert.equal(rows.length, 0, "the refusal still joined a lane");
  }

  // And nothing appeared on disk.
  assert.equal(
    existsSync(managedWorktreePath(checkout.root, sessionId, laneId)),
    false,
    "the refusal still provisioned a worktree",
  );
});
