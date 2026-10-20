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
 * A promise the test settles by hand.
 *
 * A connect that settles only when the test says so is what makes the races
 * reachable: the manager can be observed while the connect is still in flight.
 */
const defer = () => {
  let settle: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    settle = () => {
      resolve();
    };
  });
  return { promise, resolve: settle };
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

test("a failed connect leaves the manager free to try again", async () => {
  let failures = 1;
  const { manager, connectCalls } = setup(async () => {
    if (failures > 0) {
      failures--;
      throw new Error("the bridge is not there");
    }
  });

  await manager.connectNow();
  assert.equal(manager.state.status, "failed");

  await manager.connectNow();
  assert.equal(manager.state.status, "connected");
  assert.deepEqual(connectCalls, [SESSION_FILE_PATH, SESSION_FILE_PATH]);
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

test("a disconnect during a pending connect wins over the completion", async () => {
  const pending = defer();
  const { manager, states } = setup(() => pending.promise);

  const connecting = manager.connectNow();
  manager.disconnect();
  pending.resolve();
  await connecting;

  assert.equal(manager.state.status, "idle");
  assert.deepEqual(
    states.map((state) => state.status),
    ["connecting", "idle"],
  );
});

test("a new connect can start right after a disconnect", async () => {
  const stale = defer();
  const fresh = defer();
  let calls = 0;
  const { manager, connectCalls, states } = setup(() => {
    calls++;
    return calls === 1 ? stale.promise : fresh.promise;
  });

  const abandoned = manager.connectNow();
  manager.disconnect();
  const started = manager.connectNow();

  assert.deepEqual(connectCalls, [SESSION_FILE_PATH, SESSION_FILE_PATH]);

  // The abandoned attempt resolves first, and lands on nothing.
  stale.resolve();
  await abandoned;
  assert.equal(manager.state.status, "connecting");

  fresh.resolve();
  await started;

  assert.equal(manager.state.status, "connected");
  assert.deepEqual(
    states.map((state) => state.status),
    ["connecting", "idle", "connecting", "connected"],
  );
});

test("a second connect during a pending connect opens no second connection", async () => {
  const pending = defer();
  const { manager, connectCalls, states } = setup(() => pending.promise);

  const first = manager.connectNow();
  const second = manager.connectNow();

  assert.deepEqual(connectCalls, [SESSION_FILE_PATH]);
  assert.deepEqual(
    states.map((state) => state.status),
    ["connecting"],
  );

  pending.resolve();
  await Promise.all([first, second]);

  assert.deepEqual(connectCalls, [SESSION_FILE_PATH]);
  assert.deepEqual(
    states.map((state) => state.status),
    ["connecting", "connected"],
  );
});

test("trust revoked during a pending connect refuses the connection", async () => {
  const pending = defer();
  const { manager, states, trust } = setup(() => pending.promise);

  const connecting = manager.connectNow();
  trust(false);
  pending.resolve();
  await connecting;

  assert.deepEqual(manager.state, { status: "refused", detail: DETAILS.refused });
  assert.deepEqual(
    states.map((state) => state.status),
    ["connecting", "refused"],
  );
});

test("a throwing onChange does not break the state machine", async () => {
  const connectCalls: string[] = [];
  const manager = createBridgeManager({
    sessionFilePath: SESSION_FILE_PATH,
    isTrusted: () => true,
    connect: async (sessionFilePath) => {
      connectCalls.push(sessionFilePath);
    },
    onChange: () => {
      throw new Error("the consumer failed");
    },
  });

  await manager.connectNow();

  assert.deepEqual(connectCalls, [SESSION_FILE_PATH]);
  assert.deepEqual(manager.state, { status: "connected", detail: DETAILS.connected });
});

test("the state and the reported state are copies", async () => {
  const { manager, states } = setup(async () => {});
  await manager.connectNow();

  const reported = states.at(-1);
  assert.ok(reported !== undefined, "no state was reported");
  reported.detail = "mutated";
  manager.state.detail = "mutated too";

  assert.deepEqual(manager.state, { status: "connected", detail: DETAILS.connected });
});
