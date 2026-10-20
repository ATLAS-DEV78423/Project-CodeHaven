import assert from "node:assert/strict";
import test from "node:test";
import { COMMAND_IDS } from "../src/shell/commands.ts";
import {
  type BridgeStatus,
  deriveShellState,
  type ShellState,
  shellViewItems,
  statusBarPresentation,
} from "../src/shell/model.ts";

/** The command ids the shell contributes; a view item may only name one of them. */
const CONTRIBUTED_COMMAND_IDS: readonly string[] = Object.values(COMMAND_IDS);

const derive = (
  workspaceFolders: readonly string[],
  isTrusted: boolean,
  bridge: BridgeStatus,
  bridgeDetail?: string,
): ShellState =>
  deriveShellState({
    workspaceFolders,
    isTrusted,
    bridge,
    ...(bridgeDetail === undefined ? {} : { bridgeDetail }),
  });

/** The view item with the given id. */
const item = (state: ShellState, id: string) => {
  const found = shellViewItems(state).find((entry) => entry.id === id);
  assert.ok(found !== undefined, `no view item with the id "${id}"`);
  return found;
};

const STATES = {
  empty: derive([], true, "idle"),
  single: derive(["/home/ada/project"], true, "idle"),
  multi: derive(["/home/ada/alpha", "/home/ada/beta"], true, "idle"),
  untrusted: derive(["/home/ada/project"], false, "idle"),
  connected: derive(["/home/ada/project"], true, "connected"),
  failed: derive(["/home/ada/project"], true, "failed", "The local bridge could not be reached."),
  refused: derive(["/home/ada/project"], false, "refused"),
};

test("deriveShellState maps the open folders to a workspace kind and a label", async (t) => {
  const cases = [
    { folders: [], kind: "empty", label: "No folder open. Open a folder to collaborate." },
    { folders: ["/home/ada/project"], kind: "single", label: "project" },
    { folders: ["/home/ada/alpha", "/home/ada/beta"], kind: "multi", label: "alpha +1 more" },
  ];

  for (const expected of cases) {
    await t.test(expected.kind, () => {
      const state = derive(expected.folders, true, "idle");
      assert.equal(state.workspace, expected.kind);
      assert.equal(state.workspaceLabel, expected.label);
    });
  }
});

test("deriveShellState lists the open folders as the workspace detail", async (t) => {
  await t.test("no folder", () => {
    assert.equal(STATES.empty.workspaceDetail, "");
  });

  await t.test("one folder", () => {
    assert.equal(STATES.single.workspaceDetail, "/home/ada/project");
  });

  await t.test("two folders name both", () => {
    assert.equal(STATES.multi.workspaceDetail, "/home/ada/alpha, /home/ada/beta");
  });
});

test("the empty state names the missing folder and the trust state", () => {
  const labels = shellViewItems(STATES.empty).map((entry) => entry.label);

  assert.ok(
    labels.includes("No folder open. Open a folder to collaborate."),
    `no "No folder open" item in ${labels.join(", ")}`,
  );
  assert.ok(
    labels.some((label) => /trust/i.test(label)),
    `no trust item in ${labels.join(", ")}`,
  );
});

test("the empty workspace names the next action", () => {
  assert.match(STATES.empty.workspaceLabel, /open a folder to collaborate/i);
});

test("the idle bridge detail names the next action", () => {
  const state = derive(["/home/ada/project"], true, "idle", "The local bridge is not running.");

  assert.equal(
    state.bridgeDetail,
    "The local bridge is not running. Select the bridge row to connect.",
  );
  assert.equal(item(state, "bridge").description, state.bridgeDetail);
});

test("a state that waits for nothing keeps its detail as it is", () => {
  const state = derive(["/home/ada/project"], true, "connected", "The local bridge is connected.");

  assert.equal(state.bridgeDetail, "The local bridge is connected.");
});

test("the untrusted state warns and names the trust state", () => {
  const trust = item(STATES.untrusted, "trust");

  assert.equal(trust.warning, true);
  assert.match(trust.label, /trust/i);
});

test("the bridge row names the state of the bridge", async (t) => {
  const cases: {
    bridge: BridgeStatus;
    label: string;
    iconId: string;
    warning: boolean;
    commandId: string | undefined;
  }[] = [
    {
      bridge: "connected",
      label: "Local bridge: Connected",
      iconId: "vm-connect",
      warning: false,
      commandId: undefined,
    },
    {
      bridge: "connecting",
      label: "Local bridge: Connecting…",
      iconId: "vm-connect",
      warning: false,
      commandId: undefined,
    },
    {
      bridge: "idle",
      label: "Local bridge: Not running",
      iconId: "vm-outline",
      warning: false,
      commandId: COMMAND_IDS.connectBridge,
    },
    {
      bridge: "failed",
      label: "Local bridge: Unavailable",
      iconId: "error",
      warning: true,
      commandId: COMMAND_IDS.connectBridge,
    },
    {
      bridge: "refused",
      label: "Local bridge: Blocked — workspace is not trusted",
      iconId: "lock",
      warning: true,
      commandId: undefined,
    },
  ];

  for (const expected of cases) {
    await t.test(expected.bridge, () => {
      const bridge = item(derive(["/home/ada/project"], true, expected.bridge), "bridge");

      assert.equal(bridge.label, expected.label);
      assert.equal(bridge.iconId, expected.iconId);
      assert.equal(bridge.warning, expected.warning);
      assert.equal(bridge.commandId, expected.commandId);
    });
  }
});

test("the failed bridge state warns and carries the detail", () => {
  const bridge = item(STATES.failed, "bridge");

  assert.equal(bridge.warning, true);
  assert.equal(bridge.description, "The local bridge could not be reached.");
});

test("the view rows come in a fixed order", () => {
  const ids = shellViewItems(STATES.empty).map((entry) => entry.id);

  assert.deepEqual(ids, ["workspace", "trust", "bridge", "signIn", "missionControl"]);
});

test("every view item names an icon and only a contributed command", async (t) => {
  for (const [name, state] of Object.entries(STATES)) {
    await t.test(name, () => {
      for (const entry of shellViewItems(state)) {
        assert.ok(entry.iconId.length > 0, `the item "${entry.id}" has no icon`);
        if (entry.commandId !== undefined) {
          assert.ok(
            CONTRIBUTED_COMMAND_IDS.includes(entry.commandId),
            `the item "${entry.id}" names the unknown command "${entry.commandId}"`,
          );
        }
      }
    });
  }
});

test("the sign-in and mission-control items carry their commands", () => {
  const signIn = item(STATES.empty, "signIn");
  const missionControl = item(STATES.empty, "missionControl");

  assert.equal(signIn.commandId, COMMAND_IDS.signIn);
  assert.equal(signIn.description, "Not signed in");
  assert.equal(missionControl.commandId, COMMAND_IDS.openMissionControl);
  assert.equal(missionControl.description, "Session overview, lanes, and plan appear here");
});

test("the status bar shows the state of the bridge", async (t) => {
  const cases: {
    bridge: BridgeStatus;
    text: string;
    iconId: string;
    themeColorId: string | null;
  }[] = [
    {
      bridge: "connected",
      text: "$(vm-connect) Codehaven",
      iconId: "vm-connect",
      themeColorId: null,
    },
    {
      bridge: "connecting",
      text: "$(vm-connect) Codehaven …",
      iconId: "vm-connect",
      themeColorId: null,
    },
    { bridge: "idle", text: "$(vm-outline) Codehaven", iconId: "vm-outline", themeColorId: null },
    {
      bridge: "failed",
      text: "$(error) Codehaven",
      iconId: "error",
      themeColorId: "statusBarItem.warningForeground",
    },
    {
      bridge: "refused",
      text: "$(lock) Codehaven",
      iconId: "lock",
      themeColorId: "statusBarItem.warningForeground",
    },
  ];

  for (const expected of cases) {
    await t.test(expected.bridge, () => {
      const status = statusBarPresentation(derive(["/home/ada/project"], true, expected.bridge));

      assert.match(status.text, /Codehaven/);
      assert.equal(status.text, expected.text);
      assert.equal(status.iconId, expected.iconId);
      assert.equal(status.themeColorId, expected.themeColorId);
      assert.ok(status.tooltip.length > 0, "the status bar has no tooltip");
    });
  }
});

test("the status bar warns about an untrusted workspace", () => {
  const status = statusBarPresentation(STATES.untrusted);

  assert.equal(status.themeColorId, "statusBarItem.warningForeground");
  assert.match(status.tooltip, /not trusted|untrusted/i);
});

test("the status bar presentation is a copy, not the shared table entry", () => {
  const first = statusBarPresentation(STATES.connected);
  first.text = "mutated";

  assert.equal(statusBarPresentation(STATES.connected).text, "$(vm-connect) Codehaven");
});
