import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BRIDGE_PROTOCOL_VERSION,
  type BridgeSessionFile,
  bridgeRequestSchema,
  bridgeResponseSchema,
  bridgeSessionFileSchema,
  ContractValidationError,
  parseContract,
  workspaceListResultSchema,
} from "@codehaven/contracts";
import { connectBridge } from "desktop-extension";
import { privateRoot } from "../../../apps/local-agent-bridge/test/platform-privacy.ts";

/** The bridge entry point, resolved through the workspace link. */
const BRIDGE_ENTRY = fileURLToPath(
  import.meta.resolve("@codehaven/local-agent-bridge/src/main.ts"),
);

/**
 * A valid request fixture.
 *
 * `workspace.list` is the one command every consumer can answer: the
 * contract names it, the bridge answers it, and the client sends it.
 */
const REQUEST_FIXTURE = {
  id: "contract-roundtrip-1",
  command: "workspace.list",
  payload: {},
};

/**
 * A temporary directory that is removed when the test ends.
 *
 * The one base here holds a live session file — `startBridge` writes it into the session directory
 * under this base — so the base is under `privateRoot()`, the root the platform restricts to this
 * user, rather than the shared temp directory whose descriptor a Windows machine can open to other
 * accounts. Outside Windows the two are the same directory.
 */
const tempDir = (t: TestContext): string => {
  const base = mkdtempSync(path.join(privateRoot(), "codehaven-integration-"));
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

interface RunningBridge {
  /** The session file the bridge wrote. */
  sessionFile: string;
  /** The address the bridge listens on, as the session file names it. */
  socketPath: string;
  /** Stop the bridge and wait for it to exit. */
  stop: () => Promise<void>;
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
  // directory it creates), so the test never builds or clears one: a fresh
  // mkdtemp dir holds nothing, and a bridge that crashed leaves an address
  // the next one probes before taking over.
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
  t.after(() => stop());

  const file = await sessionFile;
  return { sessionFile: file, socketPath: readSession(file).socketPath, stop };
};

interface RawConnection {
  /** Send one line to the bridge. */
  send: (line: string) => void;
  /** The next frame the bridge sent, as it came off the wire. */
  next: () => Promise<unknown>;
  /** Close the connection. */
  destroy: () => void;
}

/**
 * Open a raw NDJSON connection to the bridge.
 *
 * The client always speaks a correct frame, so the frames the contract and
 * the bridge must agree on are driven over a raw socket.
 */
const connectRaw = async (socketPath: string): Promise<RawConnection> => {
  const socket: Socket = await new Promise<Socket>((resolve, reject) => {
    const opened = connect(socketPath);
    opened.once("connect", () => resolve(opened));
    opened.once("error", reject);
  });
  socket.setEncoding("utf8");
  // A socket that fails later must never take the test process down.
  socket.on("error", () => undefined);
  const lines: string[] = [];
  const waiting: ((line: string | null) => void)[] = [];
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
      new Promise<unknown>((resolve, reject) => {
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
          resolve(JSON.parse(line) as unknown);
        };
        const line = lines.shift();
        if (line === undefined) {
          waiting.push(take);
        } else {
          take(line);
        }
      }),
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

test("a valid request fixture round-trips through the contracts package", () => {
  const canonical = parseContract(bridgeRequestSchema, REQUEST_FIXTURE);

  // The fixture is already canonical: the contract adds nothing and drops
  // nothing.
  assert.deepEqual(canonical, REQUEST_FIXTURE);

  const serialized = JSON.stringify(canonical);
  const reparsed = parseContract(bridgeRequestSchema, JSON.parse(serialized));

  assert.deepEqual(reparsed, canonical);
});

test("the live bridge and the live client answer the canonical request with the same value", async (t) => {
  const base = tempDir(t);
  const root = workspaceRoot(base);
  const bridge = await startBridge(t, path.join(base, "session"), root);
  const session = readSession(bridge.sessionFile);
  const canonical = parseContract(bridgeRequestSchema, REQUEST_FIXTURE);
  // The value both sides of the wire must end at: the contracts package
  // turns the session file's workspaces into the answer they must give.
  const canonicalWorkspaces = parseContract(workspaceListResultSchema, {
    workspaces: session.workspaces,
  });

  // The bridge reads the very frame the contracts package serialized.
  const raw = await connectRaw(bridge.socketPath);
  t.after(() => raw.destroy());
  raw.send(handshakeFrame(session.token, BRIDGE_PROTOCOL_VERSION));
  const accepted = parseContract(bridgeResponseSchema, await raw.next());
  assert.equal(accepted.status, "ok");

  raw.send(JSON.stringify(canonical));
  const response = parseContract(bridgeResponseSchema, await raw.next());

  // The bridge's own parse of the request produced the same command id, and
  // the answer carries the canonical value.
  assert.equal(response.id, canonical.id);
  assert.equal(response.status, "ok");
  assert.deepEqual(response.payload, canonicalWorkspaces);

  // The client sends the same request and reads the same value.
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());
  assert.deepEqual(await client.listWorkspaces(), canonicalWorkspaces.workspaces);

  await client.close();
  await bridge.stop();
});

test("a request with an unknown field is rejected by the contracts package and refused by the live bridge", async (t) => {
  const base = tempDir(t);
  const root = workspaceRoot(base);
  const bridge = await startBridge(t, path.join(base, "session"), root);
  const session = readSession(bridge.sessionFile);
  const malformed = { ...REQUEST_FIXTURE, extra: "not in the contract" };

  // The contracts package refuses the shape.
  assert.equal(bridgeRequestSchema.safeParse(malformed).success, false);
  assert.throws(() => parseContract(bridgeRequestSchema, malformed), ContractValidationError);

  // The live bridge refuses the same shape the same way, from an
  // authenticated connection: the frame is malformed, not merely unwanted.
  const raw = await connectRaw(bridge.socketPath);
  t.after(() => raw.destroy());
  raw.send(handshakeFrame(session.token, BRIDGE_PROTOCOL_VERSION));
  const accepted = parseContract(bridgeResponseSchema, await raw.next());
  assert.equal(accepted.status, "ok");

  raw.send(JSON.stringify(malformed));
  const refused = parseContract(bridgeResponseSchema, await raw.next());
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "invalid_request");
  // The bridge read the id of the frame it refused.
  assert.equal(refused.id, malformed.id);

  // The connection survives, so the refusal was a verdict and not a hangup.
  raw.send(JSON.stringify(REQUEST_FIXTURE));
  const answered = parseContract(bridgeResponseSchema, await raw.next());
  assert.equal(answered.status, "ok");
  assert.equal(answered.id, REQUEST_FIXTURE.id);

  await bridge.stop();
});
