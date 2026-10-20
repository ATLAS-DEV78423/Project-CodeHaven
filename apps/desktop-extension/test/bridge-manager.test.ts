import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { BRIDGE_SESSION_FILE_NAME, bridgeSessionDirectoryName } from "@codehaven/contracts";
import { type BridgeState, createBridgeManager } from "../src/shell/bridge-manager.ts";

/**
 * The session file the manager is configured with.
 *
 * The manager never reads the file — the injected connect does — so the path
 * only has to be the one the caller configured.
 */
const SESSION_FILE_PATH = path.join(
  "/tmp",
  bridgeSessionDirectoryName("ada"),
  BRIDGE_SESSION_FILE_NAME,
);

/** The fixed details the manager reports. */
const DETAILS = {
  idle: "The local bridge is not running.",
  connecting: "Connecting to the local bridge.",
  connected: "The local bridge is connected.",
  failed: "The local bridge could not be reached. Run the local bridge, then try again.",
  refused: "This workspace is not trusted, so the local bridge stays disconnected.",
};

/**
 * A manager with a fake connect.
 *
 * The fake records the session file paths it was called with, and the manager
 * records every state it reports.
 */
const setup = (connect: (sessionFilePath: string) => Promise<void>) => {
  const connectCalls: string[] = [];
  const states: BridgeState[] = [];
  let trusted = true;
  const manager = createBridgeManager({
    sessionFilePath: SESSION_FILE_PATH,
    isTrusted: () => trusted,
    connect: async (sessionFilePath) => {
      connectCalls.push(sessionFilePath);
      await connect(sessionFilePath);
    },
    onChange: (state) => {
      states.push(state);
    },
  });
  return {
    manager,
    connectCalls,
    states,
    trust: (value: boolean) => {
      trusted = value;
    },
  };
};

test("the manager starts idle and has reported nothing yet", () => {
  const { manager, states } = setup(async () => {});

  assert.deepEqual(manager.state, { status: "idle", detail: DETAILS.idle });
  assert.deepEqual(states, []);
});

test("connectNow connects once and reports the progress", async () => {
  const { manager, connectCalls, states } = setup(async () => {});

  await manager.connectNow();

  assert.deepEqual(connectCalls, [SESSION_FILE_PATH]);
  assert.deepEqual(
    states.map((state) => state.status),
    ["connecting", "connected"],
  );
  assert.deepEqual(manager.state, { status: "connected", detail: DETAILS.connected });
});

test("a failed connection reports a fixed detail that carries no secret", async () => {
  const token = "s3cr3t-token";
  const { manager, states } = setup(async () => {
    throw new Error(`the session file /home/ada/.codehaven/session.json holds ${token}`);
  });

  await manager.connectNow();

  assert.deepEqual(manager.state, { status: "failed", detail: DETAILS.failed });
  for (const state of states) {
    assert.ok(!state.detail.includes(token), `the detail leaks the token: ${state.detail}`);
    assert.ok(!state.detail.includes("/home/ada"), `the detail leaks a path: ${state.detail}`);
  }
  assert.deepEqual(
    states.map((state) => state.status),
    ["connecting", "failed"],
  );
});

test("an untrusted workspace refuses to connect", async () => {
  const { manager, connectCalls, states, trust } = setup(async () => {});
  trust(false);

  await manager.connectNow();

  assert.deepEqual(connectCalls, []);
  assert.deepEqual(manager.state, { status: "refused", detail: DETAILS.refused });
  assert.match(manager.state.detail, /not trusted/i);
  assert.deepEqual(
    states.map((state) => state.status),
    ["refused"],
  );
});

test("a refusal is not sticky", async () => {
  const { manager, connectCalls, states, trust } = setup(async () => {});
  trust(false);
  await manager.connectNow();

  trust(true);
  await manager.connectNow();

  assert.deepEqual(connectCalls, [SESSION_FILE_PATH]);
  assert.deepEqual(
    states.map((state) => state.status),
    ["refused", "connecting", "connected"],
  );
  assert.equal(manager.state.status, "connected");
});

test("disconnect returns the state to idle", async () => {
  const { manager, states } = setup(async () => {});
  await manager.connectNow();

  manager.disconnect();

  assert.deepEqual(manager.state, { status: "idle", detail: DETAILS.idle });
  assert.deepEqual(
    states.map((state) => state.status),
    ["connecting", "connected", "idle"],
  );
});

test("every change is reported exactly once", async () => {
  const { manager, states } = setup(async () => {});

  await manager.connectNow();
  manager.disconnect();

  assert.equal(states.length, 3);
  assert.deepEqual(
    states.map((state) => state.status),
    ["connecting", "connected", "idle"],
  );
  assert.deepEqual(states.at(-1), manager.state);
});
