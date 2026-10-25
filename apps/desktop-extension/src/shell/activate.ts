import type { ApiClient } from "../session/api-client.ts";
import {
  type ContextPreviewPresentation,
  deriveContextPreview,
  emptyContextPreview,
} from "../session/context-preview.ts";
import {
  deriveMissionControl,
  emptySnapshot,
  type MissionControlSnapshot,
  signedOutSnapshot,
} from "../session/mission-control.ts";
import { type Account, type AccountState, createAccount } from "./account.ts";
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
  /**
   * The clock the shell passes to a model that needs one.
   *
   * Presence expiry and the Mission Control snapshot are both functions of the
   * reader's clock, so the caller supplies it rather than the model reading one.
   * A test that freezes time gets a frozen surface.
   */
  now?: () => Date;
  /**
   * The API this build talks to, when it has one.
   *
   * Absent means this build is not connected to a server — no `codehaven.api.baseUrl`
   * is configured — and the sign-in command keeps saying so. The shell takes a client
   * rather than a URL so a test can drive the whole flow without a socket.
   */
  account?: { readonly client: ApiClient };
}

/** What the shell says when the workspace is not trusted. */
const TRUST_WARNING =
  "This workspace is not trusted, so the local bridge stays disconnected. Trust the workspace to connect.";

/** What the sign-in command says when the build has no server configured. */
const SIGN_IN_MESSAGE =
  "This build is not connected to a server. Set codehaven.api.baseUrl to sign in.";

/** What the sign-out command says when there is nothing to sign out of. */
const SIGN_OUT_MESSAGE = "You are not signed in.";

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

  const now = options.now ?? (() => new Date());

  /**
   * The account, when this build has a server.
   *
   * Built here rather than in `extension.ts` so the whole sign-in flow is reachable
   * from a test with a fake host and a fake client — the same seam the bridge uses.
   */
  const account: Account | undefined =
    options.account === undefined
      ? undefined
      : createAccount({ host, client: options.account.client, now });

  /** The last thing the account said. `undefined` until it says anything. */
  let accountState: AccountState | undefined;
  // Counts account transitions. A restore that finishes after a sign-in must not
  // overwrite it, for the same reason a stale connect must not replace a live one.
  let accountSeq = 0;
  /**
   * The last snapshot a real read of the control plane produced.
   *
   * `undefined` until the control plane has been read, and cleared by every
   * account transition: a surface that kept one editor's session under
   * another's sign-in would be showing a session nobody in this editor is in.
   */
  let loaded: MissionControlSnapshot | undefined;

  /**
   * The snapshot an account state paints.
   *
   * Three states, not two: signed out, signed in with nothing loaded, and signed in
   * with a workspace. The middle one is what a person sees for the seconds between
   * signing in and loading a session, and it must not read as "signed out".
   */
  const snapshotOf = (state: AccountState | undefined): MissionControlSnapshot => {
    const at = now().toISOString();
    if (state === undefined || state.status === "signed-out") {
      return signedOutSnapshot(at);
    }
    return emptySnapshot(at, {
      signedIn: true,
      // A credential is not a role: until the server says which workspace this
      // session is in, `access` is honestly unknown, and the model answers "ask for
      // an invite" rather than "sign in".
      access: state.role ?? "unknown",
      connection: state.reachable ? "live" : "offline",
    });
  };

  /** Paint Mission Control from the last account state. */
  const paintMissionControl = (): void => {
    if (disposed) {
      return;
    }
    // A real read outranks the account state: it is the only thing on this
    // surface that came from the control plane rather than from the sign-in.
    host.setMissionControl(deriveMissionControl(loaded ?? snapshotOf(accountState)));
  };

  /** Take an account state, paint it, and say anything it wants said. */
  const applyAccount = (state: AccountState): void => {
    if (disposed) {
      return;
    }
    accountState = state;
    // A new account state invalidates anything a previous credential loaded.
    loaded = undefined;
    paintMissionControl();
    if (state.notice !== undefined) {
      host.showWarning(state.notice);
    }
  };

  /**
   * Read the control plane, and paint what it says.
   *
   * The open command is the load. Activation stays at the one unasked request
   * `restore()` makes, and a reader that reloaded in the background would turn
   * the surface into a poll — so the read happens when a person asks for the
   * surface, and again every time they ask. That also makes the command the
   * retry: a read that did not answer is followed by one that does.
   *
   * A load that finishes after a newer account transition is dropped, for the
   * same reason a stale connect is: the surface must not paint a session for a
   * credential that has since been replaced.
   */
  const loadMissionControl = async (): Promise<void> => {
    if (account === undefined || disposed) {
      return;
    }
    // The access an empty snapshot would carry, taken before the await so a
    // sign-out that overtakes the read cannot change what it paints.
    const access = accountState?.status === "signed-in" ? accountState.role ?? "unknown" : "unknown";
    const seq = ++accountSeq;
    const result = await account.load();
    if (disposed || seq !== accountSeq) {
      return;
    }
    if (result.status === "signed-out") {
      applyAccount(
        result.notice === undefined
          ? { status: "signed-out" }
          : { status: "signed-out", notice: result.notice },
      );
      return;
    }
    if (result.status === "unreachable") {
      // The credential is fine and the control plane did not answer. What is
      // on screen stays — it is the last state the server confirmed — and the
      // connection says so. The clock moves: presence expiry is a predicate
      // over the reader's now, not over the instant the stale read happened.
      loaded =
        loaded === undefined
          ? emptySnapshot(now().toISOString(), {
              signedIn: true,
              access,
              connection: "unavailable",
            })
          : { ...loaded, at: now().toISOString(), connection: "unavailable" };
      paintMissionControl();
      if (result.notice !== undefined) {
        host.showWarning(result.notice);
      }
      return;
    }
    loaded = result.snapshot;
    paintMissionControl();
  };

  /**
   * The preview surface before anything has been offered.
   *
   * The view is contributed, so it can be opened from the activity bar without
   * the flow having run. Painting this at activation means opening it never
   * shows an unpainted tree that reads as "not loaded" when the truth is
   * "nothing to load yet".
   */
  const paintContextPreview = (): void => {
    if (disposed) {
      return;
    }
    const presentation: ContextPreviewPresentation = deriveContextPreview(emptyContextPreview());
    host.setContextPreview(presentation);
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

  // Restoring a stored credential is one request at activation, and it is the only
  // thing the shell does without being asked. It is not a background poll: it runs
  // once, and a failure paints a state rather than a dialog.
  if (account !== undefined) {
    const seq = ++accountSeq;
    void account.restore().then((next) => {
      if (seq !== accountSeq) {
        return;
      }
      applyAccount(next);
    });
  }
  // The surface is contributed, so it can be opened from the activity bar
  // without running the command. Painting once at activation means opening it
  // never shows an empty tree that means "not loaded" rather than "nothing".
  paintMissionControl();
  paintContextPreview();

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

  host.registerCommand(COMMAND_IDS.signIn, async () => {
    if (disposed) {
      return;
    }
    if (account === undefined) {
      host.showInformation(SIGN_IN_MESSAGE);
      return;
    }
    if (accountState?.status === "signed-in") {
      // Signing in again would replace a working credential with a prompt nobody
      // needs. Signing out is the command that means that.
      host.showInformation("You are already signed in.");
      return;
    }
    const seq = ++accountSeq;
    const next = await account.signIn();
    if (seq !== accountSeq) {
      return;
    }
    applyAccount(next);
  });

  host.registerCommand(COMMAND_IDS.signOut, async () => {
    if (disposed) {
      return;
    }
    if (account === undefined || accountState?.status !== "signed-in") {
      host.showInformation(SIGN_OUT_MESSAGE);
      return;
    }
    const seq = ++accountSeq;
    const next = await account.signOut();
    if (seq !== accountSeq) {
      return;
    }
    applyAccount(next);
  });

  host.registerCommand(COMMAND_IDS.openMissionControl, () => {
    if (disposed) {
      return;
    }
    // Revealed first: a read can take seconds, and the view a person asked for
    // should not wait on the network to appear.
    host.revealMissionControl();
    if (
      account !== undefined &&
      accountState?.status === "signed-in" &&
      accountState.workspaceId !== null
    ) {
      // Opening the surface is the read. The snapshot carries a clock, so a
      // surface opened an hour after the last one must not show that hour-old
      // instant as if it were now — and this is the retry for a read that did
      // not answer. Everyone else repaints what the account state already
      // says: there is nothing to read without a workspace.
      void loadMissionControl();
      return;
    }
    paintMissionControl();
  });

  host.registerCommand(COMMAND_IDS.openContextPreview, () => {
    if (disposed) {
      return;
    }
    // Re-painted rather than only revealed: the surface is derived, and a view
    // opened long after activation must not show a stale state. The read that
    // fills it is the next slice; until then the honest paint is the empty one,
    // which explains itself rather than showing nothing.
    paintContextPreview();
    host.revealContextPreview();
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
