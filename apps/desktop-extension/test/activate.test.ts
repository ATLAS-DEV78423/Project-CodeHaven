import assert from "node:assert/strict";
import test from "node:test";
import { activateShell } from "../src/shell/activate.ts";
import { COMMAND_IDS } from "../src/shell/commands.ts";
import type { ShellHost } from "../src/shell/host.ts";
import type { ShellViewItem, StatusBarPresentation } from "../src/shell/model.ts";

/** The session file the shell is configured with. */
const SESSION_FILE_PATH = "/tmp/codehaven/session.json";

/** One recorded call of the fake host. */
type RecordedCall =
  | { name: "registerCommand"; id: string }
  | { name: "setStatusBar"; presentation: StatusBarPresentation }
  | { name: "setViewItems"; items: readonly ShellViewItem[] }
  | { name: "showInformation"; message: string }
  | { name: "showWarning"; message: string };

/**
 * A fake host that records every call.
 *
 * The host knows whether the workspace is trusted and when the trust is
 * granted, so the test can drive both the trust and the commands.
 */
const createFakeHost = (options: { folders?: string[]; trusted?: boolean } = {}) => {
  const calls: RecordedCall[] = [];
  const handlers = new Map<string, () => void | Promise<void>>();
  const trustListeners: Array<() => void> = [];
  let trusted = options.trusted ?? true;

  const host: ShellHost = {
    workspaceFolders: () => options.folders ?? ["/home/ada/project"],
    isWorkspaceTrusted: () => trusted,
    onWorkspaceTrustGranted: (listener) => {
      trustListeners.push(listener);
      return () => {
        const index = trustListeners.indexOf(listener);
        if (index >= 0) {
          trustListeners.splice(index, 1);
        }
      };
    },
    registerCommand: (id, handler) => {
      calls.push({ name: "registerCommand", id });
      handlers.set(id, handler);
    },
    setStatusBar: (presentation) => {
      calls.push({ name: "setStatusBar", presentation });
    },
    setViewItems: (items) => {
      calls.push({ name: "setViewItems", items });
    },
    showInformation: (message) => {
      calls.push({ name: "showInformation", message });
    },
    showWarning: (message) => {
      calls.push({ name: "showWarning", message });
    },
  };

  /** The calls of one kind, in the order they happened. */
  const callsOf = <T extends RecordedCall["name"]>(name: T): Extract<RecordedCall, { name: T }>[] =>
    calls.filter((call): call is Extract<RecordedCall, { name: T }> => call.name === name);

  return {
    host,
    calls,
    callsOf,
    trustListenerCount: () => trustListeners.length,
    grantTrust: () => {
      trusted = true;
      for (const listener of [...trustListeners]) {
        listener();
      }
    },
    run: async (id: string): Promise<void> => {
      const handler = handlers.get(id);
      assert.ok(handler !== undefined, `no command is registered for "${id}"`);
      await handler();
    },
    /** The view items of the last paint. */
    lastViewItems: (): readonly ShellViewItem[] => {
      const last = callsOf("setViewItems").at(-1);
      assert.ok(last !== undefined, "no view items were set");
      return last.items;
    },
  };
};

/** A client the fake connect opens, and the flag that says it was closed. */
const createFakeClient = () => {
  let closed = false;
  return {
    client: {
      close: () => {
        closed = true;
      },
    },
    isClosed: () => closed,
  };
};

/**
 * A promise the test settles by hand.
 *
 * A connect that settles only when the test says so is what makes a late
 * transport reachable: the shell can go away while the connect is in flight.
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

/** A shell with a fake host and a fake connect. */
const setup = (options: { folders?: string[]; trusted?: boolean } = {}) => {
  const fake = createFakeHost(options);
  const transport = createFakeClient();
  const connectCalls: string[] = [];
  const controller = activateShell(fake.host, {
    sessionFilePath: SESSION_FILE_PATH,
    connect: async (sessionFilePath) => {
      connectCalls.push(sessionFilePath);
      return transport.client;
    },
  });
  return { ...fake, transport, connectCalls, controller };
};

/** The view item of the bridge row. */
const bridgeItem = (items: readonly ShellViewItem[]) => {
  const found = items.find((entry) => entry.id === "bridge");
  assert.ok(found !== undefined, "no bridge view item");
  return found;
};

test("activation registers exactly the four command ids", () => {
  const { callsOf, controller } = setup();

  const registered = callsOf("registerCommand");
  assert.deepEqual(
    registered.map((call) => call.id).sort(),
    Object.values(COMMAND_IDS).slice().sort(),
  );

  controller.dispose();
});

test("activation registers no command outside the four ids", () => {
  const { callsOf, controller } = setup();

  const known = new Set<string>(Object.values(COMMAND_IDS));
  for (const call of callsOf("registerCommand")) {
    assert.ok(known.has(call.id), `an unknown command was registered: ${call.id}`);
  }

  controller.dispose();
});

test("activation paints once and starts nothing", () => {
  const { callsOf, connectCalls, controller } = setup();

  assert.equal(callsOf("setStatusBar").length, 1);
  assert.equal(callsOf("setViewItems").length, 1);
  assert.deepEqual(connectCalls, []);

  controller.dispose();
});

test("connecting in an untrusted workspace warns and refuses", async () => {
  const { callsOf, connectCalls, run, lastViewItems, controller } = setup({ trusted: false });

  await run(COMMAND_IDS.connectBridge);

  assert.deepEqual(connectCalls, []);
  assert.equal(callsOf("showWarning").length, 1);
  assert.equal(
    bridgeItem(lastViewItems()).label,
    "Local bridge: Blocked — workspace is not trusted",
  );

  controller.dispose();
});

test("connecting in a trusted workspace connects once and shows the connected state", async () => {
  const { connectCalls, run, lastViewItems, controller } = setup();

  await run(COMMAND_IDS.connectBridge);

  assert.deepEqual(connectCalls, [SESSION_FILE_PATH]);
  assert.equal(bridgeItem(lastViewItems()).label, "Local bridge: Connected");

  controller.dispose();
});

test("disconnecting returns to idle and closes the transport", async () => {
  const { transport, run, lastViewItems, controller } = setup();

  await run(COMMAND_IDS.connectBridge);
  assert.equal(transport.isClosed(), false);

  await run(COMMAND_IDS.disconnectBridge);

  assert.equal(transport.isClosed(), true);
  assert.equal(bridgeItem(lastViewItems()).label, "Local bridge: Not running");

  controller.dispose();
});

test("the sign-in command says it is not available yet", async () => {
  const { callsOf, run, controller } = setup();

  await run(COMMAND_IDS.signIn);

  const messages = callsOf("showInformation");
  assert.equal(messages.length, 1);
  assert.match(messages[0]?.message ?? "", /sign-in is not available/i);
  assert.equal(callsOf("showWarning").length, 0);
  assert.equal(callsOf("setStatusBar").length, 1);
  assert.equal(callsOf("setViewItems").length, 1);

  controller.dispose();
});

test("the mission control command says it is not available yet", async () => {
  const { callsOf, run, controller } = setup();

  await run(COMMAND_IDS.openMissionControl);

  const messages = callsOf("showInformation");
  assert.equal(messages.length, 1);
  assert.match(messages[0]?.message ?? "", /mission control is not available/i);
  assert.equal(callsOf("showWarning").length, 0);
  assert.equal(callsOf("setStatusBar").length, 1);
  assert.equal(callsOf("setViewItems").length, 1);

  controller.dispose();
});

test("granting trust re-derives the state and repaints", () => {
  const { callsOf, grantTrust, lastViewItems, controller } = setup({ trusted: false });

  const before = callsOf("setViewItems").length;
  grantTrust();

  assert.equal(callsOf("setViewItems").length, before + 1);
  const trust = lastViewItems().find((entry) => entry.id === "trust");
  assert.equal(trust?.label, "Workspace trust: Trusted");

  controller.dispose();
});

test("disposing removes the trust subscription", () => {
  const { callsOf, trustListenerCount, grantTrust, controller } = setup({ trusted: false });

  assert.equal(trustListenerCount(), 1);
  controller.dispose();
  assert.equal(trustListenerCount(), 0);

  const before = callsOf("setViewItems").length;
  grantTrust();
  assert.equal(callsOf("setViewItems").length, before);
});

test("granting trust unblocks a refused bridge", async () => {
  const { run, grantTrust, lastViewItems, controller } = setup({ trusted: false });

  await run(COMMAND_IDS.connectBridge);
  assert.equal(
    bridgeItem(lastViewItems()).label,
    "Local bridge: Blocked — workspace is not trusted",
  );

  grantTrust();

  // The view no longer says that a trusted workspace is blocked.
  assert.equal(bridgeItem(lastViewItems()).label, "Local bridge: Not running");
  const trust = lastViewItems().find((entry) => entry.id === "trust");
  assert.equal(trust?.label, "Workspace trust: Trusted");

  controller.dispose();
});

test("a transport that arrives after the dispose is closed", async () => {
  const fake = createFakeHost();
  const transport = createFakeClient();
  const pending = defer();
  const controller = activateShell(fake.host, {
    sessionFilePath: SESSION_FILE_PATH,
    connect: async () => {
      await pending.promise;
      return transport.client;
    },
  });

  const connecting = fake.run(COMMAND_IDS.connectBridge);
  controller.dispose();
  pending.resolve();
  await connecting;

  assert.equal(transport.isClosed(), true);
});

test("an abandoned connect closes its transport and keeps the live one", async () => {
  const fake = createFakeHost();
  const opened: ReturnType<typeof createFakeClient>[] = [];
  const gates: Array<() => void> = [];
  const controller = activateShell(fake.host, {
    sessionFilePath: SESSION_FILE_PATH,
    connect: async () => {
      const transport = createFakeClient();
      opened.push(transport);
      await new Promise<void>((resolve) => gates.push(resolve));
      return transport.client;
    },
  });

  // The first connect is in flight.
  const first = fake.run(COMMAND_IDS.connectBridge);
  // The user gives up on it and connects again.
  await fake.run(COMMAND_IDS.disconnectBridge);
  const second = fake.run(COMMAND_IDS.connectBridge);

  assert.equal(opened.length, 2, "two transports were opened");

  // Both attempts finish, the abandoned one first.
  gates[0]?.();
  gates[1]?.();
  await Promise.all([first, second]);

  // The abandoned attempt's transport is closed: it arrives too late to be
  // the handle the shell holds.
  assert.equal(opened[0]?.isClosed(), true, "the abandoned transport is still open");
  // The live one is still open: it is the handle the shell holds.
  assert.equal(opened[1]?.isClosed(), false, "the live transport was closed early");

  await fake.run(COMMAND_IDS.disconnectBridge);
  assert.equal(opened[1]?.isClosed(), true, "the live transport was not closed");

  controller.dispose();
});

test("a connect that replaces another closes the one it replaces", async () => {
  const fake = createFakeHost();
  const opened: ReturnType<typeof createFakeClient>[] = [];
  const controller = activateShell(fake.host, {
    sessionFilePath: SESSION_FILE_PATH,
    connect: async () => {
      const transport = createFakeClient();
      opened.push(transport);
      return transport.client;
    },
  });

  await fake.run(COMMAND_IDS.connectBridge);
  await fake.run(COMMAND_IDS.connectBridge);

  assert.equal(opened.length, 2, "two transports were opened");
  assert.equal(opened[0]?.isClosed(), true, "the replaced transport is still open");
  assert.equal(opened[1]?.isClosed(), false, "the live transport was closed early");

  controller.dispose();
});

test("a command that runs after the dispose does nothing", async () => {
  const { run, connectCalls, callsOf, controller } = setup();

  const before = callsOf("setViewItems").length;
  controller.dispose();
  await run(COMMAND_IDS.connectBridge);

  assert.deepEqual(connectCalls, []);
  assert.equal(callsOf("setViewItems").length, before);
  assert.equal(callsOf("showWarning").length, 0);
  assert.equal(callsOf("showInformation").length, 0);
});
