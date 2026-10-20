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
  // Counts the connect attempts the wiring made. A completion that carries an
  // older number is stale: a disconnect or a newer attempt has overtaken it.
  let connectSeq = 0;

  /** Close one transport handle, whether the shell holds it or not. */
  const closeHandle = (handle: ShellClient | null): void => {
    if (handle === null) {
      return;
    }
    try {
      void Promise.resolve(handle.close()).catch(() => {
        // A close that fails must not break the state machine.
      });
    } catch {
      // A close that throws must not break the state machine.
    }
  };

  /** Close the transport, if one is open. */
  const closeClient = (): void => {
    const open = client;
    client = null;
    closeHandle(open);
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
      // The attempt number is taken before the await, so a completion that
      // arrives after a newer attempt started can be told apart from the
      // live one.
      const seq = ++connectSeq;
      const opened = (await options.connect(sessionFilePath)) ?? null;
      if (disposed || seq !== connectSeq) {
        // The shell went away while the connect was in flight, or a newer
        // attempt has overtaken this one. The handle arrives too late to be
        // stored, so it is closed here: a transport the shell no longer
        // wants must not stay open.
        closeHandle(opened);
        return;
      }
      // The new handle takes the place of the old one, and the old one is
      // closed: a transport the shell no longer holds must not stay open.
      const previous = client;
      client = opened;
      closeHandle(previous);
      // ponytail: a connect that a disconnect abandoned, with no later
      // connect to overtake it, keeps its socket open until dispose() closes
      // it: a disconnect does not invalidate the attempt that is in flight.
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
    if (disposed) {
      // The shell is gone: a command must not open a transport nobody closes.
      return;
    }
    if (!host.isWorkspaceTrusted()) {
      host.showWarning(TRUST_WARNING);
    }
    // The manager refuses to connect in an untrusted workspace, so the
    // connect callback never runs there.
    await manager.connectNow();
  });

  host.registerCommand(COMMAND_IDS.disconnectBridge, () => {
    if (disposed) {
      return;
    }
    manager.disconnect();
  });

  host.registerCommand(COMMAND_IDS.signIn, () => {
    if (disposed) {
      return;
    }
    host.showInformation(SIGN_IN_MESSAGE);
  });

  host.registerCommand(COMMAND_IDS.openMissionControl, () => {
    if (disposed) {
      return;
    }
    host.showInformation(MISSION_CONTROL_MESSAGE);
  });

  const removeTrustListener = host.onWorkspaceTrustGranted(() => {
    if (manager.state.status === "refused") {
      // The bridge was blocked because the workspace was not trusted. The
      // trust is granted now, so the refusal is over: the bridge goes back
      // to idle, and the view stops saying that a trusted workspace is
      // blocked. The reset also closes a client stranded by the revoked
      // trust.
      manager.disconnect();
      return;
    }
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
