import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  type BridgeResponse,
  createLogger,
  gitStatusResultSchema,
  handshakeResultSchema,
  processLaunchResultSchema,
  processStopResultSchema,
} from "@codehaven/contracts";
import { createBridgeServer } from "../src/server.ts";
import { createWorkspaceRegistry } from "../src/workspace.ts";

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const CLIENT_VERSION = "1.0.0";

const tempDir = (t: TestContext): string => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-bridge-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
};

const workspaceRoot = (t: TestContext): string => {
  const root = path.join(tempDir(t), "workspace");
  mkdirSync(root);
  return root;
};

/** Resolve a promise, or fail the test when it takes too long. */
const withTimeout = async <T>(promise: Promise<T>, ms: number, message: string): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

interface Client {
  send: (frame: unknown) => void;
  sendLine: (line: string) => void;
  write: (data: string) => void;
  next: () => Promise<BridgeResponse>;
  closed: () => Promise<void>;
}

/** A client that speaks the bridge's NDJSON protocol over a real socket. */
const connectClient = (socketPath: string): Client => {
  const socket = createConnection(socketPath);
  socket.setEncoding("utf8");
  socket.on("error", () => {
    // A closed connection is the expected outcome of several cases.
  });
  const lines: string[] = [];
  const waiters: ((line: string) => void)[] = [];
  let buffered = "";
  socket.on("data", (chunk: string) => {
    buffered += chunk;
    let index = buffered.indexOf("\n");
    while (index >= 0) {
      const line = buffered.slice(0, index);
      buffered = buffered.slice(index + 1);
      if (line !== "") {
        const waiter = waiters.shift();
        if (waiter) {
          waiter(line);
        } else {
          lines.push(line);
        }
      }
      index = buffered.indexOf("\n");
    }
  });
  const closed = new Promise<void>((resolve) => {
    socket.once("close", () => resolve());
  });
  return {
    send: (frame) => {
      socket.write(`${JSON.stringify(frame)}\n`);
    },
    sendLine: (line) => {
      socket.write(`${line}\n`);
    },
    write: (data) => {
      socket.write(data);
    },
    next: () =>
      new Promise<BridgeResponse>((resolve) => {
        const take = (line: string): void => {
          resolve(JSON.parse(line) as BridgeResponse);
        };
        const pending = lines.shift();
        if (pending !== undefined) {
          take(pending);
          return;
        }
        waiters.push(take);
      }),
    closed: () => closed,
  };
};

interface RunningBridge {
  socketPath: string;
  workspaceId: (index: number) => string;
}

const startBridge = async (t: TestContext, roots: string[]): Promise<RunningBridge> => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-bridge-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const socketPath = path.join(base, "bridge.sock");
  const registry = createWorkspaceRegistry(roots);
  const server = createBridgeServer({
    token: TOKEN,
    workspaces: registry,
    logger: createLogger(() => {}),
  });
  await server.listen(socketPath);
  t.after(() => server.close());
  return {
    socketPath,
    workspaceId: (index) => registry.workspaces[index]?.workspaceId ?? "",
  };
};

const handshake = async (client: Client, token = TOKEN): Promise<void> => {
  client.send({
    id: "hs",
    command: "handshake",
    payload: { token, protocolVersion: 1, clientVersion: CLIENT_VERSION },
  });
  const response = await client.next();
  assert.equal(response.status, "ok");
};

test("a valid handshake is answered with the approved workspaces", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);

  client.send({
    id: "r1",
    command: "handshake",
    payload: { token: TOKEN, protocolVersion: 1, clientVersion: CLIENT_VERSION },
  });
  const response = await client.next();

  assert.equal(response.status, "ok");
  const payload = handshakeResultSchema.parse(response.payload);
  assert.equal(payload.protocolVersion, 1);
  assert.equal(payload.workspaces.length, 1);
  assert.equal(payload.workspaces[0]?.root, path.resolve(root));
});

test("a handshake with the wrong token is refused and the connection is closed", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = connectClient(bridge.socketPath);

  client.send({
    id: "r1",
    command: "handshake",
    payload: { token: "f".repeat(64), protocolVersion: 1, clientVersion: CLIENT_VERSION },
  });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "unauthorized");
  await withTimeout(client.closed(), 2000, "the connection stayed open");
});

test("a handshake on another protocol version is refused as unsupported", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = connectClient(bridge.socketPath);

  client.send({
    id: "r1",
    command: "handshake",
    payload: { token: TOKEN, protocolVersion: 2, clientVersion: CLIENT_VERSION },
  });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "unsupported");
  await withTimeout(client.closed(), 2000, "the connection stayed open");
});

test("a command before the handshake is refused as unauthorized", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = connectClient(bridge.socketPath);

  client.send({ id: "r1", command: "workspace.list", payload: {} });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "unauthorized");
  await withTimeout(client.closed(), 2000, "the connection stayed open");
});

test("a malformed frame is refused and the connection stays usable", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = connectClient(bridge.socketPath);

  client.sendLine("{not json");
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "invalid_request");

  await handshake(client);
});

test("a frame that is not a bridge request is refused as invalid", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = connectClient(bridge.socketPath);

  client.sendLine(JSON.stringify({ id: "x", command: "nope", payload: {} }));
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "invalid_request");
  assert.equal(response.id, "x");
});

test("an oversized frame is refused and the server keeps serving other clients", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = connectClient(bridge.socketPath);

  client.sendLine("x".repeat(70_000));
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "invalid_request");
  await withTimeout(client.closed(), 2000, "the connection stayed open");

  // A line that never ends is refused as well.
  const unterminated = connectClient(bridge.socketPath);
  unterminated.write("x".repeat(70_000));
  const unterminatedResponse = await unterminated.next();
  assert.equal(unterminatedResponse.status, "error");
  assert.equal(unterminatedResponse.error?.code, "invalid_request");

  const other = connectClient(bridge.socketPath);
  await handshake(other);
});

test("a launch inside the workspace starts a process that can be stopped", async (t) => {
  const root = workspaceRoot(t);
  const sub = path.join(root, "sub");
  mkdirSync(sub);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({
    id: "r1",
    command: "process.launch",
    payload: {
      workspaceId: bridge.workspaceId(0),
      executable: process.execPath,
      args: ["-e", "setTimeout(() => {}, 60000)"],
      cwd: sub,
      approval: { approvedAt: new Date().toISOString(), approvedBy: "user" },
    },
  });
  const response = await client.next();

  assert.equal(response.status, "ok");
  const launched = processLaunchResultSchema.parse(response.payload);
  assert.ok(launched.pid > 0);
  assert.doesNotThrow(() => process.kill(launched.pid, 0));

  client.send({ id: "r2", command: "process.stop", payload: { processId: launched.processId } });
  const stopped = await client.next();

  assert.equal(stopped.status, "ok");
  const result = processStopResultSchema.parse(stopped.payload);
  assert.ok(result.exitCode !== null || result.signal !== null);
});

test("a launch outside the workspace is refused and starts nothing", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({
    id: "r1",
    command: "process.launch",
    payload: {
      workspaceId: bridge.workspaceId(0),
      executable: process.execPath,
      args: ["-e", "setTimeout(() => {}, 60000)"],
      cwd: path.join(root, "..", "outside"),
      approval: { approvedAt: new Date().toISOString(), approvedBy: "user" },
    },
  });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "invalid_request");
  assert.equal(response.payload, undefined);
});

test("a launch through a symlink that leaves the workspace is refused", async (t) => {
  const root = workspaceRoot(t);
  const outside = path.join(tempDir(t), "outside");
  mkdirSync(outside);
  symlinkSync(outside, path.join(root, "escape"));
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({
    id: "r1",
    command: "process.launch",
    payload: {
      workspaceId: bridge.workspaceId(0),
      executable: process.execPath,
      args: ["-e", "setTimeout(() => {}, 60000)"],
      cwd: path.join(root, "escape"),
      approval: { approvedAt: new Date().toISOString(), approvedBy: "user" },
    },
  });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "invalid_request");
  assert.equal(response.payload, undefined);
});

test("a launch of an executable that does not exist is refused", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({
    id: "r1",
    command: "process.launch",
    payload: {
      workspaceId: bridge.workspaceId(0),
      executable: path.join(root, "not-an-executable"),
      args: [],
      cwd: root,
      approval: { approvedAt: new Date().toISOString(), approvedBy: "user" },
    },
  });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.ok(["not_found", "internal"].includes(response.error?.code ?? ""));
});

test("stopping an unknown process is refused as not found", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({ id: "r1", command: "process.stop", payload: { processId: "not-a-process" } });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "not_found");
});

test("git.status reports the repository of a workspace and nothing for a plain directory", async (t) => {
  const base = tempDir(t);
  const repository = path.join(base, "repository");
  mkdirSync(repository);
  execFileSync("git", ["init", "--quiet"], { cwd: repository });
  execFileSync(
    "git",
    [
      "-c",
      "user.email=bridge@example.com",
      "-c",
      "user.name=Bridge",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "init",
    ],
    { cwd: repository },
  );
  const plain = path.join(base, "plain");
  mkdirSync(plain);
  const bridge = await startBridge(t, [repository, plain]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({ id: "r1", command: "git.status", payload: { workspaceId: bridge.workspaceId(0) } });
  const response = await client.next();

  assert.equal(response.status, "ok");
  const payload = gitStatusResultSchema.parse(response.payload);
  assert.equal(payload.repositoryRoot, realpathSync(repository));
  assert.match(payload.head ?? "", /^[0-9a-f]{40}$/);

  client.send({ id: "r2", command: "git.status", payload: { workspaceId: bridge.workspaceId(1) } });
  const plainResponse = await client.next();

  assert.equal(plainResponse.status, "ok");
  const plainPayload = gitStatusResultSchema.parse(plainResponse.payload);
  assert.equal(plainPayload.branch, null);
  assert.equal(plainPayload.head, null);
});
