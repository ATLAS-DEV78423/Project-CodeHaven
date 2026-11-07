import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  laneCapabilitySchema,
  laneIdSchema,
  sessionIdSchema,
  workspaceIdSchema,
} from "@codehaven/contracts";
import {
  LaneMessagingUnavailable,
  laneMcpServer,
  removeLaneMcpFiles,
  resolveAgentMcpServerPath,
  writeLaneMcpFiles,
} from "../../src/session/lane-messaging.ts";

/**
 * The lane's messaging files, against the real module.
 *
 * The whole point of these files is where the token is NOT: it is in one
 * per-run capability file, and everything else — the configuration, the MCP
 * server's arguments, the returned paths, an error message — carries only a
 * path to that file. Each test names a place the token must never appear and
 * checks it is not there, so a change that inlined the credential into any of
 * them turns a test red.
 *
 * Branded ids are built with the contract schemas' `.parse()`, never a cast:
 * the values passed to the module are the shapes the contract itself accepts.
 */

const TOKEN = "cap-secret-DO-NOT-LEAK-9f3a2b";
const API_URL = "https://api.codehaven.test";
const WORKSPACE = workspaceIdSchema.parse("11111111-1111-4111-8111-111111111111");
const LANE = laneIdSchema.parse("33333333-3333-4333-8333-333333333333");
const SESSION = sessionIdSchema.parse("22222222-2222-4222-8222-222222222222");
const capability = laneCapabilitySchema.parse({
  token: TOKEN,
  laneId: LANE,
  workspaceId: WORKSPACE,
  expiresAt: "2026-01-01T00:00:00.000Z",
});

/** A fake built program: writeLaneMcpFiles names it, it is never executed here. */
const serverPath = (tempRoot: string): string =>
  path.join(tempRoot, "agent-mcp", "dist", "server.js");

test("capability.json holds only the token; config.json names the capability file and no token", async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "codehaven-messaging-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const files = await writeLaneMcpFiles({
    token: capability.token,
    apiUrl: API_URL,
    workspaceId: WORKSPACE,
    laneId: LANE,
    sessionId: SESSION,
    serverPath: serverPath(tempRoot),
    tempRoot,
  });
  t.after(() => removeLaneMcpFiles(files.directory));

  // The credential file is one key and one value: nothing else is written in it.
  const writtenCapability = JSON.parse(await readFile(files.capabilityPath, "utf8")) as unknown;
  assert.deepEqual(writtenCapability, { token: capability.token });

  // The configuration names where the credential is, and carries the routing
  // facts — but the token itself is nowhere in it.
  const config = JSON.parse(await readFile(files.configPath, "utf8")) as Record<string, unknown>;
  assert.deepEqual(config, {
    apiUrl: API_URL,
    workspaceId: WORKSPACE,
    laneId: LANE,
    sessionId: SESSION,
    capabilityFile: files.capabilityPath,
  });
  assert.equal(JSON.stringify(config).includes(capability.token), false);
});

test("the token appears in no returned path, no server argument and no config.json", async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "codehaven-messaging-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const files = await writeLaneMcpFiles({
    token: capability.token,
    apiUrl: API_URL,
    workspaceId: WORKSPACE,
    laneId: LANE,
    sessionId: SESSION,
    serverPath: serverPath(tempRoot),
    tempRoot,
  });
  t.after(() => removeLaneMcpFiles(files.directory));

  // None of the four returned strings carries the credential, and neither does
  // the object as a whole.
  for (const value of [files.serverPath, files.configPath, files.capabilityPath, files.directory]) {
    assert.equal(value.includes(capability.token), false);
  }
  assert.equal(JSON.stringify(files).includes(capability.token), false);

  const server = laneMcpServer(files);
  assert.equal(server.args.join(" ").includes(capability.token), false);
  for (const arg of server.args) {
    assert.equal(arg.includes(capability.token), false);
  }

  assert.equal((await readFile(files.configPath, "utf8")).includes(capability.token), false);
});

test("laneMcpServer is exactly one server named codehaven whose args name the config", async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "codehaven-messaging-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const files = await writeLaneMcpFiles({
    token: capability.token,
    apiUrl: API_URL,
    workspaceId: WORKSPACE,
    laneId: LANE,
    sessionId: SESSION,
    serverPath: serverPath(tempRoot),
    tempRoot,
  });
  t.after(() => removeLaneMcpFiles(files.directory));

  const server = laneMcpServer(files);
  // One server, not a list of them, and its name is the plain configuration key.
  assert.equal(Array.isArray(server), false);
  assert.equal(server.name, "codehaven");
  assert.equal(server.command, "node");
  // The path that travels is the configuration's — never the credential's.
  assert.ok(server.args.includes(files.configPath));
  assert.equal(server.args.includes(files.capabilityPath), false);
  assert.deepEqual(server.args, [files.serverPath, "--config", files.configPath]);
});

test("the messaging files are created outside the lane's worktree", async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "codehaven-messaging-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const worktree = path.join(tempRoot, "lane-worktree");
  await mkdir(worktree);

  const files = await writeLaneMcpFiles({
    token: capability.token,
    apiUrl: API_URL,
    workspaceId: WORKSPACE,
    laneId: LANE,
    sessionId: SESSION,
    serverPath: serverPath(tempRoot),
    tempRoot,
  });
  t.after(() => removeLaneMcpFiles(files.directory));

  // A secret in a worktree is a secret a commit can capture. The directory is
  // created under the temp root, beside — never inside — the worktree path.
  assert.equal(files.directory.startsWith(`${worktree}${path.sep}`), false);
  assert.notEqual(path.dirname(files.directory), worktree);
  assert.equal(path.dirname(files.directory), tempRoot);
});

test("removeLaneMcpFiles removes the directory and never throws when called twice", async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "codehaven-messaging-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const files = await writeLaneMcpFiles({
    token: capability.token,
    apiUrl: API_URL,
    workspaceId: WORKSPACE,
    laneId: LANE,
    sessionId: SESSION,
    serverPath: serverPath(tempRoot),
    tempRoot,
  });

  await removeLaneMcpFiles(files.directory);
  await assert.rejects(() => stat(files.directory));
  // A failed or repeated cleanup is not a failed run: calling it again is safe.
  await assert.doesNotReject(() => removeLaneMcpFiles(files.directory));
  await removeLaneMcpFiles(files.directory);
});

test("a tempRoot that is not a directory reports a bounded files_unavailable", async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "codehaven-messaging-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const blocker = path.join(tempRoot, "not-a-directory");
  await writeFile(blocker, "x", "utf8");

  await assert.rejects(
    () =>
      writeLaneMcpFiles({
        token: capability.token,
        apiUrl: API_URL,
        workspaceId: WORKSPACE,
        laneId: LANE,
        sessionId: SESSION,
        serverPath: serverPath(tempRoot),
        tempRoot: blocker,
      }),
    (error: unknown) => {
      if (!(error instanceof LaneMessagingUnavailable)) return false;
      assert.equal(error.reason, "files_unavailable");
      // The refusal is a fixed sentence and a code: no path and no token.
      assert.equal(error.message.includes(capability.token), false);
      return true;
    },
  );
});

test("resolveAgentMcpServerPath finds the built program on this machine", async (t) => {
  const resolved = await resolveAgentMcpServerPath();
  if (resolved === undefined) {
    t.diagnostic("agent-mcp/dist/server.js is not installed on this machine");
    return;
  }
  assert.equal(resolved.endsWith(path.join("agent-mcp", "dist", "server.js")), true);
  assert.equal((await stat(resolved)).isFile(), true);
});
