import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BRIDGE_PROTOCOL_VERSION,
  type BridgeSessionFile,
  bridgeSessionFileSchema,
  parseContract,
} from "@codehaven/contracts";
import { connectBridge } from "desktop-extension";
import { BridgeError } from "desktop-extension/errors";
import { isNamedPipe } from "../../../apps/local-agent-bridge/src/endpoint.ts";
import {
  assertPrivateDirectory,
  assertPrivateFile,
  privateRoot,
} from "../../../apps/local-agent-bridge/test/platform-privacy.ts";

/** The bridge entry point, resolved through the workspace link. */
const BRIDGE_ENTRY = fileURLToPath(
  import.meta.resolve("@codehaven/local-agent-bridge/src/main.ts"),
);

/** A launch declares its whole environment; this is the least a child needs. */
const LAUNCH_ENV = { PATH: process.env.PATH ?? "" };

/** A frame the bridge answered with. */
interface BridgeFrame {
  id: string;
  status: string;
  error?: { code: string; message: string };
  payload?: Record<string, unknown>;
}

/** A temporary directory that is removed when the test ends. */
const tempDir = (t: TestContext): string => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-integration-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
};

/** A directory the bridge may approve as a workspace. */
const workspaceRoot = (base: string): string => {
  const root = path.join(base, "workspace");
  mkdirSync(root);
  return root;
};

/** Read the session file and check it against the contract. */
const readSession = (file: string): BridgeSessionFile =>
  parseContract(bridgeSessionFileSchema, JSON.parse(readFileSync(file, "utf8")));

/** Assert that the failure is a bridge failure with the given code. */
const isBridgeError =
  (code: string) =>
  (error: unknown): boolean => {
    assert.ok(error instanceof BridgeError, `expected a BridgeError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  };

interface RunningBridge {
  /** The session file the bridge wrote. */
  sessionFile: string;
  /** The address the bridge listens on, as the session file names it. */
  socketPath: string;
  /** Everything the bridge has written to stdout so far. */
  stdout: () => string;
  /** Everything the bridge has written to stderr so far. */
  stderr: () => string;
  /** Stop the bridge and wait for it to exit. */
  stop: () => Promise<void>;
  /** Kill the bridge without letting it clean up, as a crash would. */
  crash: () => Promise<void>;
}

/**
 * Start the real bridge as a child process and wait for its session file.
 *
 * The bridge prints the absolute path of the session file on stdout as its
 * only output, so the path the bridge itself reports is the one the test uses.
 */
const startBridge = async (
  t: TestContext,
  sessionDir: string,
  workspace: string,
): Promise<RunningBridge> => {
  // The bridge names its own address (`bridgeEndpoint` of the session
  // directory it creates), so the test never builds one. Nothing is removed
  // here: an address a previous run left behind is what a crashed bridge
  // leaves, and the bridge probes it and takes it over.
  const child = spawn(
    process.execPath,
    [BRIDGE_ENTRY, "--session-dir", sessionDir, "--workspace", workspace],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "";
  let stderr = "";
  let reported: ((file: string) => void) | undefined;
  let failed: ((error: Error) => void) | undefined;
  const sessionFile = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("the bridge did not report a session file")),
      15_000,
    );
    reported = (file) => {
      clearTimeout(timer);
      resolve(file);
    };
    failed = (error) => {
      clearTimeout(timer);
      reject(error);
    };
  });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
    const index = stdout.indexOf("\n");
    if (index >= 0 && reported !== undefined) {
      const resolve = reported;
      reported = undefined;
      resolve(stdout.slice(0, index));
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  child.once("error", (error) => failed?.(error));
  child.once("close", () =>
    failed?.(new Error(`the bridge exited before it reported a session file: ${stderr}`)),
  );

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
    child.kill("SIGTERM");
    // A bridge that does not answer the signal is killed, so the test never hangs.
    const killer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    await exited;
    clearTimeout(killer);
  };
  const crash = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
    // A killed bridge never cleans up: its socket file stays behind.
    child.kill("SIGKILL");
    await exited;
  };
  t.after(() => stop());

  const file = await sessionFile;
  return {
    sessionFile: file,
    socketPath: readSession(file).socketPath,
    stdout: () => stdout,
    stderr: () => stderr,
    stop,
    crash,
  };
};

interface RawConnection {
  /** Send one line to the bridge. */
  send: (line: string) => void;
  /** The next frame the bridge sent. */
  next: () => Promise<BridgeFrame>;
  /** Resolves when the bridge closed the connection. */
  closed: () => Promise<void>;
  /** Close the connection. */
  destroy: () => void;
}

/**
 * Open a raw NDJSON connection to the bridge.
 *
 * The client always speaks a correct frame, so the cases that need a wrong
 * token, a wrong version, or a broken frame are driven over a raw socket.
 */
const connectRaw = async (socketPath: string): Promise<RawConnection> => {
  const socket: Socket = await new Promise<Socket>((resolve, reject) => {
    const opened = connect(socketPath);
    opened.once("connect", () => resolve(opened));
    opened.once("error", reject);
  });
  socket.setEncoding("utf8");
  const lines: string[] = [];
  const waiting: ((line: string | null) => void)[] = [];
  const closed = new Promise<void>((resolve) => {
    socket.once("close", () => {
      for (const waiter of waiting.splice(0)) {
        waiter(null);
      }
      resolve();
    });
  });
  let buffer = "";
  socket.on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf("\n");
    while (index >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      const waiter = waiting.shift();
      if (waiter === undefined) {
        lines.push(line);
      } else {
        waiter(line);
      }
      index = buffer.indexOf("\n");
    }
  });
  return {
    send: (line) => {
      socket.write(`${line}\n`);
    },
    next: () =>
      new Promise<BridgeFrame>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("the bridge did not answer in time")),
          10_000,
        );
        const take = (line: string | null): void => {
          clearTimeout(timer);
          if (line === null) {
            reject(new Error("the bridge closed the connection"));
            return;
          }
          resolve(JSON.parse(line) as BridgeFrame);
        };
        const line = lines.shift();
        if (line === undefined) {
          waiting.push(take);
        } else {
          take(line);
        }
      }),
    closed: () => closed,
    destroy: () => socket.destroy(),
  };
};

/** A handshake frame with the given token and protocol version. */
const handshakeFrame = (token: string, protocolVersion: number): string =>
  JSON.stringify({
    id: "handshake",
    command: "handshake",
    payload: { token, protocolVersion, clientVersion: "integration-test" },
  });

/** The address is reachable: a fresh connection succeeds. */
const isReachable = async (endpoint: string, timeoutMs = 2_000): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect(endpoint);
    const finish = (value: boolean): void => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });

/** Wait until the child wrote the file. */
const waitForFile = async (file: string): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (!existsSync(file)) {
    if (Date.now() > deadline) {
      throw new Error("the child never wrote the file");
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
};

test("the bridge writes a session file private to this user", async (t) => {
  // The session file holds the bridge token, so a local process that can read it can launch
  // processes. POSIX carries that with mode bits; Windows carries it with the security descriptor
  // of the directory the file sits in, and its temp directory does not restrict to this user —
  // which is why this fixture is under the private root and not under `tempDir`.
  const base = mkdtempSync(path.join(privateRoot(), "codehaven-integration-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sessionDir = path.join(base, "session");
  const bridge = await startBridge(t, sessionDir, workspaceRoot(base));

  assertPrivateDirectory(sessionDir);
  assertPrivateFile(bridge.sessionFile);
  const session = readSession(bridge.sessionFile);
  assert.equal(session.socketPath, bridge.socketPath);
  assert.equal(session.protocolVersion, BRIDGE_PROTOCOL_VERSION);
  await bridge.stop();
});

test("a valid handshake returns the approved workspace", async (t) => {
  const base = tempDir(t);
  const root = workspaceRoot(base);
  const bridge = await startBridge(t, path.join(base, "session"), root);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const workspaces = await client.listWorkspaces();

  assert.equal(workspaces.length, 1);
  assert.equal(workspaces[0]?.root, root);
  await client.close();
  await bridge.stop();
});

test("a handshake with the wrong token is refused and the connection is closed", async (t) => {
  const base = tempDir(t);
  const bridge = await startBridge(t, path.join(base, "session"), workspaceRoot(base));
  const session = readSession(bridge.sessionFile);

  // The client offers the bridge a token the bridge never issued.
  const wrongToken = "f".repeat(64);
  const patched = path.join(base, "wrong-token.json");
  writeFileSync(patched, JSON.stringify({ ...session, token: wrongToken }), { mode: 0o600 });
  await assert.rejects(connectBridge({ sessionFilePath: patched }), isBridgeError("unauthorized"));

  // The bridge answers the refusal and closes the connection.
  const raw = await connectRaw(bridge.socketPath);
  t.after(() => raw.destroy());
  raw.send(handshakeFrame(wrongToken, BRIDGE_PROTOCOL_VERSION));

  const frame = await raw.next();
  assert.equal(frame.status, "error");
  assert.equal(frame.error?.code, "unauthorized");
  await raw.closed();
  await bridge.stop();
});

test("a handshake with another protocol version is refused", async (t) => {
  const base = tempDir(t);
  const bridge = await startBridge(t, path.join(base, "session"), workspaceRoot(base));
  const token = readSession(bridge.sessionFile).token;
  const raw = await connectRaw(bridge.socketPath);
  t.after(() => raw.destroy());

  raw.send(handshakeFrame(token, BRIDGE_PROTOCOL_VERSION + 1));

  const frame = await raw.next();
  assert.equal(frame.status, "error");
  assert.equal(frame.error?.code, "unsupported");
  await bridge.stop();
});

test("a command without a handshake is refused", async (t) => {
  const base = tempDir(t);
  const bridge = await startBridge(t, path.join(base, "session"), workspaceRoot(base));
  const raw = await connectRaw(bridge.socketPath);
  t.after(() => raw.destroy());

  raw.send(JSON.stringify({ id: "list", command: "workspace.list", payload: {} }));

  const frame = await raw.next();
  assert.equal(frame.status, "error");
  assert.equal(frame.error?.code, "unauthorized");
  await bridge.stop();
});

test("a malformed frame is refused and the connection survives", async (t) => {
  const base = tempDir(t);
  const bridge = await startBridge(t, path.join(base, "session"), workspaceRoot(base));
  const token = readSession(bridge.sessionFile).token;
  const raw = await connectRaw(bridge.socketPath);
  t.after(() => raw.destroy());

  raw.send(handshakeFrame(token, BRIDGE_PROTOCOL_VERSION));
  assert.equal((await raw.next()).status, "ok");

  raw.send("this is not a frame");
  const refused = await raw.next();
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "invalid_request");

  raw.send(JSON.stringify({ id: "list", command: "workspace.list", payload: {} }));
  assert.equal((await raw.next()).status, "ok");
  await bridge.stop();
});

test("a launch inside the approved workspace succeeds and a launch outside it is refused", async (t) => {
  const base = tempDir(t);
  const root = workspaceRoot(base);
  const bridge = await startBridge(t, path.join(base, "session"), root);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());
  const workspaceId = (await client.listWorkspaces())[0]?.workspaceId ?? "";

  const launched = await client.launchProcess({
    workspaceId,
    executable: process.execPath,
    args: ["-e", "setTimeout(() => {}, 60000)"],
    cwd: root,
    env: LAUNCH_ENV,
  });
  assert.ok(launched.pid > 0);

  // The directory outside the workspace exists, so the refusal can only come
  // from the containment rule and not from a missing directory.
  const outside = path.join(base, "outside");
  mkdirSync(outside);
  await assert.rejects(
    client.launchProcess({
      workspaceId,
      executable: process.execPath,
      args: ["-e", "setTimeout(() => {}, 60000)"],
      cwd: outside,
      env: LAUNCH_ENV,
    }),
    isBridgeError("invalid_request"),
  );
  // The launched child is stopped over the wire, not by the bridge's shutdown:
  // on POSIX the bridge reaps its children on SIGTERM, and on Windows a killed
  // bridge cannot, where the child's open working directory then holds the temp
  // dir against the teardown's removal. Stopping it here is the one order that
  // is deterministic on every platform.
  await client.stopProcess(launched.processId);
  await client.close();
  await bridge.stop();
});

test("the token never reaches the bridge's output", async (t) => {
  const base = tempDir(t);
  const bridge = await startBridge(t, path.join(base, "session"), workspaceRoot(base));
  const token = readSession(bridge.sessionFile).token;
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  await client.listWorkspaces();
  await client.close();
  await bridge.stop();

  assert.match(bridge.stderr(), /bridge\.handshake\.accepted/);
  assert.equal(bridge.stdout().includes(token), false);
  assert.equal(bridge.stderr().includes(token), false);
});

test("a shell metacharacter argument reaches the child as one literal argument", async (t) => {
  const base = tempDir(t);
  const root = workspaceRoot(base);
  const bridge = await startBridge(t, path.join(base, "session"), root);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());
  const workspaceId = (await client.listWorkspaces())[0]?.workspaceId ?? "";
  const file = path.join(root, "written.txt");

  await client.launchProcess({
    workspaceId,
    executable: process.execPath,
    args: [
      "-e",
      "require('fs').writeFileSync(process.argv[1], process.argv[2])",
      file,
      "a; rm -rf /",
    ],
    cwd: root,
    env: LAUNCH_ENV,
  });

  await waitForFile(file);
  assert.equal(readFileSync(file, "utf8"), "a; rm -rf /");
  await client.close();
  await bridge.stop();
});

test("restarting the bridge issues a new token and refuses the old one", async (t) => {
  const base = tempDir(t);
  const sessionDir = path.join(base, "session");
  const root = workspaceRoot(base);
  const first = await startBridge(t, sessionDir, root);
  const firstToken = readSession(first.sessionFile).token;
  await first.stop();

  const second = await startBridge(t, sessionDir, root);
  const secondToken = readSession(second.sessionFile).token;
  assert.notEqual(secondToken, firstToken);

  // The bridge refuses the token the previous run issued.
  const patched = path.join(base, "old-token.json");
  writeFileSync(
    patched,
    JSON.stringify({ ...readSession(second.sessionFile), token: firstToken }),
    { mode: 0o600 },
  );
  await assert.rejects(connectBridge({ sessionFilePath: patched }), isBridgeError("unauthorized"));
  await second.stop();
});

test("the bridge starts again after a crash and refuses the old token", async (t) => {
  const base = tempDir(t);
  const sessionDir = path.join(base, "session");
  const root = workspaceRoot(base);
  const first = await startBridge(t, sessionDir, root);
  const firstToken = readSession(first.sessionFile).token;

  // A crash leaves the address behind: the bridge is killed, so nothing cleans
  // up after it. On POSIX that is the socket file; a named pipe leaves no
  // file, so the fact both platforms share is that nothing still answers on
  // the address — the next bridge can take it over.
  await first.crash();
  if (!isNamedPipe(first.socketPath)) {
    assert.equal(existsSync(first.socketPath), true);
  }
  assert.equal(await isReachable(first.socketPath), false);

  // The new bridge takes the address over and starts again.
  const second = await startBridge(t, sessionDir, root);
  assert.notEqual(readSession(second.sessionFile).token, firstToken);

  // The bridge refuses the token of the crashed run.
  const patched = path.join(base, "crashed-token.json");
  writeFileSync(
    patched,
    JSON.stringify({ ...readSession(second.sessionFile), token: firstToken }),
    { mode: 0o600 },
  );
  await assert.rejects(connectBridge({ sessionFilePath: patched }), isBridgeError("unauthorized"));

  // The new bridge serves a handshake.
  const client = await connectBridge({ sessionFilePath: second.sessionFile });
  t.after(() => client.close());
  const workspaces = await client.listWorkspaces();
  assert.equal(workspaces.length, 1);
  await client.close();
  await second.stop();
});

test("a secret-shaped argument never reaches the bridge's output", async (t) => {
  const base = tempDir(t);
  const root = workspaceRoot(base);
  const bridge = await startBridge(t, path.join(base, "session"), root);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());
  const workspaceId = (await client.listWorkspaces())[0]?.workspaceId ?? "";
  const secret = "sk-abcdefghijklmnopqrstuvwxyz012345";

  const launched = await client.launchProcess({
    workspaceId,
    executable: process.execPath,
    args: ["-e", "setTimeout(() => {}, 60000)", secret],
    cwd: root,
    env: LAUNCH_ENV,
  });

  assert.equal(bridge.stdout().includes(secret), false);
  assert.equal(bridge.stderr().includes(secret), false);
  // Stop the child over the wire so it cannot outlive the test and hold the
  // temp directory against the teardown, as above.
  await client.stopProcess(launched.processId);
  await client.close();
  await bridge.stop();
});
