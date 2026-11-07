import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  BRIDGE_MAX_MESSAGE_BYTES,
  type BridgeAgentEvent,
  type BridgeWorkspace,
  createLogger,
  deviceIdSchema,
  gitCommitSchema,
  laneIdSchema,
  sessionIdSchema,
  snapshotIdSchema,
  userIdSchema,
  workspaceIdSchema,
} from "@codehaven/contracts";
import { bridgeEndpoint } from "../../../../apps/local-agent-bridge/src/endpoint.ts";
import { createBridgeServer } from "../../../../apps/local-agent-bridge/src/server.ts";
import { writeSessionFile } from "../../../../apps/local-agent-bridge/src/session-file.ts";
import { createWorkspaceRegistry } from "../../../../apps/local-agent-bridge/src/workspace.ts";
import { connectBridge } from "../../src/bridge-client/client.ts";
import { BridgeError } from "../../src/bridge-client/errors.ts";

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

/** A launch declares its whole environment; this is the least a child needs. */
const LAUNCH_ENV = { PATH: process.env.PATH ?? "" };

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
  // The address is the bridge's own rule, not a name joined here: a joined
  // `bridge.sock` is a file path Windows refuses to bind.
  const socketPath = bridgeEndpoint(sessionDirectory);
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

interface FakeBridge {
  /** The session file the client reads. */
  sessionFile: string;
  /** Resolves when the client closed the connection. */
  closed: () => Promise<void>;
}

/**
 * Start a server that answers a handshake and hands every later frame to
 * `respond`, so a test can answer with a payload of its own shape.
 */
const fakeBridge = async (
  t: TestContext,
  respond: (frame: { id: string; command: string }, socket: Socket) => void,
): Promise<FakeBridge> => {
  const directory = path.join(tempDir(t), "session");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // The same rule as the real bridge: the fake answers on the address the
  // session file will name, whatever the platform calls that address.
  const socketPath = bridgeEndpoint(directory);
  const workspaces: BridgeWorkspace[] = [
    {
      workspaceId: workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55"),
      root: directory,
    },
  ];
  let closed!: () => void;
  const clientClosed = new Promise<void>((resolve) => {
    closed = resolve;
  });
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", closed);
    // The client may drop the connection while the server is still writing.
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    let buffer = "";
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let index = buffer.indexOf("\n");
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        const frame = JSON.parse(line) as { id: string; command: string };
        if (frame.command === "handshake") {
          socket.write(
            `${JSON.stringify({
              id: frame.id,
              status: "ok",
              payload: { protocolVersion: 1, bridgeVersion: "0.1.0", workspaces },
            })}\n`,
          );
        } else {
          respond(frame, socket);
        }
        index = buffer.indexOf("\n");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  t.after(() => {
    for (const socket of sockets) {
      socket.destroy();
    }
    server.close();
  });
  const sessionFile = writeSessionFile(directory, {
    socketPath,
    token: TOKEN,
    protocolVersion: 1,
    bridgeVersion: "0.1.0",
    pid: process.pid,
    workspaces,
  });
  return { sessionFile, closed: () => clientClosed };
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
      env: LAUNCH_ENV,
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
    env: LAUNCH_ENV,
  });
  assert.ok(launched.pid > 0);

  const stopped = await client.stopProcess(launched.processId);

  assert.equal(stopped.processId, launched.processId);
  assert.ok(stopped.exitCode !== null || stopped.signal !== null);
});

test("gitStatus reports the repository toplevel of a workspace inside it", async (t) => {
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
  // The workspace is a directory inside the repository, so the reported root
  // can only be the repository toplevel and not an echo of the workspace.
  const nested = path.join(repository, "packages", "nested");
  mkdirSync(nested, { recursive: true });
  const bridge = await startBridge(t, [nested]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const status = await client.gitStatus(bridge.workspaces[0]?.workspaceId ?? "");

  assert.equal(status.workspaceId, bridge.workspaces[0]?.workspaceId);
  assert.equal(status.repositoryRoot, realpathSync(repository));
  assert.notEqual(status.repositoryRoot, realpathSync(nested));
});

test("Git/worktree client methods round-trip metadata and preserve the connection", async (t) => {
  const repository = path.join(tempDir(t), "repository");
  mkdirSync(repository);
  execFileSync("git", ["init", "--quiet", "-b", "main"], { cwd: repository });
  writeFileSync(path.join(repository, "README.md"), "base\n");
  execFileSync("git", ["add", "README.md"], { cwd: repository });
  execFileSync(
    "git",
    [
      "-c",
      "user.email=client@example.com",
      "-c",
      "user.name=Client",
      "commit",
      "--quiet",
      "-m",
      "base",
    ],
    { cwd: repository },
  );
  const baseCommit = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repository,
    encoding: "utf8",
  }).trim();
  const bridge = await startBridge(t, [repository]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());
  const workspaceId = bridge.workspaces[0]?.workspaceId;
  assert.ok(workspaceId);
  const sessionId = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const laneId = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const base = gitCommitSchema.parse(baseCommit);

  const created = await client.createWorktree({
    workspaceId,
    sessionId,
    laneId,
    baseCommit: base,
  });
  assert.equal(created.metadata.state, "ready");
  writeFileSync(path.join(created.path, "README.md"), "base\nchanged\n");

  const diff = await client.gitDiff({ workspaceId, sessionId, laneId, baseCommit: base });
  assert.deepEqual(diff.changedPaths, ["README.md"]);
  assert.equal(diff.insertions, 1);
  assert.equal("diff" in diff, false);

  const listed = await client.listWorktrees(workspaceId);
  assert.equal(listed.worktrees.length, 1);
  assert.equal(listed.worktrees[0]?.metadata.branch, created.metadata.branch);
  // One lane, spelled one way by both bridge answers over a real connection.
  // The label is derived at both ends, so nothing a caller sent can later
  // disagree with what a listing reconstructs from the worktree's directory.
  assert.equal(listed.worktrees[0]?.metadata.label, created.metadata.label);

  await assert.rejects(
    client.removeWorktree({ workspaceId, sessionId, laneId }),
    (error: unknown) => {
      assert.ok(error instanceof BridgeError);
      assert.equal(error.code, "conflict");
      assert.equal(error.details?.gitCode, "git_dirty");
      return true;
    },
  );
  assert.equal((await client.listWorktrees(workspaceId)).worktrees.length, 1);
});

test("createSnapshot and applySnapshot send contract payloads that carry no path", async (t) => {
  const frames: { command: string; payload: Record<string, unknown> }[] = [];
  const workspaceId = workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const sessionId = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const sourceLaneId = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const targetLaneId = laneIdSchema.parse("6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const snapshotId = snapshotIdSchema.parse("7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const authorId = userIdSchema.parse("8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const deviceId = deviceIdSchema.parse("9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const baseCommit = gitCommitSchema.parse("a".repeat(40));
  const snapshotCommit = gitCommitSchema.parse("b".repeat(40));
  const tree = "c".repeat(40);

  const bridge = await fakeBridge(t, (frame, socket) => {
    const raw = frame as unknown as { payload?: Record<string, unknown> };
    frames.push({ command: frame.command, payload: raw.payload ?? {} });
    if (frame.command === "git.snapshot.create") {
      socket.write(
        `${JSON.stringify({
          id: frame.id,
          status: "ok",
          payload: {
            workspaceId,
            sessionId,
            laneId: sourceLaneId,
            metadata: {
              snapshotId,
              workspaceId,
              sessionId,
              laneId: sourceLaneId,
              baseCommit,
              commit: snapshotCommit,
              tree,
              ref: `refs/cosession/${sessionId}/${sourceLaneId}/${snapshotId}`,
              authorId,
              deviceId,
              idempotencyKey: "client-snapshot-1",
              createdAt: new Date().toISOString(),
              state: "local",
              // Required-nullable since 13a5248f/5093987a: a `local` snapshot
              // has never been reviewed or applied, so each transition field
              // is present and null, exactly as the real bridge answers.
              reviewedBy: null,
              appliedLaneId: null,
              appliedResult: null,
              resolvedAt: null,
            },
            resultCode: "ok",
          },
        })}\n`,
      );
      return;
    }
    socket.write(
      `${JSON.stringify({
        id: frame.id,
        status: "ok",
        payload: {
          workspaceId,
          sessionId,
          sourceLaneId,
          targetLaneId,
          baseCommit,
          snapshotCommit,
          conflictedPaths: ["README.md"],
          resultCode: "conflicted",
        },
      })}\n`,
    );
  });
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const snapshot = await client.createSnapshot({
    workspaceId,
    sessionId,
    laneId: sourceLaneId,
    snapshotId,
    baseCommit,
    authorId,
    deviceId,
    idempotencyKey: "client-snapshot-1",
  });
  assert.equal(snapshot.metadata.commit, snapshotCommit);

  const applied = await client.applySnapshot({
    workspaceId,
    sessionId,
    sourceLaneId,
    targetLaneId,
    baseCommit,
    snapshotCommit,
  });
  assert.equal(applied.resultCode, "conflicted");
  assert.deepEqual(applied.conflictedPaths, ["README.md"]);

  assert.deepEqual(
    frames.map((frame) => frame.command),
    ["git.snapshot.create", "git.apply"],
  );
  // The bridge is told ids and commits; a path would be a second source of truth.
  for (const frame of frames) {
    assert.equal("path" in frame.payload, false);
  }
});

test("pushSnapshot and fetchSnapshot send ids and remote and refuse malformed results", async (t) => {
  const frames: { command: string; payload: Record<string, unknown> }[] = [];
  const workspaceId = workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const sessionId = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const laneId = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const snapshotId = snapshotIdSchema.parse("7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const commit = gitCommitSchema.parse("b".repeat(40));
  const bridge = await fakeBridge(t, (frame, socket) => {
    const payload = (frame as unknown as { payload?: Record<string, unknown> }).payload ?? {};
    frames.push({ command: frame.command, payload });
    socket.write(`${JSON.stringify({ id: frame.id, status: "ok", payload: frame.command === "git.push" ? { workspaceId, sessionId, laneId, snapshotId, ref: "refs/cosession/snapshot", commit, remote: "origin", resultCode: "ok" } : { workspaceId } })}\n`);
  });
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());
  const request = { workspaceId, sessionId, laneId, snapshotId, commit, remote: "origin" };
  assert.equal((await client.pushSnapshot(request)).resultCode, "ok");
  await assert.rejects(client.fetchSnapshot({ workspaceId, sessionId, laneId, snapshotId, remote: "origin" }), isBridgeError("internal"));
  assert.deepEqual(frames.map((frame) => frame.command), ["git.push", "git.fetch"]);
  assert.deepEqual(frames.map((frame) => frame.payload.remote), ["origin", "origin"]);
  assert.equal(frames.some((frame) => "path" in frame.payload || "url" in frame.payload), false);
});

test("Git/worktree client validates malformed payloads without sending them", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  await assert.rejects(
    client.gitDiff({
      workspaceId: bridge.workspaces[0]?.workspaceId ?? "",
      sessionId: "not-a-session",
      laneId: "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
      baseCommit: "not-a-commit",
    } as never),
    (error: unknown) => {
      assert.ok(error instanceof BridgeError);
      assert.equal(error.code, "invalid_request");
      assert.equal(error.message, "the request does not match the contract");
      return true;
    },
  );
  assert.equal((await client.listWorkspaces()).length, 1);
});

test("the client refuses a complete frame that is longer than the limit", async (t) => {
  const bridge = await fakeBridge(t, (_frame, socket) => {
    // The frame is finished, so the client must measure the whole line before
    // it handles it. The first write stops exactly at the limit, so the
    // unterminated buffer cannot trip the cap before the newline arrives.
    socket.write("x".repeat(BRIDGE_MAX_MESSAGE_BYTES));
    socket.write("y\n");
  });
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  await assert.rejects(client.listWorkspaces(), (error: unknown) => {
    assert.ok(error instanceof BridgeError, `expected a BridgeError, got ${String(error)}`);
    assert.equal(error.code, "internal");
    assert.match(error.message, /longer than the limit/);
    return true;
  });
  await bridge.closed();
});

test("the client refuses an unterminated frame that is longer than the limit", async (t) => {
  const bridge = await fakeBridge(t, (_frame, socket) => {
    // A frame that never ends: the client must stop buffering it.
    socket.write("x".repeat(BRIDGE_MAX_MESSAGE_BYTES * 4));
  });
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  await assert.rejects(client.listWorkspaces(), (error: unknown) => {
    assert.ok(error instanceof BridgeError, `expected a BridgeError, got ${String(error)}`);
    assert.equal(error.code, "internal");
    assert.match(error.message, /longer than the limit/);
    return true;
  });
  await bridge.closed();
});

test("the client refuses a request that is longer than the frame limit", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  await assert.rejects(
    client.launchProcess({
      workspaceId: bridge.workspaces[0]?.workspaceId ?? "",
      executable: process.execPath,
      args: ["-e", "setTimeout(() => {}, 60000)", "x".repeat(BRIDGE_MAX_MESSAGE_BYTES)],
      cwd: root,
      env: LAUNCH_ENV,
    }),
    (error: unknown) => {
      assert.ok(error instanceof BridgeError, `expected a BridgeError, got ${String(error)}`);
      assert.equal(error.code, "invalid_request");
      assert.match(error.message, /frame limit/);
      return true;
    },
  );

  // The frame was never written, and the connection is still usable.
  const workspaces = await client.listWorkspaces();
  assert.equal(workspaces.length, 1);
});

test("the client refuses a payload that does not match the contract", async (t) => {
  const bridge = await fakeBridge(t, (frame, socket) => {
    socket.write(
      `${JSON.stringify({ id: frame.id, status: "ok", payload: { unexpected: true } })}\n`,
    );
  });
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  await assert.rejects(client.listWorkspaces(), (error: unknown) => {
    assert.ok(error instanceof BridgeError, `expected a BridgeError, got ${String(error)}`);
    assert.equal(error.code, "internal");
    assert.match(error.message, /does not match the contract/);
    return true;
  });
});

test("a call after close is refused", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  await client.close();

  await assert.rejects(client.listWorkspaces(), isBridgeError("internal"));
});

/**
 * The interactive agent transport (E8.2).
 *
 * These run the real bridge server behind a real socket: what is asserted is
 * the protocol the extension uses — a launch that is the same approved command,
 * line-oriented stdin, pushed stdout frames, and an exit that is reported once.
 */

/** Wait for a condition a pushed frame satisfies, without sleeping blindly. */
const until = async (predicate: () => boolean, message: string): Promise<void> => {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(message);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A provider fixture: echoes every line, and exits with 3 on `stop`. */
const ECHO_AGENT_SOURCE = [
  "process.stdin.setEncoding('utf8');",
  "let buffered = '';",
  "process.stdin.on('data', (chunk) => {",
  "  buffered += chunk;",
  "  let index = buffered.indexOf('\\n');",
  "  while (index >= 0) {",
  "    const line = buffered.slice(0, index);",
  "    buffered = buffered.slice(index + 1);",
  "    if (line === 'stop') { process.exit(3); }",
  "    process.stdout.write('echo:' + line + '\\n');",
  "    index = buffered.indexOf('\\n');",
  "  }",
  "});",
].join("\n");

test("an agent streams stdout and its exit over the bridge protocol", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const events: BridgeAgentEvent[] = [];
  const unsubscribe = client.onAgentEvent((event) => events.push(event));
  t.after(unsubscribe);

  const started = await client.launchAgent({
    workspaceId: bridge.workspaces[0]?.workspaceId ?? "",
    executable: process.execPath,
    args: ["-e", ECHO_AGENT_SOURCE],
    cwd: root,
    env: LAUNCH_ENV,
  });
  assert.ok(started.pid > 0);

  await client.writeAgent(started.agentId, "hello");
  await until(
    () => events.some((event) => event.event === "agent.stdout" && event.line === "echo:hello"),
    "the agent's first line never arrived",
  );

  await client.writeAgent(started.agentId, "stop");
  await until(
    () => events.some((event) => event.event === "agent.exit"),
    "the agent's exit never arrived",
  );

  const exit = events.find((event) => event.event === "agent.exit");
  assert.ok(exit !== undefined && exit.event === "agent.exit");
  assert.equal(exit.agentId, started.agentId);
  assert.equal(exit.exitCode, 3);
  // The exit is reported once, however the child ended.
  assert.equal(events.filter((event) => event.event === "agent.exit").length, 1);
});

test("stopping an agent reports the exit through both the response and the frame", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const events: BridgeAgentEvent[] = [];
  const unsubscribe = client.onAgentEvent((event) => events.push(event));
  t.after(unsubscribe);

  const started = await client.launchAgent({
    workspaceId: bridge.workspaces[0]?.workspaceId ?? "",
    executable: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000)"],
    cwd: root,
    env: LAUNCH_ENV,
  });

  const stopped = await client.stopAgent(started.agentId);

  assert.equal(stopped.agentId, started.agentId);
  assert.ok(stopped.exitCode !== null || stopped.signal !== null);
  await until(
    () => events.some((event) => event.event === "agent.exit"),
    "the exit frame never arrived",
  );
});

test("an agent launch is refused outside the approved workspace like any launch", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  await assert.rejects(
    client.launchAgent({
      workspaceId: bridge.workspaces[0]?.workspaceId ?? "",
      executable: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      cwd: path.join(root, "..", "outside"),
      env: LAUNCH_ENV,
    }),
    isBridgeError("invalid_request"),
  );
});
