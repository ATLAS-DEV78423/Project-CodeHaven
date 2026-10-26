import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  BRIDGE_MAX_MESSAGE_BYTES,
  BRIDGE_PROTOCOL_VERSION,
  type BridgeWorkspace,
  createLogger,
  laneIdSchema,
  workspaceIdSchema,
} from "@codehaven/contracts";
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
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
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
  const socketPath = path.join(directory, "bridge.sock");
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
              payload: { protocolVersion: BRIDGE_PROTOCOL_VERSION, bridgeVersion: "0.1.0", workspaces },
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
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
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
  // 1 is the version before the agent commands; this client speaks 2. The
  // socket path is made unusable at the same time, so the refusal can only be
  // the version check: opening a socket would fail as `internal` instead.
  patchSessionFile(bridge.sessionFile, {
    protocolVersion: 1,
    socketPath: path.join(tempDir(t), "no-such-socket.sock"),
  });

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

test("agentDetect answers that a provider is absent when the bridge hosts none", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  // "Not installed" is an answer, not a failure: no adapter is hosted here.
  assert.deepEqual(await client.agentDetect("opencode"), { available: false });
});

test("the four run methods send the contract's shapes and parse the answers", async (t) => {
  const laneId = laneIdSchema.parse("8b7d1f2a-4d61-4f0e-9b3c-2a5e6c7d8f90");
  const sent: { command: string; payload: unknown }[] = [];
  const bridge = await fakeBridge(t, (frame, socket) => {
    const { payload } = frame as { id: string; command: string; payload: unknown };
    sent.push({ command: frame.command, payload });
    const answer = (result: unknown): void => {
      socket.write(`${JSON.stringify({ id: frame.id, status: "ok", payload: result })}\n`);
    };
    switch (frame.command) {
      case "agent.start":
        answer({ runId: "run-1", providerId: "opencode" });
        return;
      case "agent.poll":
        answer({
          events: [
            {
              sequence: 1,
              event: { type: "session_started", agentState: "running", occurredAt: new Date().toISOString() },
            },
          ],
          finished: false,
        });
        return;
      case "agent.send":
        answer({});
        return;
      case "agent.stop":
        answer({ runId: "run-1", state: "cancelled", graceful: true });
        return;
      default:
        answer({});
    }
  });
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const started = await client.agentStart({
    providerId: "opencode",
    workspaceId: workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55"),
    laneId,
    instructions: "fix the failing test",
  });
  assert.equal(started.runId, "run-1");
  assert.equal(started.providerId, "opencode");

  const polled = await client.agentPoll({ runId: started.runId, afterSequence: 0 });
  assert.equal(polled.finished, false);
  assert.equal(polled.events[0]?.sequence, 1);
  assert.equal(polled.events[0]?.event.agentState, "running");

  await client.agentSend({
    runId: started.runId,
    message: { kind: "approval", approvalId: "approval-1", decision: "approve" },
  });

  const stopped = await client.agentStop({ runId: started.runId });
  assert.equal(stopped.runId, "run-1");
  assert.equal(stopped.state, "cancelled");

  // The shapes on the wire are the contract's, not the client's own.
  assert.deepEqual(
    sent.map((entry) => entry.command),
    ["agent.start", "agent.poll", "agent.send", "agent.stop"],
  );
  assert.deepEqual(sent[0]?.payload, {
    providerId: "opencode",
    workspaceId: "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
    laneId,
    instructions: "fix the failing test",
  });
  assert.deepEqual(sent[1]?.payload, { runId: "run-1", afterSequence: 0 });
  assert.deepEqual(sent[3]?.payload, { runId: "run-1" });
});

test("the client refuses an agent answer that does not match the contract", async (t) => {
  const bridge = await fakeBridge(t, (frame, socket) => {
    // A start answer without its provider id.
    socket.write(`${JSON.stringify({ id: frame.id, status: "ok", payload: { runId: "run-1" } })}\n`);
  });
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  await assert.rejects(
    client.agentStart({
      providerId: "opencode",
      workspaceId: workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55"),
      laneId: laneIdSchema.parse("8b7d1f2a-4d61-4f0e-9b3c-2a5e6c7d8f90"),
      instructions: "fix the failing test",
    }),
    (error: unknown) => {
      assert.ok(error instanceof BridgeError, `expected a BridgeError, got ${String(error)}`);
      assert.equal(error.code, "internal");
      assert.match(error.message, /does not match the contract/);
      return true;
    },
  );
});

test("a call after close is refused", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  await client.close();

  await assert.rejects(client.listWorkspaces(), isBridgeError("internal"));
});
