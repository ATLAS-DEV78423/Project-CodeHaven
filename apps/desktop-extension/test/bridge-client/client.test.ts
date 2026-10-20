import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { type BridgeWorkspace, createLogger } from "@codehaven/contracts";
import { createBridgeServer } from "../../../../apps/local-agent-bridge/src/server.ts";
import { writeSessionFile } from "../../../../apps/local-agent-bridge/src/session-file.ts";
import { createWorkspaceRegistry } from "../../../../apps/local-agent-bridge/src/workspace.ts";
import { connectBridge } from "../../src/bridge-client/client.ts";
import { BridgeError } from "../../src/bridge-client/errors.ts";

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const tempDir = (t: TestContext): string => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-client-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
};

/** A directory the bridge may approve as a workspace. */
const workspaceRoot = (t: TestContext): string => {
  const root = path.join(tempDir(t), "workspace");
  mkdirSync(root);
  return root;
};

interface RunningBridge {
  sessionFile: string;
  workspaces: BridgeWorkspace[];
}

/** Start a real bridge and write its session file the way the bridge does. */
const startBridge = async (t: TestContext, roots: string[]): Promise<RunningBridge> => {
  const sessionDirectory = path.join(tempDir(t), "session");
  mkdirSync(sessionDirectory, { recursive: true, mode: 0o700 });
  const socketPath = path.join(sessionDirectory, "bridge.sock");
  const registry = createWorkspaceRegistry(roots);
  const server = createBridgeServer({
    token: TOKEN,
    workspaces: registry,
    logger: createLogger(() => {}),
  });
  await server.listen(socketPath);
  t.after(() => server.close());
  const sessionFile = writeSessionFile(sessionDirectory, {
    socketPath,
    token: TOKEN,
    protocolVersion: 1,
    bridgeVersion: "0.1.0",
    pid: process.pid,
    workspaces: registry.workspaces,
  });
  return { sessionFile, workspaces: registry.workspaces };
};

/** Rewrite the session file with one field replaced. */
const patchSessionFile = (file: string, patch: Record<string, unknown>): void => {
  const session = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...session, ...patch }), { mode: 0o600 });
};

/** Assert that the failure is a bridge failure with the given code. */
const isBridgeError =
  (code: string) =>
  (error: unknown): boolean => {
    assert.ok(error instanceof BridgeError, `expected a BridgeError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  };

test("connectBridge resolves against a valid session file and lists the approved workspace", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const workspaces = await client.listWorkspaces();

  assert.equal(workspaces.length, 1);
  assert.equal(workspaces[0]?.workspaceId, bridge.workspaces[0]?.workspaceId);
  assert.equal(workspaces[0]?.root, path.resolve(root));
});

test("connectBridge refuses a session file whose token is wrong", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  patchSessionFile(bridge.sessionFile, { token: "f".repeat(64) });

  await assert.rejects(
    connectBridge({ sessionFilePath: bridge.sessionFile }),
    isBridgeError("unauthorized"),
  );
});

test("connectBridge refuses a session file with another protocol version", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  patchSessionFile(bridge.sessionFile, { protocolVersion: 2 });

  await assert.rejects(
    connectBridge({ sessionFilePath: bridge.sessionFile }),
    isBridgeError("unsupported"),
  );
});

test("connectBridge refuses a missing session file", async (t) => {
  const missing = path.join(tempDir(t), "session.json");

  await assert.rejects(connectBridge({ sessionFilePath: missing }), isBridgeError("not_found"));
});

test("launchProcess refuses a cwd outside the workspace", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  await assert.rejects(
    client.launchProcess({
      workspaceId: bridge.workspaces[0]?.workspaceId ?? "",
      executable: process.execPath,
      args: ["-e", "setTimeout(() => {}, 60000)"],
      cwd: path.join(root, "..", "outside"),
      approval: { approvedAt: new Date().toISOString(), approvedBy: "user" },
    }),
    isBridgeError("invalid_request"),
  );
});

test("launchProcess starts a process that stopProcess ends", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const launched = await client.launchProcess({
    workspaceId: bridge.workspaces[0]?.workspaceId ?? "",
    executable: process.execPath,
    args: ["-e", "setTimeout(() => {}, 60000)"],
    cwd: root,
    approval: { approvedAt: new Date().toISOString(), approvedBy: "user" },
  });
  assert.ok(launched.pid > 0);

  const stopped = await client.stopProcess(launched.processId);

  assert.equal(stopped.processId, launched.processId);
  assert.ok(stopped.exitCode !== null || stopped.signal !== null);
});

test("gitStatus reports the repository of a workspace", async (t) => {
  const repository = path.join(tempDir(t), "repository");
  mkdirSync(repository);
  execFileSync("git", ["init", "--quiet"], { cwd: repository });
  execFileSync(
    "git",
    [
      "-c",
      "user.email=client@example.com",
      "-c",
      "user.name=Client",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "init",
    ],
    { cwd: repository },
  );
  const bridge = await startBridge(t, [repository]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const status = await client.gitStatus(bridge.workspaces[0]?.workspaceId ?? "");

  assert.equal(status.workspaceId, bridge.workspaces[0]?.workspaceId);
  assert.equal(status.repositoryRoot, realpathSync(repository));
});

test("a call after close is refused", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  await client.close();

  await assert.rejects(client.listWorkspaces(), isBridgeError("internal"));
});
