import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createOpenCodeAdapter } from "@codehaven/agent-opencode";
import { BRIDGE_PROTOCOL_VERSION, createLogger } from "@codehaven/contracts";
import { connectBridge } from "../../desktop-extension/src/bridge-client/client.ts";
import type { AgentAdapterFactory } from "../src/agent-runs.ts";
import { createBridgeServer } from "../src/server.ts";
import { writeSessionFile } from "../src/session-file.ts";
import { createWorkspaceRegistry } from "../src/workspace.ts";

/**
 * The composition `main.ts` builds, so this file proves the same seam.
 *
 * The provider is real: the adapter's detection reads this machine's filesystem,
 * and `OPENCODE_BIN` is what this test skips on. What it does not do is send a
 * prompt — that would spend a provider account's credits and needs a model this
 * checkout has no configuration for. See the lane's evidence bundle.
 */
const ADAPTERS: AgentAdapterFactory[] = [
  { providerId: "opencode", create: (tools) => createOpenCodeAdapter({ launch: tools.launch }) },
];

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const tempDir = (t: TestContext): string => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-opencode-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
};

const startBridge = async (t: TestContext) => {
  const root = path.join(tempDir(t), "workspace");
  mkdirSync(root);
  const sessionDirectory = path.join(tempDir(t), "session");
  mkdirSync(sessionDirectory, { recursive: true, mode: 0o700 });
  const socketPath = path.join(sessionDirectory, "bridge.sock");
  const registry = createWorkspaceRegistry([root]);
  const server = createBridgeServer({
    token: TOKEN,
    workspaces: registry,
    logger: createLogger(() => {}),
    agentAdapters: ADAPTERS,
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

test("a bridge hosting OpenCode reports what this machine actually has", async (t) => {
  const override = process.env.OPENCODE_BIN;
  if (override === undefined || override.length === 0) {
    t.skip("skipped: OPENCODE_BIN is not set, so there is no provider binary to detect");
    return;
  }
  if (!existsSync(override)) {
    t.skip(`skipped: OPENCODE_BIN is set but does not exist, so nothing is launchable`);
    return;
  }

  const bridge = await startBridge(t);
  const client = await connectBridge({ sessionFilePath: bridge.sessionFile });
  t.after(() => client.close());

  const detection = await client.agentDetect("opencode");

  assert.equal(detection.available, true);
  // A path is never a version: only a handshake can say which build runs.
  assert.equal(detection.version, undefined);
  // And the bridge still refuses a provider it was not given.
  assert.deepEqual(await client.agentDetect("codex"), { available: false });
});
