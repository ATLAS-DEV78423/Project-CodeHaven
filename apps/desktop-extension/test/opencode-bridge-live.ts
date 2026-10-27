import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  type AgentProcessPort,
  createOpenCodeAdapter,
  resolveOpenCodeExecutable,
} from "@codehaven/agent-core";
import {
  type AgentEvent,
  agentEventSchema,
  createLogger,
  type LaneId,
  type SessionId,
  type WorkspaceId,
} from "@codehaven/contracts";
import { createBridgeServer } from "../../local-agent-bridge/src/server.ts";
import { writeSessionFile } from "../../local-agent-bridge/src/session-file.ts";
import { createWorkspaceRegistry } from "../../local-agent-bridge/src/workspace.ts";
import { connectBridge } from "../src/bridge-client/client.ts";
import { launchLaneAgent } from "../src/session/agent-transport.ts";
import type { LaneStartHandoff } from "../src/session/worktree-provisioning.ts";

/**
 * OpenCode, through the connection the extension actually uses.
 *
 * WHAT THIS ADDS OVER `packages/agent-core/test/opencode-live.ts`
 *
 * That test runs the adapter over a port built directly on the bridge's process
 * registry. This one runs it over the real client, the real socket and the real
 * server — the same three hops a product launch takes — and starts it from a
 * lane-start handoff, so the cwd is the provisioned worktree and the
 * environment is the declared allowlisted set.
 *
 * A missing provider is a failure, never a skip: a green suite must not hide
 * that nothing ran.
 */

const LIVE_TIMEOUT_MS = 120_000;
const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const SESSION = "66666666-6666-4666-8666-666666666666" as SessionId;
const LANE = "88888888-8888-4888-8888-888888888888" as LaneId;

const tempDirectory = (t: TestContext, prefix: string): string => {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
};

const withTimeout = async <T>(promise: Promise<T>, message: string): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), LIVE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

/** The real binary, or a failure — a missing prerequisite is never a skip. */
const requireExecutable = (): string => {
  const override = process.env.CODEHAVEN_OPENCODE_EXECUTABLE;
  const executable = resolveOpenCodeExecutable({
    platform: process.platform,
    env: process.env,
    ...(override === undefined ? {} : { executablePath: override }),
  });
  if (executable === undefined) {
    throw new Error(
      "OpenCode live prerequisite unavailable: install OpenCode or set CODEHAVEN_OPENCODE_EXECUTABLE",
    );
  }
  return executable;
};

test("OpenCode runs through the bridge protocol from a lane-start handoff", {
  timeout: LIVE_TIMEOUT_MS + 10_000,
}, async (t) => {
  const executable = requireExecutable();
  const root = tempDirectory(t, "codehaven-lane-root-");
  // The managed worktree is inside the approved workspace, as CP6 creates it.
  const worktree = path.join(root, "worktree");
  mkdirSync(worktree);

  const sessionDirectory = tempDirectory(t, "codehaven-lane-session-");
  mkdirSync(sessionDirectory, { recursive: true, mode: 0o700 });
  const socketPath = path.join(sessionDirectory, "bridge.sock");
  const workspaces = createWorkspaceRegistry([root]);
  const server = createBridgeServer({
    token: TOKEN,
    workspaces,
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
    workspaces: workspaces.workspaces,
  });

  const client = await connectBridge({ sessionFilePath: sessionFile });
  t.after(() => client.close());

  const workspaceId = workspaces.workspaces[0]?.workspaceId as WorkspaceId;
  const handoff: LaneStartHandoff = {
    workspaceId,
    sessionId: SESSION,
    laneId: LANE,
    metadata: {
      label: "lane-8888",
      branch: "codehaven/session/lane",
      baseCommit: "0123456789abcdef0123456789abcdef01234567",
      state: "ready",
    },
    cwd: worktree,
  };

  const launched = await launchLaneAgent({
    adapterFactory: (port: AgentProcessPort) =>
      createOpenCodeAdapter({
        process: port,
        platform: process.platform,
        executablePath: executable,
        fileExists: () => true,
      }),
    bridge: client,
    workspaceId,
    handoff,
    instructions: "Respond with the single word READY. Do not use tools.",
    // A live test is run by a person who has just chosen to start this provider.
    confirm: async () => true,
    hostEnv: process.env,
  });

  assert.equal(launched.ok, true);
  if (!launched.ok) return;

  const events: AgentEvent[] = [];
  await withTimeout(
    (async () => {
      for await (const event of launched.events) {
        events.push(event);
      }
    })(),
    "OpenCode did not finish the run through the bridge",
  );

  for (const event of events) {
    agentEventSchema.parse(event);
  }
  assert.equal(events[0]?.type, "session_started");
  assert.equal(events.at(-1)?.type, "session_finished");
  assert.equal(events.at(-1)?.agentState, "completed");
  assert.equal(
    events.some((event) => event.type === "session_error"),
    false,
  );
});
