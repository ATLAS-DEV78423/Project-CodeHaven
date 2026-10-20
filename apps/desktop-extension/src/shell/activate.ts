import { type BridgeState, createBridgeManager } from "./bridge-manager.ts";
import { COMMAND_IDS } from "./commands.ts";
import type { ShellHost } from "./host.ts";
import { deriveShellState, shellViewItems, statusBarPresentation } from "./model.ts";

/**
 * The transport the connect callback opens.
 *
 * The shell owns the handle and closes it; the manager only learns whether
 * the bridge is connected.
 */
export interface ShellClient {
  close(): void | Promise<void>;
}

/** What the shell needs to reach the local bridge. */
export interface ActivateShellOptions {
  sessionFilePath: string;
  /**
   * Opens the connection and hands the client to the shell.
   *
   * The client may be undefined: a caller that has no transport to close
   * says so. Whatever the callback hands over, the shell closes when the
   * bridge is no longer connected.
   */
  connect: (sessionFilePath: string) => Promise<ShellClient | undefined>;
}

/** What the shell says when the workspace is not trusted. */
const TRUST_WARNING =
  "This workspace is not trusted, so the local bridge stays disconnected. Trust the workspace to connect.";

/** What the sign-in placeholder says. */
const SIGN_IN_MESSAGE =
  "Sign-in is not available in this build yet. It arrives with the identity checkpoint.";

/** What the Mission Control placeholder says. */
const MISSION_CONTROL_MESSAGE =
  "Mission Control is not available in this build yet. It arrives with the session checkpoint.";

/**
 * Activate the shell.
 *
 * The shell paints the status bar and the collaboration view, and it
 * registers the commands. It starts nothing: the bridge connects only when
 * the user asks for it, and never in a workspace that is not trusted.
 *
 * The wiring owns the transport. The connect callback hands the client
 * over, and the shell closes it whenever the bridge state leaves
 * "connected" — a disconnect, a failure, or a trust refusal must not leave
 * a socket open.
 */
export const activateShell = (
  host: ShellHost,
  options: ActivateShellOptions,
): { dispose(): void } => {
  // The client the connect callback opened. The manager never sees it.
  let client: ShellClient | null = null;
  let disposed = false;

  /** Close the transport, if one is open. */
  const closeClient = (): void => {
    if (client === null) {
      return;
    }
    const open = client;
    client = null;
    try {
      void Promise.resolve(open.close()).catch(() => {
        // A close that fails must not break the state machine.
      });
    } catch {
      // A close that throws must not break the state machine.
    }
  };

  /** Derive the state and paint it. */
  const repaint = (bridge: BridgeState): void => {
    if (disposed) {
      return;
    }
    const state = deriveShellState({
      workspaceFolders: host.workspaceFolders(),
      isTrusted: host.isWorkspaceTrusted(),
      bridge: bridge.status,
      bridgeDetail: bridge.detail,
    });
    host.setStatusBar(statusBarPresentation(state));
    host.setViewItems(shellViewItems(state));
  };

  const manager = createBridgeManager({
    sessionFilePath: options.sessionFilePath,
    isTrusted: () => host.isWorkspaceTrusted(),
    connect: async (sessionFilePath) => {
      // ponytail: a connect abandoned by a disconnect may still open its
      // socket; the client is closed by the next attempt or by dispose().
      client = (await options.connect(sessionFilePath)) ?? null;
    },
    onChange: (state) => {
      if (state.status !== "connected") {
        closeClient();
      }
      repaint(state);
    },
  });

  // The first paint. The shell shows the workspace and the idle bridge
  // without starting anything.
  repaint(manager.state);

  host.registerCommand(COMMAND_IDS.connectBridge, async () => {
    if (!host.isWorkspaceTrusted()) {
      host.showWarning(TRUST_WARNING);
    }
    // The manager refuses to connect in an untrusted workspace, so the
    // connect callback never runs there.
    await manager.connectNow();
  });

  host.registerCommand(COMMAND_IDS.disconnectBridge, () => {
    manager.disconnect();
  });

  host.registerCommand(COMMAND_IDS.signIn, () => {
    host.showInformation(SIGN_IN_MESSAGE);
  });

  host.registerCommand(COMMAND_IDS.openMissionControl, () => {
    host.showInformation(MISSION_CONTROL_MESSAGE);
  });

  const removeTrustListener = host.onWorkspaceTrustGranted(() => {
    repaint(manager.state);
  });

  return {
    dispose: () => {
      disposed = true;
      removeTrustListener();
      closeClient();
    },
  };
};
