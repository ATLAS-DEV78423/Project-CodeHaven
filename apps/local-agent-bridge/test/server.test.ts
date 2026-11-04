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
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  applyResultSchema,
  type BridgeResponse,
  createLogger,
  gitStatusResultSchema,
  handshakeResultSchema,
  processLaunchResultSchema,
  processStopResultSchema,
  snapshotCreateResultSchema,
  worktreeCreateResultSchema,
  worktreeListResultSchema,
} from "@codehaven/contracts";
import { bridgeEndpoint, isNamedPipe } from "../src/endpoint.ts";
import { ProcessRegistry } from "../src/process-registry.ts";
import { createBridgeServer } from "../src/server.ts";
import { readSessionFile } from "../src/session-file.ts";
import { createWorkspaceRegistry } from "../src/workspace.ts";
import {
  assertPrivateDirectory,
  assertPrivateFile,
  isReachable,
  permissionsOf,
  plantDirectoryLink,
  privateRoot,
} from "./platform-privacy.ts";

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const CLIENT_VERSION = "1.0.0";
const MAIN = path.join(import.meta.dirname, "..", "src", "main.ts");
const ANSWER_TIMEOUT_MS = 5000;

/** A launch declares its whole environment; this is the least a child needs. */
const LAUNCH_ENV = { PATH: process.env.PATH ?? "" };

/**
 * Remove a temp base, waiting for the condition the removal needs.
 *
 * Windows keeps a process's current directory locked a moment past the close
 * event, so the base a launched child ran in can answer EPERM right after the
 * registry reports the child gone. POSIX has no such lock and removes at once.
 */
const removeTempDir = async (base: string): Promise<void> => {
  const attempts = process.platform === "win32" ? 50 : 1;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      rmSync(base, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  throw lastError;
};

const tempDir = (t: TestContext): string => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-bridge-"));
  t.after(() => removeTempDir(base));
  return base;
};

/**
 * A base whose directory the platform keeps to this user.
 *
 * A session file carries a live token, and the guarantee that only this user reads it is a mode bit
 * outside Windows and an inherited security descriptor inside them. `privateRoot()` names the root
 * that carries it here, which is not the temp directory on a Windows machine with a second local
 * account.
 */
const privateTempDir = (t: TestContext): string => {
  const base = mkdtempSync(path.join(privateRoot(), "codehaven-bridge-"));
  t.after(() => removeTempDir(base));
  return base;
};

const workspaceRoot = (t: TestContext): string => {
  const root = path.join(tempDir(t), "workspace");
  mkdirSync(root);
  return root;
};

const gitRepository = (t: TestContext): { root: string; base: string } => {
  const root = path.join(tempDir(t), "repository");
  mkdirSync(root);
  execFileSync("git", ["init", "--quiet", "-b", "main"], { cwd: root });
  writeFileSync(path.join(root, "README.md"), "base\n");
  execFileSync("git", ["add", "README.md"], { cwd: root });
  execFileSync(
    "git",
    [
      "-c",
      "user.email=bridge@example.com",
      "-c",
      "user.name=Bridge",
      "commit",
      "--quiet",
      "-m",
      "base",
    ],
    { cwd: root },
  );
  return {
    root,
    base: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  };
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

const startBridge = async (t: TestContext, roots: string[]): Promise<RunningBridge> => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-bridge-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const socketPath = bridgeEndpoint(base);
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

/**
 * Start the real bridge as a child process.
 *
 * `cwd` defaults to the test runner's own, which is what every case here has used; the cases that
 * hand the bridge a *relative* path pass a base, so a regression writes into that base instead of
 * into the repository the runner is standing in.
 */
const startBridgeProcess = (
  t: TestContext,
  args: string[],
  nodeArgs: string[] = [],
  cwd: string = process.cwd(),
): BridgeProcess => {
  const child = spawn(process.execPath, [...nodeArgs, MAIN, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    cwd,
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
  plantDirectoryLink(outside, path.join(root, "escape"));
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

test("Git/worktree commands return bounded metadata and keep the connection usable", async (t) => {
  const { root, base } = gitRepository(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);
  const workspaceId = bridge.workspaceId(0);
  const sessionId = "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const laneId = "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

  client.send({
    id: "create",
    command: "git.worktree.create",
    payload: { workspaceId, sessionId, laneId, label: "lane-one", baseCommit: base },
  });
  const createdResponse = await client.next();
  assert.equal(createdResponse.status, "ok");
  const created = worktreeCreateResultSchema.parse(createdResponse.payload);
  assert.equal(created.metadata.state, "ready");
  assert.equal(
    Object.keys(created).sort().join(","),
    "laneId,metadata,path,resultCode,sessionId,workspaceId",
  );

  writeFileSync(path.join(created.path, "README.md"), "base\nchanged\n");
  client.send({
    id: "diff",
    command: "git.diff",
    payload: { workspaceId, sessionId, laneId, baseCommit: base },
  });
  const diffResponse = await client.next();
  assert.equal(diffResponse.status, "ok");
  assert.deepEqual(diffResponse.payload, {
    workspaceId,
    sessionId,
    laneId,
    baseCommit: base,
    changedPaths: ["README.md"],
    fileCount: 1,
    insertions: 1,
    deletions: 0,
    binaryFiles: 0,
    resultCode: "ok",
  });

  // The worktree is dirty, so list remains available but removal is refused safely.
  client.send({ id: "list", command: "git.worktree.list", payload: { workspaceId } });
  const listedResponse = await client.next();
  assert.equal(listedResponse.status, "ok");
  const listed = worktreeListResultSchema.parse(listedResponse.payload);
  assert.equal(listed.worktrees.length, 1);
  const listedWorktree = listed.worktrees[0];
  assert.ok(listedWorktree);
  assert.equal(listedWorktree.metadata.branch, created.metadata.branch);
  assert.equal("source" in listedWorktree, false);

  client.send({
    id: "remove",
    command: "git.worktree.remove",
    payload: { workspaceId, sessionId, laneId },
  });
  const removedResponse = await client.next();
  assert.equal(removedResponse.status, "error");
  assert.equal(removedResponse.error?.code, "conflict");
  assert.equal(removedResponse.error?.details?.gitCode, "git_dirty");
});

test("Git/worktree requests reject malformed payloads without echoing rejected values", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);

  client.send({
    id: "bad",
    command: "git.diff",
    payload: {
      workspaceId: bridge.workspaceId(0),
      sessionId: "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
      laneId: "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
      baseCommit: "not-a-commit",
      source: "repository source",
    },
  });
  const response = await client.next();
  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "invalid_request");
  assert.doesNotMatch(JSON.stringify(response), /repository source|not-a-commit/);

  await handshake(client);
  client.send({ id: "usable", command: "workspace.list", payload: {} });
  assert.equal((await client.next()).status, "ok");
});

test("Git/worktree commands reject unknown workspaces and map Git failures safely", async (t) => {
  const { root } = gitRepository(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);
  const unknownWorkspace = "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

  client.send({
    id: "unknown",
    command: "git.worktree.list",
    payload: { workspaceId: unknownWorkspace },
  });
  const unknown = await client.next();
  assert.equal(unknown.status, "error");
  assert.equal(unknown.error?.code, "invalid_request");
  assert.equal(unknown.error?.message, "the workspace is not approved");
  assert.doesNotMatch(JSON.stringify(unknown), /6f1c1a52|stderr|source|diff/);

  writeFileSync(path.join(root, "dirty.txt"), "dirty\n");
  client.send({
    id: "dirty",
    command: "git.worktree.create",
    payload: {
      workspaceId: bridge.workspaceId(0),
      sessionId: "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
      laneId: "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
      label: "lane-one",
      baseCommit: execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
      }).trim(),
    },
  });
  const dirty = await client.next();
  assert.equal(dirty.status, "error");
  assert.equal(dirty.error?.code, "conflict");
  assert.equal(dirty.error?.details?.gitCode, "git_dirty");
  assert.doesNotMatch(JSON.stringify(dirty), /dirty\.txt|stderr|source|diff/);

  client.send({ id: "usable", command: "workspace.list", payload: {} });
  assert.equal((await client.next()).status, "ok");
});

test("stopping a child that ignores SIGTERM settles on the kill deadline", async (t) => {
  if (process.platform === "win32") {
    t.skip(
      "Windows terminates a process outright, so a child cannot ignore SIGTERM and the escalation has no trigger to observe",
    );
    return;
  }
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
  const base = privateTempDir(t);
  const sessionDirectory = path.join(base, "session");
  const root = workspaceRoot(t);
  const bridge = startBridgeProcess(t, ["--session-dir", sessionDirectory, "--workspace", root]);

  const sessionFile = await withTimeout(
    bridge.stdout,
    ANSWER_TIMEOUT_MS,
    "the bridge never printed its session file",
  );

  assert.equal(sessionFile, path.join(sessionDirectory, "session.json"));
  assertPrivateDirectory(sessionDirectory);
  assertPrivateFile(sessionFile);

  if (process.platform === "win32") {
    // The privacy of the token has just been asserted here, against the file the real bridge wrote.
    // What follows is the signal class: `kill("SIGTERM")` on Windows terminates the process outright,
    // no handler runs, so the clean shutdown these three assertions read the effects of never happens
    // — the same ruling that skips the two other signal cases in this file.
    t.skip(
      "Windows has no deliverable SIGTERM: the bridge dies with its default disposition, so its shutdown cannot be observed (the private-directory and private-file assertions above this line did run)",
    );
    return;
  }

  bridge.child.kill("SIGTERM");
  assert.equal(await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never exited"), 0);
  assert.equal(existsSync(sessionFile), false);
  // The guarantee under the old `existsSync(socket)` was "the address is free again", stated
  // platform-neutrally. That the POSIX socket *file* is the thing removed is proven once in
  // "a clean close unlinks the socket file" below.
  assert.equal(await isReachable(bridgeEndpoint(sessionDirectory)), false);
});

test("a clean close unlinks the socket file", {
  skip:
    process.platform === "win32"
      ? "a named pipe has no file to unlink; this proves the bridge removes the POSIX socket file it bound"
      : false,
}, async (t) => {
  // The base holds a live token: this bridge writes its session file before the signal removes it.
  const base = privateTempDir(t);
  const sessionDirectory = path.join(base, "session");
  const workspace = path.join(base, "workspace");
  mkdirSync(workspace);
  const bridge = startBridgeProcess(t, [
    "--session-dir",
    sessionDirectory,
    "--workspace",
    workspace,
  ]);
  const sessionFile = await withTimeout(
    bridge.stdout,
    ANSWER_TIMEOUT_MS,
    "the bridge never printed its session file",
  );
  const socketPath = readSessionFile(sessionFile).socketPath;

  bridge.child.kill("SIGTERM");
  assert.equal(await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never exited"), 0);
  assert.equal(existsSync(socketPath), false);
});

test("a signal that arrives right after the bridge announces itself still cleans up", async (t) => {
  if (process.platform === "win32") {
    t.skip(
      "Windows has no deliverable SIGTERM: the process dies with its default disposition, so no handler runs",
    );
    return;
  }
  // The bridge used to register its signal handlers after it printed the
  // session file, so a signal that arrived in that window killed the process
  // with the default disposition and left a session file with a live token
  // and a stale socket behind. The race is narrow, so it is run repeatedly.
  for (let round = 0; round < 10; round += 1) {
    // A signal in this window is the case that used to leave a live token's file behind.
    const base = privateTempDir(t);
    const sessionDirectory = path.join(base, "session");
    const workspace = path.join(base, "workspace");
    mkdirSync(workspace);
    const bridge = startBridgeProcess(t, [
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
    // The address a clean close is supposed to free is the bridge's own endpoint, not a file path.
    assert.equal(await isReachable(bridgeEndpoint(sessionDirectory)), false, `round ${round}`);
  }
});

test("the bridge starts again after a crash and refuses the old token", async (t) => {
  // The crash leaves the session file — and the live token in it — behind on purpose.
  const base = privateTempDir(t);
  const sessionDirectory = path.join(base, "session");
  const workspace = path.join(base, "workspace");
  mkdirSync(workspace);
  const bridgeArguments = ["--session-dir", sessionDirectory, "--workspace", workspace];

  const first = startBridgeProcess(t, bridgeArguments);
  const firstSession = await withTimeout(
    first.stdout,
    ANSWER_TIMEOUT_MS,
    "the bridge never printed its session file",
  );
  const socketPath = readSessionFile(firstSession).socketPath;
  const firstToken = readSessionFile(firstSession).token;

  // A crash leaves the socket behind: the process is killed, so nothing cleans
  // up after it. On POSIX that is the file; a named pipe leaves no file, so the
  // neutral fact both share is that nothing still answers on the address.
  first.child.kill("SIGKILL");
  await withTimeout(first.code, ANSWER_TIMEOUT_MS, "the bridge never died");
  if (!isNamedPipe(socketPath)) {
    assert.equal(existsSync(socketPath), true);
  }
  assert.equal(await isReachable(socketPath), false);

  // The new bridge takes the address over and starts again.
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
    payload: { token: firstToken, protocolVersion: 1, clientVersion: CLIENT_VERSION },
  });
  const response = await client.next();

  assert.equal(response.status, "error");
  assert.equal(response.error?.code, "unauthorized");
});

test("a second bridge refuses to take over a live bridge's socket", async (t) => {
  // The live bridge's session file, and the live token inside it, sit in this base for the whole
  // case; the second bridge refuses before it writes anything.
  const base = privateTempDir(t);
  const sessionDirectory = path.join(base, "session");
  const workspace = path.join(base, "workspace");
  mkdirSync(workspace);
  const bridgeArguments = ["--session-dir", sessionDirectory, "--workspace", workspace];

  const first = startBridgeProcess(t, bridgeArguments);
  const firstSession = await withTimeout(
    first.stdout,
    ANSWER_TIMEOUT_MS,
    "the bridge never printed its session file",
  );
  const socketPath = readSessionFile(firstSession).socketPath;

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
      protocolVersion: 1,
      clientVersion: CLIENT_VERSION,
    },
  });
  const response = await client.next();

  assert.equal(response.status, "ok");
});

test("a bridge that refused to start leaves the live bridge's socket alone", async (t) => {
  // The live bridge holds a session file with a live token in this base.
  const base = privateTempDir(t);
  const sessionDirectory = path.join(base, "session");
  const workspace = path.join(base, "workspace");
  mkdirSync(workspace);
  const bridgeArguments = ["--session-dir", sessionDirectory, "--workspace", workspace];

  const live = startBridgeProcess(t, bridgeArguments);
  const liveSession = await withTimeout(
    live.stdout,
    ANSWER_TIMEOUT_MS,
    "the bridge never printed its session file",
  );
  const socketPath = readSessionFile(liveSession).socketPath;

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

  // The live bridge keeps its address and still answers its clients.
  assert.equal(await isReachable(socketPath), true);
  const client = connectClient(socketPath);
  client.send({
    id: "r1",
    command: "handshake",
    payload: {
      token: readSessionFile(path.join(sessionDirectory, "session.json")).token,
      protocolVersion: 1,
      clientVersion: CLIENT_VERSION,
    },
  });
  const response = await client.next();

  assert.equal(response.status, "ok");
});

test("the bridge refuses a relative session directory before it creates one", async (t) => {
  // The default is the shared rule's output and that rule refuses a composition it cannot make
  // absolute (`packages/contracts/test/bridge.test.ts` carries that half). What is still the bridge's
  // own to refuse is the operator's value: `path.resolve` anchors a relative one at the process's
  // cwd, and `assertSessionDirectory` answers quietly for a path that does not exist yet, so nothing
  // downstream would catch it. The refusal has to come before the directory holding the token exists.
  const base = tempDir(t);
  const workspace = path.join(base, "workspace");
  mkdirSync(workspace);
  const bridge = startBridgeProcess(
    t,
    ["--session-dir", "relative-session-dir", "--workspace", workspace],
    [],
    base,
  );

  assert.equal(await withTimeout(bridge.code, ANSWER_TIMEOUT_MS, "the bridge never exited"), 1);
  const stderr = await bridge.stderr;
  assert.match(stderr, /a session directory must be an absolute path/);
  assert.equal(existsSync(path.join(base, "relative-session-dir")), false);
  // The refusal is the bridge's own message and it names no path (AGENTS.md §5.3).
  assert.equal(stderr.includes(base), false);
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
  const permissionsBefore = permissionsOf(shared);
  // The loose mode this case starts from is a POSIX fact: `chmodSync` sets no bit a reader can see
  // here, so on Windows the claim below rests on the descriptor comparison alone.
  if (process.platform !== "win32") assert.equal(permissionsBefore, "755");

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
  // The bridge never locks down a directory it does not own. What that state is made of is the
  // platform's own: the mode bits outside Windows, the security descriptor inside them.
  assert.equal(
    permissionsOf(shared),
    permissionsBefore,
    "the bridge changed a directory it does not own",
  );
});

test("the bridge refuses a session directory that is a symbolic link", async (t) => {
  const base = tempDir(t);
  const target = path.join(base, "target");
  mkdirSync(target);
  chmodSync(target, 0o755);
  const permissionsBefore = permissionsOf(target);
  if (process.platform !== "win32") assert.equal(permissionsBefore, "755");
  const link = path.join(base, "session");
  // A junction is the link Windows hands out without Developer Mode: `lstat` reports it as the same
  // symbolic link the guard reads, and `realpath` sends it to the same foreign directory.
  plantDirectoryLink(target, link);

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
  // The target of the link is never touched — neither its permission state nor a session file in it.
  assert.equal(
    permissionsOf(target),
    permissionsBefore,
    "the bridge changed the directory behind the link",
  );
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
  plantDirectoryLink(outside, path.join(sessionDirectory, "link"));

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
  // This one starts: its session file carries a live token for the whole case.
  const base = privateTempDir(t);
  const sessionDirectory = path.join(base, "session");
  mkdirSync(sessionDirectory);
  const nested = path.join(sessionDirectory, "nested");
  mkdirSync(nested);
  // The nested address is not the bridge's default (that would be derived from
  // the session directory itself), so the socket is named here on purpose.
  const socketPath = bridgeEndpoint(nested);

  const bridge = startBridgeProcess(t, [
    "--socket",
    socketPath,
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
  assert.equal(await isReachable(socketPath), true);
});

test("agent.endInput closes the child's stdin, and an unknown agent is refused", async (t) => {
  const root = workspaceRoot(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);

  client.send({
    id: "launch",
    command: "agent.launch",
    payload: {
      workspaceId: bridge.workspaceId(0),
      env: LAUNCH_ENV,
      approval: {
        approvedAt: new Date().toISOString(),
        approvedBy: "user",
        executable: process.execPath,
        // The child says so on stdout when its stdin ends, which is the fact a
        // provider like `codex exec` waits for.
        args: [
          "-e",
          'process.stdin.on("end", () => process.stdout.write("eof\\n")); process.stdin.resume();',
        ],
        cwd: root,
      },
    },
  });
  const launched = await client.next();
  assert.equal(launched.status, "ok");
  const agentId = launched.payload?.agentId;
  assert.equal(typeof agentId, "string");
  if (typeof agentId !== "string") return;

  /** Read frames until one matches, so an interleaved stdout line cannot race. */
  const until = async (match: (frame: Record<string, unknown>) => boolean) => {
    for (;;) {
      const frame = (await client.next()) as unknown as Record<string, unknown>;
      if (match(frame)) return frame;
    }
  };

  client.send({ id: "missing", command: "agent.endInput", payload: { agentId: "not-an-agent" } });
  const refusal = await until((frame) => frame.id === "missing");
  assert.equal(refusal.status, "error");
  assert.equal((refusal.error as { code?: string } | undefined)?.code, "not_found");

  // The closed allowlist refuses a payload with anything beyond the agent id.
  client.send({ id: "extra", command: "agent.endInput", payload: { agentId, line: "no" } });
  const extra = await until((frame) => frame.id === "extra");
  assert.equal(extra.status, "error");
  assert.equal((extra.error as { code?: string } | undefined)?.code, "invalid_request");

  client.send({ id: "end", command: "agent.endInput", payload: { agentId } });
  const answer = await until((frame) => frame.id === "end");
  assert.equal(answer.status, "ok");

  const echo = await until((frame) => frame.event === "agent.stdout");
  assert.equal(echo.agentId, agentId);
  assert.equal(echo.line, "eof");

  const exit = await until((frame) => frame.event === "agent.exit");
  assert.equal(exit.agentId, agentId);
  assert.equal(exit.exitCode, 0);
});

test("a snapshot and a clean apply cross the wire and commit nothing", async (t) => {
  const { root, base } = gitRepository(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);
  const workspaceId = bridge.workspaceId(0);
  const sessionId = "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const sourceLane = "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const targetLane = "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const snapshotId = "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const authorId = "8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const deviceId = "9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

  const lanePath = async (laneId: string, label: string): Promise<string> => {
    client.send({
      id: `create-${laneId}`,
      command: "git.worktree.create",
      payload: { workspaceId, sessionId, laneId, label, baseCommit: base },
    });
    const response = await client.next();
    assert.equal(response.status, "ok");
    return worktreeCreateResultSchema.parse(response.payload).path;
  };

  const sourcePath = await lanePath(sourceLane, "lane-source");
  const targetPath = await lanePath(targetLane, "lane-target");
  writeFileSync(path.join(sourcePath, "README.md"), "base\nsource\n");

  client.send({
    id: "snapshot",
    command: "git.snapshot.create",
    payload: {
      workspaceId,
      sessionId,
      laneId: sourceLane,
      snapshotId,
      baseCommit: base,
      authorId,
      deviceId,
      idempotencyKey: "wire-snapshot-1",
    },
  });
  const snapshotResponse = await client.next();
  assert.equal(snapshotResponse.status, "ok");
  const snapshot = snapshotCreateResultSchema.parse(snapshotResponse.payload);
  assert.notEqual(snapshot.metadata.commit, base);
  assert.equal(snapshot.metadata.ref.startsWith("refs/cosession/"), true);
  assert.equal("path" in snapshot, false);

  const commitsBefore = execFileSync("git", ["rev-list", "--count", "HEAD"], {
    cwd: targetPath,
    encoding: "utf8",
  }).trim();

  client.send({
    id: "apply",
    command: "git.apply",
    payload: {
      workspaceId,
      sessionId,
      sourceLaneId: sourceLane,
      targetLaneId: targetLane,
      baseCommit: base,
      snapshotCommit: snapshot.metadata.commit,
    },
  });
  const applyResponse = await client.next();
  assert.equal(applyResponse.status, "ok");
  const applied = applyResultSchema.parse(applyResponse.payload);
  assert.equal(applied.resultCode, "ok");
  assert.deepEqual(applied.conflictedPaths, []);
  assert.equal(readFileSync(path.join(targetPath, "README.md"), "utf8").includes("source"), true);
  // The apply stages the change and leaves the branch exactly where it was.
  assert.equal(
    execFileSync("git", ["rev-list", "--count", "HEAD"], {
      cwd: targetPath,
      encoding: "utf8",
    }).trim(),
    commitsBefore,
  );
});

test("a conflicting apply over the wire is a result with the paths, not an error", async (t) => {
  const { root, base } = gitRepository(t);
  const bridge = await startBridge(t, [root]);
  const client = connectClient(bridge.socketPath);
  await handshake(client);
  const workspaceId = bridge.workspaceId(0);
  const sessionId = "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const sourceLane = "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const targetLane = "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const snapshotId = "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const authorId = "8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
  const deviceId = "9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

  const lanePath = async (laneId: string, label: string): Promise<string> => {
    client.send({
      id: `create-${laneId}`,
      command: "git.worktree.create",
      payload: { workspaceId, sessionId, laneId, label, baseCommit: base },
    });
    const response = await client.next();
    assert.equal(response.status, "ok");
    return worktreeCreateResultSchema.parse(response.payload).path;
  };

  const sourcePath = await lanePath(sourceLane, "lane-source");
  const targetPath = await lanePath(targetLane, "lane-target");
  writeFileSync(path.join(sourcePath, "README.md"), "base\nsource\n");
  client.send({
    id: "snapshot",
    command: "git.snapshot.create",
    payload: {
      workspaceId,
      sessionId,
      laneId: sourceLane,
      snapshotId,
      baseCommit: base,
      authorId,
      deviceId,
      idempotencyKey: "wire-snapshot-2",
    },
  });
  const snapshot = snapshotCreateResultSchema.parse((await client.next()).payload);

  writeFileSync(path.join(targetPath, "README.md"), "base\ntarget\n");
  execFileSync("git", ["add", "README.md"], { cwd: targetPath });
  execFileSync(
    "git",
    [
      "-c",
      "user.email=bridge@example.com",
      "-c",
      "user.name=Bridge",
      "commit",
      "--quiet",
      "-m",
      "target",
    ],
    { cwd: targetPath },
  );

  client.send({
    id: "apply",
    command: "git.apply",
    payload: {
      workspaceId,
      sessionId,
      sourceLaneId: sourceLane,
      targetLaneId: targetLane,
      baseCommit: base,
      snapshotCommit: snapshot.metadata.commit,
    },
  });
  const applyResponse = await client.next();
  assert.equal(applyResponse.status, "ok");
  const applied = applyResultSchema.parse(applyResponse.payload);
  assert.equal(applied.resultCode, "conflicted");
  assert.deepEqual(applied.conflictedPaths, ["README.md"]);
  const conflicted = readFileSync(path.join(targetPath, "README.md"), "utf8");
  assert.equal(conflicted.includes("<<<<<<<"), true);
  assert.equal(conflicted.includes(">>>>>>>"), true);

  // `applyResponse` above is the conflicted first apply. Ask again: the target
  // is still mid-merge and the record is still there.
  client.send({
    id: "apply-again",
    command: "git.apply",
    payload: {
      workspaceId,
      sessionId,
      sourceLaneId: sourceLane,
      targetLaneId: targetLane,
      baseCommit: base,
      snapshotCommit: snapshot.metadata.commit,
    },
  });
  const again = await client.next();
  assert.equal(again.status, "error");
  assert.equal(again.error?.code, "conflict");
  assert.equal(again.error?.details?.gitCode, "git_recovery_required");
});
