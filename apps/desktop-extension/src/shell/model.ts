import * as path from "node:path";
import { COMMAND_IDS } from "./commands.ts";

/** What the local bridge is doing right now. */
export type BridgeStatus = "idle" | "connecting" | "connected" | "failed" | "refused";

/** How many folders the window is open on. */
export type WorkspaceKind = "empty" | "single" | "multi";

/** Everything the shell shows, derived from the editor's state. */
export interface ShellState {
  workspace: WorkspaceKind;
  workspaceLabel: string;
  workspaceDetail: string;
  isTrusted: boolean;
  bridge: BridgeStatus;
  bridgeDetail: string;
}

/** One row of the collaboration view. */
export interface ShellViewItem {
  id: string;
  label: string;
  description: string;
  tooltip: string;
  iconId: string;
  commandId?: string;
  warning: boolean;
}

/** What the status bar shows. */
export interface StatusBarPresentation {
  text: string;
  tooltip: string;
  iconId: string;
  themeColorId: string | null;
}

/** The warning color the shell uses for a state the user has to act on. */
export const WARNING_COLOR = "statusBarItem.warningForeground";

/**
 * The action the bridge row names, per status.
 *
 * A bridge that is not running waits for the user, and the row says what
 * they can do about it. The other statuses already name their own next
 * action in the detail they carry.
 */
const BRIDGE_ACTION: Partial<Record<BridgeStatus, string>> = {
  idle: "Select the bridge row to connect.",
};

/**
 * The bridge detail with its action.
 *
 * The detail says what the bridge is doing; the action says what the user
 * can do about it. A row that waits for the user says both.
 */
const describeBridge = (detail: string, action?: string): string =>
  action === undefined ? detail : `${detail} ${action}`.trim();

/**
 * Derive the shell state from the editor's state.
 *
 * The folders arrive as paths, so the label names the folder and the detail
 * names where it is.
 */
export const deriveShellState = (input: {
  workspaceFolders: readonly string[];
  isTrusted: boolean;
  bridge: BridgeStatus;
  bridgeDetail?: string;
}): ShellState => {
  const folders = input.workspaceFolders;
  const workspace: WorkspaceKind =
    folders.length === 0 ? "empty" : folders.length === 1 ? "single" : "multi";
  const firstName = folders.length > 0 ? path.basename(folders[0] ?? "") : "";
  const workspaceLabel =
    workspace === "empty"
      ? "No folder open. Open a folder to collaborate."
      : workspace === "single"
        ? firstName
        : `${firstName} +${folders.length - 1} more`;
  return {
    workspace,
    workspaceLabel,
    workspaceDetail: folders.join(", "),
    isTrusted: input.isTrusted,
    bridge: input.bridge,
    bridgeDetail: describeBridge(input.bridgeDetail ?? "", BRIDGE_ACTION[input.bridge]),
  };
};

/**
 * The view item of the bridge, per status.
 *
 * A bridge that is not running or that failed names the next action: the
 * connect command. A bridge that is connecting or connected has nothing to
 * do, and a blocked bridge is unblocked by trusting the workspace, which the
 * user does in the editor.
 */
const BRIDGE_ITEM: Record<
  BridgeStatus,
  { label: string; iconId: string; warning: boolean; commandId?: string }
> = {
  connected: { label: "Local bridge: Connected", iconId: "vm-connect", warning: false },
  connecting: { label: "Local bridge: Connecting…", iconId: "vm-connect", warning: false },
  idle: {
    label: "Local bridge: Not running",
    iconId: "vm-outline",
    warning: false,
    commandId: COMMAND_IDS.connectBridge,
  },
  failed: {
    label: "Local bridge: Unavailable",
    iconId: "error",
    warning: true,
    commandId: COMMAND_IDS.connectBridge,
  },
  refused: {
    label: "Local bridge: Blocked — workspace is not trusted",
    iconId: "lock",
    warning: true,
  },
};

/**
 * The rows of the collaboration view.
 *
 * Every row names the state and, through its description, what to do next.
 */
export const shellViewItems = (state: ShellState): ShellViewItem[] => {
  const trust = state.isTrusted
    ? {
        label: "Workspace trust: Trusted",
        description: "Local actions are allowed.",
        iconId: "unlock",
        warning: false,
      }
    : {
        label: "Workspace trust: Untrusted — local actions are paused",
        description: "Local actions are paused until this workspace is trusted.",
        iconId: "lock",
        warning: true,
      };
  const bridge = BRIDGE_ITEM[state.bridge];
  const items: ShellViewItem[] = [
    {
      id: "workspace",
      label: state.workspaceLabel,
      description: state.workspaceDetail,
      tooltip: state.workspaceDetail.length > 0 ? state.workspaceDetail : state.workspaceLabel,
      iconId: state.workspace === "single" ? "folder-opened" : "folder",
      warning: false,
    },
    {
      id: "trust",
      label: trust.label,
      description: trust.description,
      tooltip: trust.description,
      iconId: trust.iconId,
      warning: trust.warning,
    },
    {
      id: "bridge",
      label: bridge.label,
      description: state.bridgeDetail,
      tooltip: state.bridgeDetail.length > 0 ? state.bridgeDetail : bridge.label,
      iconId: bridge.iconId,
      warning: bridge.warning,
      ...(bridge.commandId === undefined ? {} : { commandId: bridge.commandId }),
    },
    {
      id: "signIn",
      label: "Sign in",
      description: "Not signed in",
      tooltip: "Not signed in",
      iconId: "sign-in",
      commandId: COMMAND_IDS.signIn,
      warning: false,
    },
    {
      id: "missionControl",
      label: "Open Mission Control",
      description: "Session overview, lanes, and plan appear here",
      tooltip: "Session overview, lanes, and plan appear here",
      iconId: "dashboard",
      commandId: COMMAND_IDS.openMissionControl,
      warning: false,
    },
  ];
  return items;
};

/** The status bar, per bridge status. */
const STATUS_BAR: Record<
  BridgeStatus,
  { text: string; tooltip: string; iconId: string; themeColorId: string | null }
> = {
  connected: {
    text: "$(vm-connect) Codehaven",
    tooltip: "Codehaven: local bridge connected",
    iconId: "vm-connect",
    themeColorId: null,
  },
  connecting: {
    text: "$(vm-connect) Codehaven …",
    tooltip: "Codehaven: connecting to the local bridge",
    iconId: "vm-connect",
    themeColorId: null,
  },
  idle: {
    text: "$(vm-outline) Codehaven",
    tooltip: "Codehaven: local bridge not running",
    iconId: "vm-outline",
    themeColorId: null,
  },
  failed: {
    text: "$(error) Codehaven",
    tooltip: "Codehaven: the local bridge is unavailable",
    iconId: "error",
    themeColorId: WARNING_COLOR,
  },
  refused: {
    text: "$(lock) Codehaven",
    tooltip: "Codehaven: the local bridge is blocked until this workspace is trusted",
    iconId: "lock",
    themeColorId: WARNING_COLOR,
  },
};

/**
 * The status bar presentation.
 *
 * An untrusted workspace warns even when the bridge is fine, because the
 * local actions are what the trust gates.
 */
export const statusBarPresentation = (state: ShellState): StatusBarPresentation => {
  const base = STATUS_BAR[state.bridge];
  if (state.isTrusted) {
    // A copy: a caller that mutates the presentation it got must not corrupt
    // the table for every later call.
    return { ...base };
  }
  return {
    ...base,
    tooltip:
      state.bridge === "refused"
        ? "Codehaven: the local bridge is blocked because this workspace is not trusted"
        : "Codehaven: this workspace is not trusted, so local actions are paused",
    themeColorId: WARNING_COLOR,
  };
};
