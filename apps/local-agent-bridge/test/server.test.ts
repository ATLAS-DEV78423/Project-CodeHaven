import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createFakeAdapter, type FakeScript, fakeScripts } from "@codehaven/agent-core";
import {
  agentDetectionResultSchema,
  agentPollResultSchema,
  agentStartResultSchema,
  agentStopResultSchema,
  BRIDGE_PROTOCOL_VERSION,
  type BridgeResponse,
  createLogger,
  gitStatusResultSchema,
  handshakeResultSchema,
  processLaunchResultSchema,
  processStopResultSchema,
} from "@codehaven/contracts";
import type { AgentAdapterFactory } from "../src/agent-runs.ts";
import { ProcessRegistry } from "../src/process-registry.ts";
import { createBridgeServer } from "../src/server.ts";
import { readSessionFile } from "../src/session-file.ts";
import { createWorkspaceRegistry } from "../src/workspace.ts";

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const CLIENT_VERSION = "1.0.0";
const MAIN = path.join(import.meta.dirname, "..", "src", "main.ts");
const ANSWER_TIMEOUT_MS = 5000;

/** A launch declares its whole environment; this is the least a child needs. */
const LAUNCH_ENV = { PATH: process.env.PATH ?? "" };

/** A lane id for a start that is not about lanes. A UUID, because the wire requires one. */
const LANE_ID = "8f14e45f-ceea-467a-9d1c-3f1c0e2f7a11";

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
      withTimeout(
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
        ANSWER_TIMEOUT_MS,
        "the bridge never answered",
      ),
    closed: () => closed,
  };
};

interface RunningBridge {
  socketPath: string;
  workspaceId: (index: number) => string;
}

/**
 * A provider the bridge can host in a test.
 *
 * The repo's fake provider is the fixture, not a second stub: what these tests
 * prove is the handlers, and an adapter's own behaviour is `agent-core`'s test
 * surface. `generic` is the provider id the fake answers to.
 */
const fakeAdapters = (script: FakeScript = fakeScripts.completion()): AgentAdapterFactory[] => {
  const fake = createFakeAdapter({ script });
  return [{ providerId: "generic", create: () => fake.adapter }];
};

const startBridge = async (
  t: TestContext,
  roots: string[],
  agentAdapters: readonly AgentAdapterFactory[] = fakeAdapters(),
): Promise<RunningBridge> => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-bridge-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const socketPath = path.join(base, "bridge.sock");
  const registry = createWorkspaceRegistry(roots);
  const server = createBridgeServer({
    token: TOKEN,
    workspaces: registry,
    logger: createLogger(() => {}),
    agentAdapters,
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
    payload: { token, protocolVersion: BRIDGE_PROTOCOL_VERSION, clientVersion: CLIENT_VERSION },
  });
  const response = await client.next();
  assert.equal(response.status, "ok");
};

/** The pid a helper process wrote into its file, once the file appears. */
const readPidFile = async (file: string): Promise<number> => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (existsSync(file)) {
      const pid = Number.parseInt(readFileSync(file, "utf8").trim(), 10);
      if (Number.isInteger(pid) && pid > 0) {
        return pid;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("the helper never wrote its pid");
};

/** The first line a child process writes to its standard output. */
const readLine = (stream: NodeJS.ReadableStream): Promise<string> =>
  new Promise((resolve) => {
    let buffered = "";
    stream.on("data", (chunk: Buffer | string) => {
      buffered += chunk.toString();
      const index = buffered.indexOf("\n");
      if (index >= 0) {
        resolve(buffered.slice(0, index));
      }
    });
  });

/** Everything a child process writes to a stream. */
const readAll = (stream: NodeJS.ReadableStream): Promise<string> =>
  new Promise((resolve) => {
    let buffered = "";
    stream.on("data", (chunk: Buffer | string) => {
      buffered += chunk.toString();
    });
    stream.on("end", () => resolve(buffered));
  });

/** Resolve with a child's standard error once it contains the given text. */
const waitForStderr = (child: ChildProcess, text: string): Promise<string> =>
  new Promise((resolve) => {
    let buffered = "";
    const stream = child.stderr as NodeJS.ReadableStream;
    stream.on("data", (chunk: Buffer | string) => {
      buffered += chunk.toString();
      if (buffered.includes(text)) {
        resolve(buffered);
      }
    });
  });

/** The exit code of a child process. */
const exited = (child: ChildProcess): Promise<number | null> =>
  new Promise((resolve) => {
    child.once("exit", (code) => resolve(code));
  });

interface BridgeProcess {
  child: ChildProcess;
  code: Promise<number | null>;
  stdout: Promise<string>;
  stderr: Promise<string>;
}

/** Start the real bridge as a child process. */
const startBridgeProcess = (
  t: TestContext,
  args: string[],
  nodeArgs: string[] = [],
): BridgeProcess => {
  const child = spawn(process.execPath, [...nodeArgs, MAIN, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => {
    child.kill("SIGKILL");
  });
  return {
    child,
    code: exited(child),
    stdout: readLine(child.stdout as NodeJS.ReadableStream),
    stderr: readAll(child.stderr as NodeJS.ReadableStream),
  };
};

/**
 * Write a preload that holds a bridge in the window where it refused to start.
 *
 * The bridge refuses to start by throwing, and the throw ends in
 * `process.exit(1)`. The window in which a signal still reaches the bridge's
 * own shutdown is a few microseconds wide, so a test needs the bridge to stay
 * alive in it. The preload defers the first exit, which holds the bridge
 * there until the test signals it.
 */
const writeDeferExitPreload = (t: TestContext): string => {
  const file = path.join(tempDir(t), "defer-exit.cjs");
  writeFileSync(
    file,
    [
      "const realExit = process.exit.bind(process);",
      "let deferred = false;",
      "process.exit = (code) => {",
      "  if (deferred) {",
      "    realExit(code);",
      "    return;",
      "  }",
      "  deferred = true;",
      "  setTimeout(() => realExit(code), 3000);",
      "};",
      "",
    ].join("\n"),
  );
  return file;
};

test("a valid handshake is answered with the approved workspaces", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);

  client.send({
    id: "r1",
    command: "handshake",
    payload: { token: TOKEN, protocolVersion: BRIDGE_PROTOCOL_VERSION, clientVersion: CLIENT_VERSION },
  });
  const response = await client.next();

  assert.equal(response.status, "ok");
  const payload = handshakeResultSchema.parse(response.payload);
  assert.equal(payload.protocolVersion, BRIDGE_PROTOCOL_VERSION);
  assert.equal(payload.workspaces.length, 1);
  assert.equal(payload.workspaces[0]?.root, path.resolve(root));
});

test("a handshake with the wrong token is refused and the connection is closed", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = connectClient(bridge.socketPath);

  client.send({
    id: "r1",
    command: "handshake",
    payload: { token: "f".repeat(64), protocolVersion: BRIDGE_PROTOCOL_VERSION, clientVersion: CLIENT_VERSION },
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
    // Version 2 is this bridge's own; an old client on 1 must be refused here
    // rather than fail later on its first agent call (ADR-0008).
    payload: { token: TOKEN, protocolVersion: 1, clientVersion: CLIENT_VERSION },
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
      env: LAUNCH_ENV,
      approval: {
        approvedAt: new Date().toISOString(),
        approvedBy: "user",
        executable: process.execPath,
        args: ["-e", "setTimeout(() => {}, 60000)"],
        cwd: sub,
      },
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

test("a launch whose environment carries a variable outside the allowlist is refused", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({
    id: "r1",
    command: "process.launch",
    payload: {
      workspaceId: bridge.workspaceId(0),
      // The second variable is the whole point: it is refused, not dropped.
      env: { ...LAUNCH_ENV, SUPER_SECRET_TOKEN: "do-not-pass-this-on" },
      approval: {
        approvedAt: new Date().toISOString(),
        approvedBy: "user",
        executable: process.execPath,
        args: ["-e", "setTimeout(() => {}, 60000)"],
        cwd: root,
      },
    },
  });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "invalid_request");
  assert.equal(response.payload, undefined);
});

test("a launched child receives the declared environment and nothing else", async (t) => {
  const root = workspaceRoot(t);
  // The bridge runs in this process, so this variable is in the environment a
  // child would inherit if the launch did not pass one explicitly.
  const leaked = "CODEHAVEN_BRIDGE_SECRET";
  const previous = process.env[leaked];
  process.env[leaked] = "must-not-reach-a-child";
  t.after(() => {
    if (previous === undefined) {
      delete process.env[leaked];
    } else {
      process.env[leaked] = previous;
    }
  });

  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({
    id: "r1",
    command: "process.launch",
    payload: {
      workspaceId: bridge.workspaceId(0),
      env: { ...LAUNCH_ENV, LANG: "declared-by-the-launch" },
      approval: {
        approvedAt: new Date().toISOString(),
        approvedBy: "user",
        executable: process.execPath,
        // The child writes what it received, because its output is discarded.
        args: ["-e", 'require("node:fs").writeFileSync("env.json", JSON.stringify(process.env))'],
        cwd: root,
      },
    },
  });
  const response = await client.next();
  assert.equal(response.status, "ok");

  const written = path.join(root, "env.json");
  const seen = await withTimeout(
    (async () => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        if (existsSync(written)) {
          return JSON.parse(readFileSync(written, "utf8")) as Record<string, string>;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error("the child never wrote its environment");
    })(),
    10_000,
    "the child never wrote its environment",
  );

  assert.equal(seen.LANG, "declared-by-the-launch");
  assert.equal(seen[leaked], undefined);
  // The declared PATH is the one that arrives, not a merged one.
  assert.equal(seen.PATH, LAUNCH_ENV.PATH);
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
      env: LAUNCH_ENV,
      approval: {
        approvedAt: new Date().toISOString(),
        approvedBy: "user",
        executable: process.execPath,
        args: ["-e", "setTimeout(() => {}, 60000)"],
        cwd: path.join(root, "..", "outside"),
      },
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
      env: LAUNCH_ENV,
      approval: {
        approvedAt: new Date().toISOString(),
        approvedBy: "user",
        executable: process.execPath,
        args: ["-e", "setTimeout(() => {}, 60000)"],
        cwd: path.join(root, "escape"),
      },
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
      env: LAUNCH_ENV,
      approval: {
        approvedAt: new Date().toISOString(),
        approvedBy: "user",
        executable: path.join(root, "not-an-executable"),
        args: [],
        cwd: root,
      },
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

test("stopping a child that ignores SIGTERM settles on the kill deadline", async (t) => {
  const root = workspaceRoot(t);
  const pidFile = path.join(root, "grandchild.pid");
  const registry = new ProcessRegistry();
  // The child ignores SIGTERM, and its grandchild holds the child's output
  // pipe open, so the child never closes. A stop that waited for the close
  // would never settle.
  const script = [
    'const { spawn } = require("node:child_process");',
    'const { writeFileSync } = require("node:fs");',
    'const grandchild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: ["ignore", "inherit", "inherit"] });',
    "writeFileSync(process.argv[1], String(grandchild.pid));",
    'process.on("SIGTERM", () => {});',
    "setTimeout(() => {}, 60000);",
  ].join("\n");
  const launched = registry.launch({
    executable: process.execPath,
    args: ["-e", script, pidFile],
    cwd: root,
    env: LAUNCH_ENV,
    logger: createLogger(() => {}),
  });
  const grandchild = await readPidFile(pidFile);
  t.after(() => {
    try {
      process.kill(grandchild, "SIGKILL");
    } catch {
      // The grandchild is already gone.
    }
  });

  const stopped = await withTimeout(
    registry.stop(launched.processId, 100),
    2000,
    "the stop never settled",
  );

  assert.equal(stopped.exitCode, null);
  assert.equal(stopped.signal, "SIGKILL");
});

test("the registry passes the declared environment and nothing else", async (t) => {
  const root = workspaceRoot(t);
  // This variable is in the registry's own environment, so a spawn without an
  // explicit env would hand it to the child.
  const leaked = "CODEHAVEN_BRIDGE_SECRET";
  const previous = process.env[leaked];
  process.env[leaked] = "must-not-reach-a-child";
  t.after(() => {
    if (previous === undefined) {
      delete process.env[leaked];
    } else {
      process.env[leaked] = previous;
    }
  });

  const registry = new ProcessRegistry();
  t.after(() => registry.terminateAll());
  registry.launch({
    executable: process.execPath,
    args: ["-e", 'require("node:fs").writeFileSync("env.json", JSON.stringify(process.env))'],
    cwd: root,
    env: { ...LAUNCH_ENV, LANG: "declared-by-the-launch" },
    logger: createLogger(() => {}),
  });

  const written = path.join(root, "env.json");
  const seen = await withTimeout(
    (async () => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        if (existsSync(written)) {
          return JSON.parse(readFileSync(written, "utf8")) as Record<string, string>;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error("the child never wrote its environment");
    })(),
    10_000,
    "the child never wrote its environment",
  );

  assert.equal(seen.LANG, "declared-by-the-launch");
  assert.equal(seen[leaked], undefined);
  assert.equal(seen.PATH, LAUNCH_ENV.PATH);
});

test("the bridge keeps its session file in a private session directory", async (t) => {
  const base = tempDir(t);
  const sessionDirectory = path.join(base, "session");
  const root = workspaceRoot(t);
  const bridge = startBridgeProcess(t, [
    "--socket",
    path.join(sessionDirectory, "bridge.sock"),
    "--session-dir",
    sessionDirectory,
    "--workspace",
    root,
  ]);

  const sessionFile = await withTimeout(
    bridge.stdout,
    ANSWER_TIMEOUT_MS,
    "the bridge never printed its session file",
  );

  assert.equal(sessionFile, path.join(sessionDirectory, "session.json"));
  assert.equal(statSync(sessionDirectory).mode & 0o777, 0o700);
  assert.equal(statSync(sessionFile).mode & 0o777, 0o600);

  bridge.child.kill("SIGTERM");
  assert.equal(await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never exited"), 0);
  assert.equal(existsSync(sessionFile), false);
  assert.equal(existsSync(path.join(sessionDirectory, "bridge.sock")), false);
});

test("a signal that arrives right after the bridge announces itself still cleans up", async (t) => {
  // The bridge used to register its signal handlers after it printed the
  // session file, so a signal that arrived in that window killed the process
  // with the default disposition and left a session file with a live token
  // and a stale socket behind. The race is narrow, so it is run repeatedly.
  for (let round = 0; round < 10; round += 1) {
    const base = tempDir(t);
    const sessionDirectory = path.join(base, "session");
    const socketPath = path.join(sessionDirectory, "bridge.sock");
    const workspace = path.join(base, "workspace");
    mkdirSync(workspace);
    const bridge = startBridgeProcess(t, [
      "--socket",
      socketPath,
      "--session-dir",
      sessionDirectory,
      "--workspace",
      workspace,
    ]);

    // The signal is sent in the same tick the announcement arrives in, which
    // is the window in which the handlers used to be registered too late.
    (bridge.child.stdout as NodeJS.ReadableStream).on("data", () => {
      bridge.child.kill("SIGTERM");
    });

    assert.equal(
      await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never exited"),
      0,
      `round ${round}`,
    );
    assert.equal(existsSync(path.join(sessionDirectory, "session.json")), false, `round ${round}`);
    assert.equal(existsSync(socketPath), false, `round ${round}`);
  }
});

test("the bridge starts again after a crash and refuses the old token", async (t) => {
  const base = tempDir(t);
  const sessionDirectory = path.join(base, "session");
  const socketPath = path.join(sessionDirectory, "bridge.sock");
  const workspace = path.join(base, "workspace");
  mkdirSync(workspace);
  const bridgeArguments = [
    "--socket",
    socketPath,
    "--session-dir",
    sessionDirectory,
    "--workspace",
    workspace,
  ];

  const first = startBridgeProcess(t, bridgeArguments);
  const firstSession = await withTimeout(
    first.stdout,
    ANSWER_TIMEOUT_MS,
    "the bridge never printed its session file",
  );
  const firstToken = readSessionFile(firstSession).token;

  // A crash leaves the socket file behind: the process is killed, so nothing
  // cleans up after it.
  first.child.kill("SIGKILL");
  await withTimeout(first.code, ANSWER_TIMEOUT_MS, "the bridge never died");
  assert.equal(existsSync(socketPath), true);

  // The new bridge takes the socket path over and starts again.
  const second = startBridgeProcess(t, bridgeArguments);
  const secondSession = await withTimeout(
    second.stdout,
    ANSWER_TIMEOUT_MS,
    "the bridge never started again",
  );
  assert.notEqual(readSessionFile(secondSession).token, firstToken);

  // The token of the crashed run is refused.
  const client = connectClient(socketPath);
  client.send({
    id: "r1",
    command: "handshake",
    payload: { token: firstToken, protocolVersion: BRIDGE_PROTOCOL_VERSION, clientVersion: CLIENT_VERSION },
  });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "unauthorized");
});

test("a second bridge refuses to take over a live bridge's socket", async (t) => {
  const base = tempDir(t);
  const sessionDirectory = path.join(base, "session");
  const socketPath = path.join(sessionDirectory, "bridge.sock");
  const workspace = path.join(base, "workspace");
  mkdirSync(workspace);
  const bridgeArguments = [
    "--socket",
    socketPath,
    "--session-dir",
    sessionDirectory,
    "--workspace",
    workspace,
  ];

  const first = startBridgeProcess(t, bridgeArguments);
  await withTimeout(first.stdout, ANSWER_TIMEOUT_MS, "the bridge never printed its session file");

  // The second bridge finds a live socket and refuses to start.
  const second = startBridgeProcess(t, bridgeArguments);
  assert.equal(await withTimeout(second.code, ANSWER_TIMEOUT_MS, "the bridge never exited"), 1);
  assert.match(await second.stderr, /already listening/);

  // The first bridge is untouched and still serves a handshake.
  const client = connectClient(socketPath);
  client.send({
    id: "r1",
    command: "handshake",
    payload: {
      token: readSessionFile(path.join(sessionDirectory, "session.json")).token,
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      clientVersion: CLIENT_VERSION,
    },
  });
  const response = await client.next();

  assert.equal(response.status, "ok");
});

test("a bridge that refused to start leaves the live bridge's socket alone", async (t) => {
  const base = tempDir(t);
  const sessionDirectory = path.join(base, "session");
  const socketPath = path.join(sessionDirectory, "bridge.sock");
  const workspace = path.join(base, "workspace");
  mkdirSync(workspace);
  const bridgeArguments = [
    "--socket",
    socketPath,
    "--session-dir",
    sessionDirectory,
    "--workspace",
    workspace,
  ];

  const live = startBridgeProcess(t, bridgeArguments);
  await withTimeout(live.stdout, ANSWER_TIMEOUT_MS, "the bridge never printed its session file");

  // The second bridge finds the live socket and refuses to start. It is held
  // in that state, so the signal below reaches a bridge that never bound the
  // socket: its shutdown must not take the live bridge's socket away.
  const second = startBridgeProcess(t, bridgeArguments, ["--require", writeDeferExitPreload(t)]);
  await withTimeout(
    waitForStderr(second.child, "already listening"),
    ANSWER_TIMEOUT_MS,
    "the second bridge never refused to start",
  );

  second.child.kill("SIGTERM");
  await withTimeout(second.code, ANSWER_TIMEOUT_MS, "the second bridge never exited");

  // The live bridge keeps its socket and still answers its clients.
  assert.equal(existsSync(socketPath), true);
  const client = connectClient(socketPath);
  client.send({
    id: "r1",
    command: "handshake",
    payload: {
      token: readSessionFile(path.join(sessionDirectory, "session.json")).token,
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      clientVersion: CLIENT_VERSION,
    },
  });
  const response = await client.next();

  assert.equal(response.status, "ok");
});

test("a startup failure names the reason without naming a path", async (t) => {
  const base = tempDir(t);
  const missing = path.join(base, "not-a-workspace");

  const bridge = startBridgeProcess(t, [
    "--socket",
    path.join(base, "session", "bridge.sock"),
    "--session-dir",
    path.join(base, "session"),
    "--workspace",
    missing,
  ]);

  assert.equal(await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never exited"), 1);
  const stderr = await bridge.stderr;
  assert.match(stderr, /workspace root does not exist/);
  assert.equal(stderr.includes(missing), false);
  assert.equal(stderr.includes(base), false);
});

test("a startup failure never prints a filesystem path", async (t) => {
  const base = tempDir(t);
  const blocker = path.join(base, "blocker");
  writeFileSync(blocker, "not a directory");
  const workspace = path.join(base, "workspace");
  mkdirSync(workspace);

  // The session directory cannot be created: its parent is a file.
  const bridge = startBridgeProcess(t, [
    "--socket",
    path.join(blocker, "session", "bridge.sock"),
    "--session-dir",
    path.join(blocker, "session"),
    "--workspace",
    workspace,
  ]);

  assert.equal(await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never exited"), 1);
  const stderr = await bridge.stderr;
  assert.equal(stderr.includes(base), false);
  assert.match(stderr, /bridge\.startup\.failed/);
});

test("the bridge refuses a socket outside the session directory", async (t) => {
  const base = tempDir(t);
  const shared = path.join(base, "shared");
  mkdirSync(shared);
  chmodSync(shared, 0o755);

  const bridge = startBridgeProcess(t, [
    "--socket",
    path.join(shared, "bridge.sock"),
    "--session-dir",
    path.join(base, "session"),
    "--workspace",
    workspaceRoot(t),
  ]);

  assert.equal(
    await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never refused to start"),
    1,
  );
  assert.match(await bridge.stderr, /session directory/);
  // The bridge never locks down a directory it does not own.
  assert.equal(statSync(shared).mode & 0o777, 0o755);
});

test("the bridge refuses a session directory that is a symbolic link", async (t) => {
  const base = tempDir(t);
  const target = path.join(base, "target");
  mkdirSync(target);
  chmodSync(target, 0o755);
  const link = path.join(base, "session");
  symlinkSync(target, link);

  const bridge = startBridgeProcess(t, [
    "--socket",
    path.join(link, "bridge.sock"),
    "--session-dir",
    link,
    "--workspace",
    workspaceRoot(t),
  ]);

  assert.equal(
    await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never refused to start"),
    1,
  );
  assert.match(await bridge.stderr, /symbolic link/);
  // The target of the link is never touched.
  assert.equal(statSync(target).mode & 0o777, 0o755);
  assert.equal(existsSync(path.join(target, "session.json")), false);
});

test("the bridge refuses a session directory owned by another user", async (t) => {
  const uid = process.getuid?.();
  if (uid === undefined) {
    t.skip("the platform has no user id");
    return;
  }
  if (uid !== 0) {
    t.skip("only root can hand a directory to another user");
    return;
  }
  const base = tempDir(t);
  const foreign = path.join(base, "foreign");
  mkdirSync(foreign);
  chownSync(foreign, 65534, 65534);

  const bridge = startBridgeProcess(t, [
    "--socket",
    path.join(foreign, "bridge.sock"),
    "--session-dir",
    foreign,
    "--workspace",
    workspaceRoot(t),
  ]);

  assert.equal(
    await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never refused to start"),
    1,
  );
  assert.match(await bridge.stderr, /owned by this user/);
});

test("the bridge refuses a socket inside a symlinked subdirectory", async (t) => {
  const base = tempDir(t);
  const sessionDirectory = path.join(base, "session");
  mkdirSync(sessionDirectory);
  const outside = path.join(base, "outside");
  mkdirSync(outside);
  symlinkSync(outside, path.join(sessionDirectory, "link"));

  const bridge = startBridgeProcess(t, [
    "--socket",
    path.join(sessionDirectory, "link", "bridge.sock"),
    "--session-dir",
    sessionDirectory,
    "--workspace",
    workspaceRoot(t),
  ]);

  assert.equal(
    await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never refused to start"),
    1,
  );
  assert.match(await bridge.stderr, /session directory/);
  // The socket never lands outside the private directory.
  assert.equal(existsSync(path.join(outside, "bridge.sock")), false);
});

test("the bridge accepts a socket in a nested directory of the session directory", async (t) => {
  const base = tempDir(t);
  const sessionDirectory = path.join(base, "session");
  mkdirSync(sessionDirectory);
  const nested = path.join(sessionDirectory, "nested");
  mkdirSync(nested);

  const bridge = startBridgeProcess(t, [
    "--socket",
    path.join(nested, "bridge.sock"),
    "--session-dir",
    sessionDirectory,
    "--workspace",
    workspaceRoot(t),
  ]);

  const sessionFile = await withTimeout(
    bridge.stdout,
    ANSWER_TIMEOUT_MS,
    "the bridge never printed its session file",
  );

  assert.equal(sessionFile, path.join(sessionDirectory, "session.json"));
  assert.equal(existsSync(path.join(nested, "bridge.sock")), true);
});

test("agent.detect answers availability through the result, not an error", async (t) => {
  const bridge = await startBridge(t, [workspaceRoot(t)]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({ id: "r1", command: "agent.detect", payload: { providerId: "generic" } });
  const hosted = await client.next();

  assert.equal(hosted.status, "ok");
  assert.equal(agentDetectionResultSchema.parse(hosted.payload).available, true);

  // A provider this bridge does not host is an answer too: "not installed" is
  // what a surface displays, not a failure it has to interpret.
  client.send({ id: "r2", command: "agent.detect", payload: { providerId: "codex" } });
  const absent = await client.next();

  assert.equal(absent.status, "ok");
  assert.equal(agentDetectionResultSchema.parse(absent.payload).available, false);
});

test("agent.start refuses a client-named cwd, an unapproved workspace and an unhosted provider", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  const start = (id: string, payload: Record<string, unknown>): void => {
    client.send({ id, command: "agent.start", payload });
  };

  // The bridge resolves the root; a payload that names a cwd is not the shape
  // of a start at all, so the request is refused before any handler runs.
  start("r1", {
    providerId: "generic",
    workspaceId: bridge.workspaceId(0),
    laneId: LANE_ID,
    instructions: "read the plan",
    cwd: root,
  });
  const withCwd = await client.next();
  assert.equal(withCwd.status, "error");
  assert.equal(withCwd.error?.code, "invalid_request");

  start("r2", {
    providerId: "generic",
    workspaceId: "6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    laneId: LANE_ID,
    instructions: "read the plan",
  });
  const unapproved = await client.next();
  assert.equal(unapproved.status, "error");
  assert.equal(unapproved.error?.code, "invalid_request");

  // A provider with no adapter in this bridge is `unsupported`: understood,
  // and not something this bridge can do.
  start("r3", {
    providerId: "codex",
    workspaceId: bridge.workspaceId(0),
    laneId: LANE_ID,
    instructions: "read the plan",
  });
  const unhosted = await client.next();
  assert.equal(unhosted.status, "error");
  assert.equal(unhosted.error?.code, "unsupported");
});

test("a started run is polled with a cursor and ends as finished", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({
    id: "r1",
    command: "agent.start",
    payload: {
      providerId: "generic",
      workspaceId: bridge.workspaceId(0),
      laneId: LANE_ID,
      instructions: "read the plan",
    },
  });
  const started = await client.next();
  assert.equal(started.status, "ok");
  const { runId, providerId } = agentStartResultSchema.parse(started.payload);
  assert.equal(providerId, "generic");

  // The provider runs ahead of the reader, so a poll returns whatever has
  // arrived. The loop waits for the condition the assertion checks instead of
  // sleeping for a guessed interval.
  const seen: string[] = [];
  let cursor = 0;
  let finished = false;
  for (let attempt = 0; attempt < 200 && !finished; attempt += 1) {
    client.send({
      id: `p${attempt}`,
      command: "agent.poll",
      payload: { runId, afterSequence: cursor },
    });
    const polled = agentPollResultSchema.parse((await client.next()).payload);
    for (const record of polled.events) {
      assert.ok(record.sequence > cursor, "a poll repeated an event the cursor had passed");
      cursor = record.sequence;
      seen.push(record.event.type);
    }
    finished = polled.finished;
  }

  assert.equal(finished, true);
  assert.deepEqual(seen, ["session_started", "session_finished"]);

  // The cursor is exclusive: everything after it, and nothing again.
  client.send({ id: "again", command: "agent.poll", payload: { runId, afterSequence: cursor } });
  const again = agentPollResultSchema.parse((await client.next()).payload);
  assert.deepEqual(again.events, []);
  assert.equal(again.finished, true);

  client.send({
    id: "never",
    command: "agent.poll",
    payload: { runId: "never-issued", afterSequence: 0 },
  });
  const missing = await client.next();
  assert.equal(missing.status, "error");
  assert.equal(missing.error?.code, "not_found");
});

test("a live run takes a message and a stop, and an unknown run is not found", async (t) => {
  const root = workspaceRoot(t);
  // The run parks at a gate, so it is still running when the message arrives.
  const bridge = await startBridge(t, [root], fakeAdapters(fakeScripts.hang()));
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({
    id: "r1",
    command: "agent.start",
    payload: {
      providerId: "generic",
      workspaceId: bridge.workspaceId(0),
      laneId: LANE_ID,
      instructions: "read the plan",
    },
  });
  const started = await client.next();
  assert.equal(started.status, "ok");
  const { runId } = agentStartResultSchema.parse(started.payload);

  client.send({
    id: "m1",
    command: "agent.send",
    payload: { runId, message: { kind: "text", text: "keep going" } },
  });
  const sent = await client.next();
  assert.equal(sent.status, "ok");
  assert.deepEqual(sent.payload, {});

  client.send({ id: "s1", command: "agent.stop", payload: { runId } });
  const stopped = await client.next();
  assert.equal(stopped.status, "ok");
  const stopResult = agentStopResultSchema.parse(stopped.payload);
  assert.equal(stopResult.runId, runId);
  assert.equal(stopResult.state, "cancelled");

  // A run this bridge never issued is `not_found` for both, and the refusal
  // says the same thing either way.
  client.send({
    id: "m2",
    command: "agent.send",
    payload: { runId: "never-issued", message: { kind: "text", text: "hi" } },
  });
  const unknownSend = await client.next();
  assert.equal(unknownSend.status, "error");
  assert.equal(unknownSend.error?.code, "not_found");

  client.send({ id: "s2", command: "agent.stop", payload: { runId: "never-issued" } });
  const unknownStop = await client.next();
  assert.equal(unknownStop.status, "error");
  assert.equal(unknownStop.error?.code, "not_found");
});
