import { randomUUID } from "node:crypto";
import path from "node:path";
import type { AgentStartMemoryPackage, ContextPreview } from "@codehaven/context-core";
import {
  type ApplyResult,
  deviceIdSchema,
  type IndexHit,
  type ProviderId,
  snapshotIdSchema,
  userIdSchema,
} from "@codehaven/contracts";
import {
  collectLocalWorkspaceState,
  type WorkspaceStateFailureReason,
  type WorkspaceStateOutcome,
} from "@codehaven/memory-core";
import type { BridgeClient } from "../bridge-client/client.ts";
import { runAgentStart } from "../session/agent-start.ts";
import type { AgentTransportBridge } from "../session/agent-transport.ts";
import type { ApiClient } from "../session/api-client.ts";
import { resolveBridgeWorkspace } from "../session/bridge-workspace.ts";
import {
  type ContextPreviewPresentation,
  deriveContextPreview,
  emptyContextPreview,
} from "../session/context-preview.ts";
import { type IncomingChangeRow, type IncomingLane, signedOutIncomingChanges } from "../session/incoming-changes.ts";
import { type IncomingBridge, readIncomingChanges } from "../session/incoming-changes-read.ts";
import { runLane } from "../session/lane-run.ts";
import type { LaneStartFailurePhase } from "../session/lane-start.ts";
import { type LaneStreamHandle, startLaneStream } from "../session/lane-stream.ts";
import { openLocalIndex } from "../session/local-index.ts";
import {
  deriveMissionControl,
  emptySnapshot,
  type MissionControlSnapshot,
  signedOutSnapshot,
} from "../session/mission-control.ts";
import { applyLaneChange } from "../session/mission-control-wire.ts";
import {
  type AdapterFactory,
  adapterFactoryFor,
  createProviderRegistry,
  DEFAULT_PROVIDER_ID,
} from "../session/providers.ts";
import type { WorktreeProvisionBridge } from "../session/worktree-provisioning.ts";
import { type Account, type AccountState, createAccount } from "./account.ts";
import { type BridgeState, createBridgeManager } from "./bridge-manager.ts";
import { COMMAND_IDS, INCOMING_CHANGE_COMMANDS } from "./commands.ts";
import { createExclusions, splitExclusions } from "./exclusions.ts";
import type { ShellHost } from "./host.ts";
import { deriveShellState, shellViewItems, statusBarPresentation } from "./model.ts";

/**
 * The transport the connect callback opens.
 *
 * The shell owns the handle and closes it; the manager only learns whether
 * the bridge is connected. The handle is also the bridge itself: a lane start
 * creates and verifies a worktree through it, and the run it starts launches the
 * agent's process through the same handle, so the shell cannot offer that
 * command on a transport that cannot do the work.
 *
 * The git reads are part of the same handle for the same reason: an incoming
 * snapshot's row is answered by this repository, and a shell that reached for a
 * second connection would be asking a different machine what it thinks. The
 * selection is the read's own `IncomingBridge`, named once there: two spellings
 * of it here and in the read would drift the moment the read needs another
 * method.
 *
 * `listWorkspaces` is the bridge's own method, picked rather than re-spelled:
 * one rule about which roots this bridge was started against, one signature.
 * It is the only place a lane start can learn the id every other bridge call
 * must be addressed by — the bridge accepts no workspace id it did not create,
 * and the control plane's tenant id is not one it knows. Both values stay on
 * this side of the seam: neither the root nor the id is ever sent to the API.
 */
export interface ShellClient
  extends WorktreeProvisionBridge,
    AgentTransportBridge,
    IncomingBridge,
  Pick<BridgeClient, "gitIdentity" | "listWorkspaces" | "createSnapshot" | "pushSnapshot" | "applySnapshot"> {
  close(): void | Promise<void>;
}

/** What an opened index hands the wiring: a handle to ask, and to close. */
type OpenedLocalIndex = {
  readonly index: {
    readonly hitsFor: (prompt: string) => {
      readonly hits: readonly IndexHit[];
      readonly dropped: number;
    };
    readonly close: () => void;
  };
};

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
  /**
   * How this machine's checkout is observed for the context preview.
   *
   * The default is the canonical producer (`collectLocalWorkspaceState`, which
   * runs git and hashes every tracked file — ADR-0007). A test injects a state
   * instead, so the orchestration is tested without a repository; the producer
   * itself is tested against real ones in `packages/memory-core`.
   */
  observeWorkspace?: (root: string) => Promise<WorkspaceStateOutcome>;
  /**
   * How the local index cache is opened for the context preview.
   *
   * The default opens a real SQLite index and brings it up to date. A test
   * injects one, so a preview run costs no scan; `session/local-index.ts` and
   * `index-core` are tested against real checkouts. The type is what this
   * wiring consumes — a handle to ask and to close — not everything an opening
   * reports.
   */
  openIndex?: (options: {
    readonly root: string;
    readonly indexPath: string;
  }) => Promise<OpenedLocalIndex>;
  /**
   * How a lane start reaches a provider, when it launches.
   *
   * The default is the adapter the provider registry holds for `providerId`:
   * it resolves the executable from this machine's `PATH` at start time,
   * reading the same environment the launch declares. A test injects one, so an
   * approved launch is asserted without an installed provider.
   */
  adapterFactory?: AdapterFactory;
  /**
   * The provider a lane is started for.
   *
   * The lane declares what this provider's adapter can do, so a person who
   * selected Codex is not offered the controls of an OpenCode run. Absent means
   * the default; an id this build cannot run falls back to it as well.
   */
  providerId?: ProviderId;
  /** Git remote name used by snapshot push/fetch. */
  transportRemote?: string;
}

/** What the shell says when the workspace is not trusted. */
const TRUST_WARNING =
  "This workspace is not trusted, so the local bridge stays disconnected. Trust the workspace to connect.";

/** What the sign-in command says when the build has no server configured. */
const SIGN_IN_MESSAGE =
  "This build is not connected to a server. Set codehaven.api.baseUrl to sign in.";

/** What the sign-out command says when there is nothing to sign out of. */
const SIGN_OUT_MESSAGE = "You are not signed in.";

/** What the preview command says when there is no credential to run it with. */
const PREVIEW_SIGN_IN_MESSAGE = "Sign in to preview the context an agent would be offered.";

/** What the preview command says when the account belongs to no workspace. */
const PREVIEW_NO_WORKSPACE_MESSAGE =
  "This account is in no workspace yet. Ask for an invite, then open the preview again.";

/** What the preview command says when the control plane names no open session. */
const PREVIEW_NO_SESSION_MESSAGE = "There is no open session to offer context to.";

/** What the preview command says when the session has no lane to offer it to. */
const PREVIEW_NO_LANE_MESSAGE =
  "This session has no lane yet, so there is no agent to offer context to.";

/** What the preview command says when no folder is open. */
const PREVIEW_NO_FOLDER_MESSAGE = "Open a workspace folder first.";

/** What the preview command says when the prompt was left empty. */
const PREVIEW_EMPTY_PROMPT_MESSAGE = "Type what you are about to ask the agent.";

/** What the preview command says when the index cache cannot be opened. */
const PREVIEW_INDEX_MESSAGE = "The local index could not be opened on this machine.";

/** What the lane-start command says when nobody is signed in. */
const LANE_START_SIGN_IN_MESSAGE = "Sign in to start a lane.";

/** What the lane-start command says when the local bridge is not connected. */
const LANE_START_BRIDGE_MESSAGE = "Connect the local bridge to start a lane on this machine.";

/** What the lane-start command says when the control plane names no open session. */
const LANE_START_NO_SESSION_MESSAGE = "There is no open session to start a lane in.";

/**
 * What the lane-start command says when no folder is open.
 *
 * The bridge's approved roots are matched against the open folder, so without
 * one there is nothing to match and the bridge is not asked at all. The preview
 * refuses the same missing folder in its own words; this sentence is the lane's,
 * because the action follows a lane the person already asked to start.
 */
const LANE_START_NO_FOLDER_MESSAGE =
  "Open a workspace folder in the editor before starting a lane.";

/**
 * What the lane-start command says when the open folder is no longer the previewed one.
 *
 * The preview indexed one folder and the lane runs in that same folder, so a
 * folder that took its place at the front of the list — one added in front of
 * it, or the list reordered since the preview — means the person reviewed one
 * repository's context and is about to get a worktree in another. The
 * instructions are then the wrong ones for the directory they are told in, so
 * this refuses before the bridge is asked or anything is joined.
 *
 * The sentence names the change and the action without naming either folder: the
 * person can read the folder list themselves, and a path in a message is a path
 * in a log (AGENTS.md §5.3).
 */
const LANE_START_FOLDER_CHANGED_MESSAGE =
  "The first open folder is no longer the one this preview was built from, so no lane was started. Preview this lane again in the folder you want the agent to work in, then start it.";

/**
 * What the lane-start command says when the bridge has no workspace for this folder.
 *
 * A worktree can only be created inside a root the bridge itself was started
 * against, and the id of that root is the bridge's own — the tenant's workspace
 * id is not it, and no value read from the control plane can be made into one.
 * So this is a configuration fact about this machine, and the sentence says
 * which fact and what to do: no root, and no id from either side, is shown.
 *
 * "this folder" is the folder the preview was built from, the first one the
 * editor has open: an approval for a later folder does not cover this run, so
 * the refusal stands even when some other open folder would resolve.
 */
const LANE_START_NO_BRIDGE_WORKSPACE_MESSAGE =
  "The local bridge has no approved workspace for this folder, so no lane was started. Start the bridge against this folder, then try again.";

/** What the lane-start command says once the agent it launched is running. */
const LANE_START_READY_MESSAGE = "The agent is running in the lane's worktree.";

/**
 * What the lane-start command says when there is no preview for the lane.
 *
 * A launch is only honest if the agent is told what a person already read, so a
 * run with no matching preview is refused rather than launched with instructions
 * nobody saw. The sentence names the action that fixes it.
 */
const PREVIEW_REQUIRED_MESSAGE =
  "Preview this lane's context first — the agent is told exactly what you reviewed.";

/**
 * What the lane-start command says when the run's events could not be recorded.
 *
 * A run whose events the durable route refused is still running; what is lost is
 * the history of it. One sentence, fixed: the failure the client reported is a
 * kind, and neither it nor anything the provider said is shown.
 */
const EVENTS_UNREPORTED_MESSAGE =
  "The agent's events could not be reported, so this lane's history is incomplete.";

/**
 * What the lane-start command says when a phase failed.
 *
 * One sentence per phase, and the phase is the point: "could not be verified"
 * and "could not be attached" leave different worktrees on disk, and a person
 * told the wrong one looks for a directory that is not there.
 */
const LANE_START_FAILED: Readonly<Record<LaneStartFailurePhase, string>> = {
  join: "The lane could not be joined, so nothing was created on this machine.",
  create: "The lane was joined, but its worktree could not be created.",
  verification: "The lane's worktree could not be verified. It is kept for recovery.",
  attachment: "The worktree was created, but its metadata could not be attached.",
};

/**
 * What the preview command says when the checkout cannot be observed.
 *
 * One sentence per reason, and the reason is a code: "unobservable" and "clean"
 * are different facts, and a person who is told the wrong one looks for a
 * problem that is not there.
 */
const PREVIEW_UNOBSERVABLE_MESSAGE: Readonly<Record<WorkspaceStateFailureReason, string>> = {
  git_unavailable: "Git could not be run on this machine, so the checkout could not be observed.",
  not_a_repository:
    "This folder is not a Git repository, so memory anchors cannot be checked against it.",
  no_commits:
    "This repository has no commits yet, so there is nothing to check memory anchors against.",
};

/**
 * What the incoming-changes command says when there is no credential to read with.
 */
const INCOMING_SIGN_IN_MESSAGE = "Sign in to see what other lanes published.";

/** What the incoming-changes command says when the account belongs to no workspace. */
const INCOMING_NO_WORKSPACE_MESSAGE =
  "This account is in no workspace yet. Ask for an invite, then open incoming changes again.";

/** What the incoming-changes command says when the control plane names no open session. */
const INCOMING_NO_SESSION_MESSAGE = "There is no open session to read incoming changes in.";

/** What the incoming-changes command says when the session has no lane to receive them. */
const INCOMING_NO_LANE_MESSAGE =
  "This session has no lane yet, so there is no lane to receive changes.";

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
   * The environment a launch reads, and the adapter a lane start composes.
   *
   * One value with two readers: the adapter resolves the provider's executable
   * from it, and the launch filters it to the closed allowlist before a child
   * sees any of it, so nothing is inherited wholesale. No executable path is
   * hard-coded: a machine without the provider says so at start time.
   *
   * The factory is the one the registry holds for the selected provider. An id
   * this build cannot run — a value the settings store accepted and no adapter
   * answers to — falls back to the default rather than failing where the
   * surface has no sentence for it.
   */
  const hostEnv = globalThis.process.env;
  const providerRegistry = createProviderRegistry({
    platform: globalThis.process.platform,
    env: hostEnv,
  });
  const adapterFactory: AdapterFactory =
    options.adapterFactory ??
    adapterFactoryFor(providerRegistry, options.providerId ?? DEFAULT_PROVIDER_ID);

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
   * Counts incoming-changes reads.
   *
   * A read belongs to the credential that started it. One lane's snapshots cost
   * one request each and one `git.diff` per actionable row, so a slow read can
   * land after the person signed out or switched workspace; bumping this in
   * `applyAccount` drops the paint it still owes, for the same reason a stale
   * connect must not replace a live one.
   */
  let incomingSeq = 0;

  /**
   * Whether the incoming-changes surface currently shows what a read painted.
   *
   * The command is the load, so before the first successful read the view shows
   * the host's own placeholder — which already says nothing was read, and is
   * why nothing is painted over it at activation. Once a read has painted, what
   * is on screen belongs to the credential that earned it, and dropping only
   * the reads still in flight would leave those rows standing after a sign-out:
   * a surface reading someone else's session until the next read replaces it.
   * The flag is what tells `applyAccount` that there is something to erase.
   */
  let incomingPainted = false;

  /**
   * The lane stream, and whether the surface still has to read for itself.
   *
   * `streamDegraded` starts true because the stream is not up yet: until the
   * server says it carries lane events, the run's own two reads are the only
   * thing that moves a row. `streamUnsupported` is a deployment fact, not a
   * failure — a `501` from the ticket route means this server has no realtime
   * secret — and it is remembered so the surface keeps its reads and does not
   * ask again for this credential.
   */
  let laneStream: LaneStreamHandle | undefined;
  let streamDegraded = true;
  let streamUnsupported = false;

  /**
   * Close the stream, if one is open.
   *
   * Declared before `applyAccount` and before `openLaneStream` because a `const`
   * arrow is not hoisted: a stream that outlived the credential it was opened
   * with would be a socket reading another account's events.
   */
  const stopLaneStream = (): void => {
    laneStream?.close();
    laneStream = undefined;
  };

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
    // An account transition is a new credential, and a workspace change is one
    // of these transitions: the stream that was reading for the old credential
    // is not this account's stream. `streamUnsupported` is reset because a new
    // credential deserves a new attempt.
    stopLaneStream();
    streamUnsupported = false;
    streamDegraded = true;
    accountState = state;
    // A new account state invalidates anything a previous credential loaded.
    loaded = undefined;
    // And any incoming-changes read still in flight: its rows are the old
    // account's session, and a signed-out editor must not paint a list.
    incomingSeq += 1;
    paintMissionControl();
    // Mission Control repaints to the signed-out snapshot above; a signed-out
    // editor whose incoming list was already painted needs the same treatment,
    // or the panel keeps showing the previous credential's lane labels,
    // snapshot ids, timestamps and changed paths until the next successful
    // read. The sentences are the model's — `signedOutIncomingChanges` owns
    // them — and this only decides when to paint it: the surface says nothing
    // was read, because under this state nothing can be. A surface that was
    // never painted has nothing to erase, and painting at sign-in time would
    // make the activation claim about the server that the command-as-load
    // exists to avoid.
    if (state.status !== "signed-in" && incomingPainted) {
      incomingPainted = false;
      host.setIncomingChanges(signedOutIncomingChanges(INCOMING_CHANGE_COMMANDS));
    }
    if (state.notice !== undefined) {
      host.showWarning(state.notice);
    }
  };

  /**
   * Open the stream that carries lane events, once per credential.
   *
   * WHY THE TOKEN IS ASKED FOR, NOT HELD
   *
   * The account's refresh discipline owns the access token; a stream that kept
   * one would be holding a credential past the refresh that replaces it. So
   * every mint — the first and every reconnect — asks the account for a fresh
   * session, and a session that has moved workspace is refused: its ticket would
   * name a workspace this surface is not showing.
   *
   * WHY IT STARTS AFTER A LOAD
   *
   * A frame needs a snapshot to land on, and a load is what makes the surface
   * real. The guard makes a second call a no-op, so the load that follows a
   * reconnect does not open a second socket.
   */
  const openLaneStream = (): void => {
    const state = accountState;
    if (
      laneStream !== undefined ||
      streamUnsupported ||
      account === undefined ||
      options.account === undefined ||
      state?.status !== "signed-in" ||
      state.workspaceId === null
    ) {
      return;
    }
    const workspaceId = state.workspaceId;
    // Taken out of `options` so the mint closure reads one value: a property of
    // a parameter is not narrowed inside a callback, and a stream that minted
    // with a client the shell no longer has would be the wrong credential.
    const api = options.account.client;
    const started = startLaneStream({
      client: api,
      mint: async () => {
        const session = await account.currentSession();
        if (session === undefined || session.workspaceId !== workspaceId) {
          return {
            ok: false,
            failure: { kind: "unauthorized", message: "the server refused the credential" },
          };
        }
        return api.mintRealtimeTicket(session.accessToken);
      },
      workspaceId,
      // The row moves because the snapshot changed. A lane this surface does not
      // show is ignored by `applyLaneChange`, which returns the same object.
      onFrame: (change) => {
        if (loaded === undefined) {
          return;
        }
        loaded = applyLaneChange(loaded, change);
        paintMissionControl();
      },
      // `lanes: false` is this deployment having no lane log: the two reads
      // stay, and nothing is said about it — realtime is an enhancement, not
      // the connection's truth.
      onReady: (lanes) => {
        streamDegraded = !lanes;
      },
      onReconnect: () => loadMissionControl(),
      onRevoked: () => {
        loaded = loaded === undefined ? loaded : { ...loaded, access: "revoked" };
        paintMissionControl();
        stopLaneStream();
      },
    });
    laneStream = started;
    void started.done.then((status) => {
      // A stream the account already stopped is not this credential's answer:
      // its status must not decide what the next credential does.
      if (laneStream !== started) {
        return;
      }
      laneStream = undefined;
      if (status === "unsupported") {
        streamUnsupported = true;
        streamDegraded = true;
      }
    });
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
    const access =
      accountState?.status === "signed-in" ? (accountState.role ?? "unknown") : "unknown";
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
    // The surface is real now, so a frame has somewhere to land.
    openLaneStream();
  };

  /**
   * Paint the preview surface from a preview.
   *
   * The view is contributed, so it can be opened from the activity bar without
   * the flow having run. Painting the empty preview at activation means opening
   * it never shows an unpainted tree that reads as "not loaded" when the truth
   * is "nothing to load yet" — and a run that failed paints the same empty
   * preview rather than leaving the last successful one standing, because a
   * manifest that no longer reflects the last attempt is a lie with good
   * manners.
   */
  const paintContextPreview = (preview: ContextPreview): void => {
    if (disposed) {
      return;
    }
    const presentation: ContextPreviewPresentation = deriveContextPreview(preview);
    host.setContextPreview(presentation);
  };

  /**
   * The context preview: the machine-facing collaborators, and the run.
   *
   * WHY THE COLLABORATORS ARE INJECTED
   *
   * Observing a checkout runs git and hashes every tracked file; opening the
   * index scans one. Both are real work against the real machine, both are
   * tested against real repositories in their own suites, and neither is what
   * this wiring is about — so the wiring takes them as options with the real
   * ones as the default, and a test drives the orchestration without a
   * repository, a scan or a server round trip it did not script.
   *
   * WHY THE LAST RUN IS REMEMBERED
   *
   * Taking a row out re-runs the flow rather than repainting a cached surface:
   * the manifest is rebuilt with the exclusion applied, so what is on screen is
   * what the agent would now be told. The inputs are the ones the person gave,
   * remembered, not re-asked.
   */
  const observeWorkspace = options.observeWorkspace ?? collectLocalWorkspaceState;
  const openIndex =
    options.openIndex ?? ((open: { root: string; indexPath: string }) => openLocalIndex(open));
  const exclusions = createExclusions(host.exclusions);

  /** Everything one preview run needs, so a toggle can run it again verbatim. */
  type PreviewRun = {
    readonly client: ApiClient;
    readonly accessToken: string;
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly laneId: string;
    readonly sessionGoal?: string;
    readonly root: string;
    readonly userPrompt: string;
  };

  /** The inputs of the last run that painted, until a newer one replaces them. */
  let lastRun: PreviewRun | undefined;
  /**
   * The package the last successful preview produced, and the lane it was for.
   *
   * A launch is told what a person reviewed, so the package has to outlive the
   * paint that showed it: re-fetching it at launch would make "the agent is told
   * what you saw" a claim that two server reads happened to agree. It is cleared
   * when a preview fails, because a package that no longer matches the surface is
   * not something a launch may use.
   */
  let lastPreview:
    | { readonly run: PreviewRun; readonly package: AgentStartMemoryPackage }
    | undefined;
  // Counts preview runs. A run that finishes after a newer one started is
  // dropped, for the same reason a stale connect is: the surface must not paint
  // the result of an attempt the person has already moved past.
  let previewSeq = 0;

  const runPreview = async (run: PreviewRun): Promise<void> => {
    if (disposed) {
      return;
    }
    const seq = ++previewSeq;

    const observed = await observeWorkspace(run.root);
    if (disposed || seq !== previewSeq) {
      return;
    }
    if (!observed.ok) {
      lastPreview = undefined;
      host.showWarning(PREVIEW_UNOBSERVABLE_MESSAGE[observed.reason]);
      paintContextPreview(emptyContextPreview());
      return;
    }

    let opened: OpenedLocalIndex;
    try {
      opened = await openIndex({ root: run.root, indexPath: host.storagePath("index.sqlite") });
    } catch {
      // A cache that cannot be opened is a machine fact, not a data failure:
      // the index is a function of the checkout and losing it costs a rescan.
      if (disposed || seq !== previewSeq) {
        return;
      }
      lastPreview = undefined;
      host.showWarning(PREVIEW_INDEX_MESSAGE);
      paintContextPreview(emptyContextPreview());
      return;
    }

    try {
      const excluded = splitExclusions(await exclusions.read());
      const result = await runAgentStart({
        client: run.client,
        accessToken: run.accessToken,
        workspaceId: run.workspaceId,
        sessionId: run.sessionId,
        laneId: run.laneId,
        userPrompt: run.userPrompt,
        ...(run.sessionGoal === undefined ? {} : { sessionGoal: run.sessionGoal }),
        workspace: observed.state,
        index: opened.index,
        removedMemoryIds: excluded.memoryIds,
        removedHitIds: excluded.hitIds,
      });
      if (disposed || seq !== previewSeq) {
        return;
      }
      if (!result.ok) {
        // The flow's failure is a kind and the client's fixed sentence; the
        // surface shows the sentence and the empty preview, never a half-read
        // package.
        lastPreview = undefined;
        host.showWarning(result.message);
        paintContextPreview(emptyContextPreview());
        return;
      }
      lastRun = run;
      lastPreview = { run, package: result.package };
      paintContextPreview(result.preview);
    } finally {
      opened.index.close();
    }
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
  paintContextPreview(emptyContextPreview());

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

  host.registerCommand(COMMAND_IDS.openContextPreview, async () => {
    if (disposed) {
      return;
    }
    // Revealed first: the flow asks for a prompt and reads the server, and the
    // view a person asked for should not wait on either to appear.
    host.revealContextPreview();

    // Captured rather than read from `options` at the point of use: the check
    // below is what proves there is a client, and TypeScript should see it.
    const accountOption = options.account;
    if (accountOption === undefined) {
      host.showInformation(SIGN_IN_MESSAGE);
      return;
    }
    if (account === undefined) {
      // Unreachable while `accountOption` exists — the account is built from
      // it — and stated so the two cannot drift apart.
      host.showInformation(SIGN_IN_MESSAGE);
      return;
    }
    if (accountState?.status !== "signed-in") {
      host.showInformation(PREVIEW_SIGN_IN_MESSAGE);
      return;
    }
    const session = await account.currentSession();
    if (disposed) {
      return;
    }
    if (session === undefined) {
      // The credential died between the last paint and this command. The
      // account's own discipline says a dead credential is a sign-out, and the
      // surface agrees rather than offering a preview that cannot run.
      applyAccount({ status: "signed-out", notice: "Your session has expired. Sign in again." });
      return;
    }
    if (session.workspaceId === null) {
      host.showInformation(PREVIEW_NO_WORKSPACE_MESSAGE);
      return;
    }

    // The preview is only as honest as the session it names, and a session can
    // close: the read is the command's own load — the same rule Mission Control
    // follows, which also makes this command the retry for a read that did not
    // answer.
    await loadMissionControl();
    if (disposed) {
      return;
    }
    const snapshot = loaded;
    const sessionId = snapshot?.session?.sessionId;
    if (sessionId === undefined) {
      host.showInformation(PREVIEW_NO_SESSION_MESSAGE);
      return;
    }
    // This build starts no lanes of its own — that is the agent adapter's seat
    // (CP5). Until it has one, the package is offered against the session's
    // first lane, which is a seat and not a choice: what the agent is told
    // comes from the session, the prompt and this checkout's freshness, not
    // from which lane asked.
    const laneId = snapshot?.lanes[0]?.laneId;
    if (laneId === undefined) {
      host.showInformation(PREVIEW_NO_LANE_MESSAGE);
      return;
    }

    const root = host.workspaceFolders()[0];
    if (root === undefined) {
      host.showInformation(PREVIEW_NO_FOLDER_MESSAGE);
      return;
    }

    const prompt = await host.input({
      prompt: "What are you about to ask the agent?",
      placeHolder: "The local index is searched with this, never with the session goal.",
    });
    if (disposed) {
      return;
    }
    if (prompt === undefined) {
      // Cancelling a prompt is not an error and not a failure to report.
      return;
    }
    if (prompt.trim() === "") {
      host.showInformation(PREVIEW_EMPTY_PROMPT_MESSAGE);
      return;
    }

    await runPreview({
      client: accountOption.client,
      accessToken: session.accessToken,
      workspaceId: session.workspaceId,
      sessionId,
      laneId,
      ...(snapshot?.session?.goal === undefined ? {} : { sessionGoal: snapshot.session.goal }),
      root,
      userPrompt: prompt,
    });
  });

  host.registerCommand(COMMAND_IDS.toggleContextExclusion, async (argument) => {
    if (disposed) {
      return;
    }
    // The row's id is the argument; the palette passes none, and a toggle with
    // no row to name would take out something nobody pointed at.
    const id = typeof argument === "string" ? argument : undefined;
    if (id === undefined) {
      return;
    }
    await exclusions.toggle(id);
    const run = lastRun;
    if (run === undefined) {
      // A toggle before any run painted: the store holds it, and the next run
      // will apply it. There is no surface to re-derive yet.
      return;
    }
    await runPreview(run);
  });

  /**
   * The incoming changes: read the other lanes, ask this machine about each
   * snapshot, and paint.
   *
   * WHY THE COMMAND IS THE LOAD
   *
   * The same rule Mission Control follows: the read happens when a person asks
   * for the surface, and again every time they ask. Painting at activation would
   * have to show either an empty list — a claim about the server that no read has
   * made — or nothing at all, so the view's first frame is the host's own
   * placeholder and the open command is the first paint. This also makes the
   * command the retry for a read that did not answer.
   *
   * WHY NO BRIDGE IS AN ARGUMENT AND NOT A REFUSAL
   *
   * What other lanes published is the server's answer, and this machine's
   * inability to read a diff is a sentence on the row rather than a reason to
   * withhold the row. So a bridge that is not connected is passed as `undefined`
   * and the model turns it into "Apply needs the local bridge, which is not
   * running" — which is exactly why the row must not instead read as though there
   * were no changes. The refusals that do come first are the ones with no honest
   * surface to paint at all: no server, no credential, no workspace, no session,
   * no seat.
   */
  const refreshIncomingChanges = async (reveal = false): Promise<void> => {
    if (disposed) {
      return;
    }
    // Reveal before reading when this is the open command.
    if (reveal) host.revealIncomingChanges();

    // Captured rather than read from `options` at the point of use: the check
    // below is what proves there is a client, and TypeScript should see it.
    const accountOption = options.account;
    if (accountOption === undefined || account === undefined) {
      host.showInformation(SIGN_IN_MESSAGE);
      return;
    }
    if (accountState?.status !== "signed-in") {
      host.showInformation(INCOMING_SIGN_IN_MESSAGE);
      return;
    }
    const session = await account.currentSession();
    if (disposed) {
      return;
    }
    if (session === undefined) {
      // The credential died between the last paint and this command: the
      // account's own discipline says a dead credential is a sign-out.
      applyAccount({ status: "signed-out", notice: "Your session has expired. Sign in again." });
      return;
    }
    if (session.workspaceId === null) {
      host.showInformation(INCOMING_NO_WORKSPACE_MESSAGE);
      return;
    }

    // The rows are only as honest as the session they belong to, and a session
    // can close: this command reads the control plane for itself, the same load
    // the other surfaces make when a person opens them.
    await loadMissionControl();
    if (disposed) {
      return;
    }
    const lanes = loaded?.lanes ?? [];
    const sessionId = loaded?.session?.sessionId;
    if (sessionId === undefined) {
      host.showInformation(INCOMING_NO_SESSION_MESSAGE);
      return;
    }
    // The seat is the session's first lane — the convention the preview and the
    // lane start already use, so "which lane is mine" has one answer in this
    // build rather than one per surface. A row's incoming-ness is decided by it:
    // a snapshot from this lane is the person's own work, not incoming.
    const laneId = lanes[0]?.laneId;
    if (laneId === undefined) {
      host.showInformation(INCOMING_NO_LANE_MESSAGE);
      return;
    }

    // Only a connected bridge is asked: a handle the person never opened, or
    // one the manager has already closed, is a machine that is not running, and
    // a diff read against it would be a guess about commits nobody has here.
    const incomingBridge = manager.state.status === "connected" ? (client ?? undefined) : undefined;
    // The bridge's own id for this folder's root, asked of the bridge itself —
    // the same mapping the lane start makes, and for the same reason: the
    // tenant's workspace id is one the bridge refuses with "the workspace is not
    // approved". Resolved only when a bridge is connected, and a bridge whose id
    // cannot be resolved is not handed to the read: it is passed as no bridge
    // with the reason the resolver actually gave, so the row says which of those
    // facts this machine hit. The API reads are unaffected, and only a reviewed
    // row carries the refusal — a published row paints unchanged and an applied
    // one keeps the wording the server recorded.
    const bridgeWorkspace =
      incomingBridge === undefined
        ? undefined
        : await resolveBridgeWorkspace(incomingBridge, host.workspaceFolders()[0]);

    const seq = ++incomingSeq;
    const result = await readIncomingChanges({
      client: accountOption.client,
      ...(incomingBridge !== undefined && bridgeWorkspace?.ok === true
        ? { bridge: incomingBridge, bridgeWorkspaceId: bridgeWorkspace.workspaceId }
        : {
            bridge: undefined,
            ...(bridgeWorkspace?.ok === false ? { bridgeBlocked: bridgeWorkspace.reason } : {}),
          }),
      accessToken: session.accessToken,
      // The two id namespaces, split at the seam like the lane start's: the
      // control plane is addressed by the tenant's id from the credential; the
      // bridge calls inside the read take the id the bridge published.
      apiWorkspaceId: session.workspaceId,
      sessionId,
      laneId,
      viewerId: session.userId,
      lanes: lanes.map(
        (lane): IncomingLane => ({
          laneId: lane.laneId,
          // A name the server or the worktree chose, and never a path: the
          // surface carries names and counts only.
          label: lane.worktree?.label ?? `lane ${lane.laneId.slice(0, 8)}`,
          actorId: lane.ownerId ?? lane.actorId,
        }),
      ),
      commands: INCOMING_CHANGE_COMMANDS,
      transportRemote: options.transportRemote ?? "origin",
    });
    if (disposed || seq !== incomingSeq) {
      return;
    }
    if (!result.ok) {
      // The client's own fixed sentence, and no paint: a zero-row surface would
      // say "no other lane has published a snapshot", which is a claim the
      // refusal makes impossible.
      host.showWarning(result.failure.message);
      return;
    }
    host.setIncomingChanges(result.value);
    // What is on screen now belongs to this credential, so the next sign-out
    // owes it an erasure. A refused read paints nothing above, and the flag —
    // like the paint — keeps whatever the last successful read left standing.
    incomingPainted = true;
  };

  host.registerCommand(COMMAND_IDS.openIncomingChanges, async () => {
    await refreshIncomingChanges(true);
  });

  host.registerCommand(COMMAND_IDS.reviewSnapshot, async (argument) => {
    if (disposed) return;
    const row = argument as IncomingChangeRow | undefined;
    const accountOption = options.account;
    if (accountOption === undefined || account === undefined || accountState?.status !== "signed-in") {
      host.showInformation("Sign in to review this snapshot.");
      return;
    }
    const session = await account.currentSession();
    if (disposed) return;
    if (session?.workspaceId == null) {
      host.showInformation("There is no loaded session to review this snapshot in.");
      return;
    }
    await loadMissionControl();
    if (disposed || loaded?.session?.sessionId === undefined) {
      host.showInformation("There is no loaded session to review this snapshot in.");
      return;
    }
    if (row === undefined) return;
    const result = await accountOption.client.reviewSnapshot(
      session.accessToken,
      session.workspaceId,
      loaded.session.sessionId,
      row.laneId,
      row.id,
    );
    if (disposed) return;
    if (!result.ok) {
      host.showWarning(result.failure.message);
      return;
    }
    await refreshIncomingChanges();
    host.showInformation("Snapshot reviewed.");
  });

  host.registerCommand(COMMAND_IDS.applySnapshot, async (argument) => {
    if (disposed) return;
    const row = argument as IncomingChangeRow | undefined;
    const accountOption = options.account;
    if (accountOption === undefined || account === undefined || accountState?.status !== "signed-in") {
      host.showInformation("Sign in to apply this snapshot.");
      return;
    }
    if (manager.state.status !== "connected" || client === null) {
      host.showInformation("Connect the local bridge to apply this snapshot.");
      return;
    }
    const session = await account.currentSession();
    if (disposed) return;
    if (session?.workspaceId == null) {
      host.showInformation("There is no loaded session to apply this snapshot in.");
      return;
    }
    await loadMissionControl();
    if (disposed || loaded?.session?.sessionId === undefined) {
      host.showInformation("There is no loaded session to apply this snapshot in.");
      return;
    }
    const ownLaneId = loaded.lanes[0]?.laneId;
    if (ownLaneId === undefined) {
      host.showInformation(INCOMING_NO_LANE_MESSAGE);
      return;
    }
    const bridgeWorkspace = await resolveBridgeWorkspace(client, host.workspaceFolders()[0]);
    if (disposed) return;
    if (!bridgeWorkspace.ok) {
      host.showInformation("The local bridge workspace could not be resolved.");
      return;
    }
    if (row === undefined) return;
    let result: ApplyResult;
    try {
      result = await client.applySnapshot({
        workspaceId: bridgeWorkspace.workspaceId,
        sessionId: loaded.session.sessionId,
        sourceLaneId: row.laneId as ApplyResult["sourceLaneId"],
        targetLaneId: ownLaneId as ApplyResult["targetLaneId"],
        baseCommit: row.baseCommit,
        snapshotCommit: row.commit,
      });
    } catch {
      host.showWarning("The local bridge refused to apply the snapshot.");
      return;
    }
    if (disposed) return;
    const recorded = await accountOption.client.recordSnapshotApply(
      session.accessToken,
      session.workspaceId,
      loaded.session.sessionId,
      row.laneId,
      row.id,
      {
        targetLaneId: ownLaneId,
        resultCode: result.resultCode,
        conflictedPaths: result.conflictedPaths,
      },
    );
    if (disposed) return;
    if (!recorded.ok) {
      host.showWarning("The snapshot was merged locally, but the server refused to record it.");
      return;
    }
    await refreshIncomingChanges();
    if (result.resultCode === "conflicted") {
      host.showWarning(`Snapshot applied with ${result.conflictedPaths.length} conflict(s).`);
    } else {
      host.showInformation("Snapshot applied.");
    }
  });

  host.registerCommand(COMMAND_IDS.publishSnapshot, async () => {
    if (disposed) return;
    const accountOption = options.account;
    if (accountOption === undefined || account === undefined || accountState?.status !== "signed-in") {
      host.showInformation("Sign in to publish a snapshot.");
      return;
    }
    if (manager.state.status !== "connected" || client === null) {
      host.showInformation("Connect the local bridge to publish a snapshot.");
      return;
    }
    const session = await account.currentSession();
    if (disposed) return;
    if (session === undefined || session.workspaceId === null) {
      host.showInformation("There is no loaded session to publish a snapshot in.");
      return;
    }
    await loadMissionControl();
    if (disposed || loaded?.session === undefined || session.workspaceId === null) {
      host.showInformation("There is no loaded session to publish a snapshot in.");
      return;
    }
    const lane = loaded.lanes.find((candidate) => (candidate.ownerId ?? candidate.actorId) === session.userId);
    if (lane === undefined) {
      host.showInformation("Your lane could not be found, so no snapshot was created.");
      return;
    }
    const bridgeWorkspace = await resolveBridgeWorkspace(client, host.workspaceFolders()[0]);
    if (!bridgeWorkspace.ok) {
      host.showInformation("The local bridge has no approved workspace for this folder, so no snapshot was created.");
      return;
    }
    const snapshotId = snapshotIdSchema.parse(randomUUID());
    const created = await client.createSnapshot({
      workspaceId: bridgeWorkspace.workspaceId,
      sessionId: loaded.session.sessionId,
      laneId: lane.laneId,
      snapshotId,
      baseCommit: lane.worktree?.baseCommit ?? loaded.session.baseCommit,
      authorId: userIdSchema.parse(session.userId),
      deviceId: deviceIdSchema.parse(session.deviceId),
      idempotencyKey: `snapshot:${snapshotId}`,
    }).catch(() => undefined);
    if (created === undefined) {
      host.showInformation("The snapshot could not be created on this machine.");
      return;
    }
    const pushed = await client.pushSnapshot({
      workspaceId: bridgeWorkspace.workspaceId,
      sessionId: loaded.session.sessionId,
      laneId: lane.laneId,
      snapshotId,
      commit: created.metadata.commit,
      remote: options.transportRemote ?? "origin",
    }).catch(() => undefined);
    if (pushed === undefined) {
      host.showInformation("The snapshot was created locally, but could not be pushed to the Git remote.");
      return;
    }
    const metadata = created.metadata;
    const published = await accountOption.client.publishSnapshot(
      session.accessToken,
      session.workspaceId,
      loaded.session.sessionId,
      lane.laneId,
      {
        snapshotId: metadata.snapshotId,
        baseCommit: metadata.baseCommit,
        commit: metadata.commit,
        tree: metadata.tree,
        ref: metadata.ref,
        authorId: userIdSchema.parse(session.userId),
        deviceId: deviceIdSchema.parse(session.deviceId),
        idempotencyKey: metadata.idempotencyKey,
        createdAt: metadata.createdAt,
      },
    ).catch(() => ({ ok: false as const, failure: { kind: "unavailable" as const, message: "unavailable" } }));
    if (!published.ok) {
      host.showInformation("The snapshot was created and pushed, but its metadata could not be published.");
      return;
    }
    host.showInformation(`Published snapshot ${metadata.commit.slice(0, 8)} to ${options.transportRemote ?? "origin"}.`);
  });

  /**
   * Start a lane: join it, create and verify its worktree, then launch the agent.
   *
   * This is the production caller of `runLane`, and the loop's own wire: after it
   * the product starts an agent a person has approved, in the worktree it
   * provisioned, told the instructions they reviewed.
   *
   * The refusals come first and in the order a person can act on them: a build
   * with no server, then a signed-out account, then a bridge that is not
   * connected, then a lane nobody previewed, then a first open folder that is no
   * longer the one that was previewed. Nothing is read from the server and
   * nothing is created locally until a credential and a bridge exist; nothing is
   * joined until there is a preview for the very lane being started, in the
   * folder the preview indexed. The repository itself is checked inside
   * `runLane`, not here: it is a fact about the run's two reads, and a shell that
   * asked them would be a second copy of the rule (AGENTS.md §5.1).
   */
  host.registerCommand(COMMAND_IDS.startLane, async () => {
    if (disposed) {
      return;
    }
    const accountOption = options.account;
    if (accountOption === undefined || account === undefined) {
      host.showInformation(SIGN_IN_MESSAGE);
      return;
    }
    if (accountState?.status !== "signed-in") {
      host.showInformation(LANE_START_SIGN_IN_MESSAGE);
      return;
    }
    const bridge = client;
    if (manager.state.status !== "connected" || bridge === null) {
      host.showInformation(LANE_START_BRIDGE_MESSAGE);
      return;
    }
    // A launch is only as honest as the package a person read. This refusal
    // comes before anything is read from the server or joined, because the fix
    // is an action they can take, not a retry that might work.
    const preview = lastPreview;
    if (preview === undefined) {
      host.showInformation(PREVIEW_REQUIRED_MESSAGE);
      return;
    }
    const session = await account.currentSession();
    if (disposed) {
      return;
    }
    if (session === undefined) {
      applyAccount({ status: "signed-out", notice: "Your session has expired. Sign in again." });
      return;
    }
    if (session.workspaceId === null) {
      host.showInformation(PREVIEW_NO_WORKSPACE_MESSAGE);
      return;
    }

    // The lane's base is the session's base commit, not whatever this checkout
    // has now: the bridge refuses a base that is not its HEAD, so a checkout
    // that moved reports that instead of branching from somewhere else.
    await loadMissionControl();
    if (disposed) {
      return;
    }
    const target = loaded?.session;
    if (target === undefined) {
      host.showInformation(LANE_START_NO_SESSION_MESSAGE);
      return;
    }
    // The lane a person may start is the one the preview was for. This build
    // offers the session's first lane — which lane asked is not a choice yet —
    // so a preview for another lane is a preview for a different agent.
    const laneId = loaded?.lanes[0]?.laneId;
    if (
      laneId === undefined ||
      preview.run.sessionId !== target.sessionId ||
      preview.run.laneId !== laneId
    ) {
      host.showInformation(PREVIEW_REQUIRED_MESSAGE);
      return;
    }

    // The folder this run works in, read once and used for both checks below:
    // re-reading the list between them would let a reorder land between the
    // guard and the resolution the guard exists to protect.
    //
    // The preview indexed `preview.run.root`, and everything under the reviewed
    // package — anchors, excerpts, the freshness read — was found there. The
    // lane runs in the first open folder, so if those two stopped being the same
    // directory the instructions a person approved are about to be told in a
    // different repository.
    //
    // "The same directory" is decided by the bridge's own containment test —
    // `path.relative` between the two, empty exactly when they are one — because
    // that is the rule `resolveBridgeWorkspace` uses to match this folder to an
    // approved root one line later. Two rules over one fact is how they drift,
    // and the drift here is a person told to re-preview a folder the next line
    // would have resolved. What the test folds is the platform's, not this
    // file's: on Windows a path's case is folded, so `C:\Repo\Proj` and
    // `c:\repo\proj` are one folder; on POSIX they are two, and treating them as
    // one would pass a folder nobody indexed. No normalizer is written here and
    // no case is folded by hand (AGENTS.md §5.1).
    const openFolder = host.workspaceFolders()[0];
    if (openFolder !== undefined && path.relative(preview.run.root, openFolder) !== "") {
      host.showInformation(LANE_START_FOLDER_CHANGED_MESSAGE);
      return;
    }

    // The bridge is addressed by the id it minted for the root this folder lives
    // in, and only the bridge's own workspace list knows that id. This is read
    // here, before anything is joined or created, because a lane the machine
    // cannot host must not be written to the control plane first — and because
    // the tenant's workspace id is a value the bridge refuses every time.
    //
    // It is resolved for one folder and only one: `openFolder`, the first folder
    // the editor has open and the one the guard above just matched to the
    // previewed root. A person with folders [A, B]
    // where only B is approved does not get a lane running in B's worktree on a
    // prompt whose context was indexed from A — that is one thing's id used for
    // another, which is the defect this path exists to close. So an unapproved
    // first folder refuses, and the fix the person is told is the real one:
    // open the folder as folder 0, or start the bridge against it.
    const bridgeWorkspace = await resolveBridgeWorkspace(bridge, openFolder);
    if (disposed) {
      return;
    }
    if (!bridgeWorkspace.ok) {
      host.showInformation(
        bridgeWorkspace.reason === "no_folder_open"
          ? LANE_START_NO_FOLDER_MESSAGE
          : LANE_START_NO_BRIDGE_WORKSPACE_MESSAGE,
      );
      return;
    }

    const result = await runLane({
      lane: {
        bridge,
        client: accountOption.client,
        accessToken: session.accessToken,
        // The two ids are different namespaces, and the split is made here at
        // the seam: the control plane is addressed by the tenant's id from the
        // credential, the bridge by the id it published for this folder's root.
        apiWorkspaceId: session.workspaceId,
        bridgeWorkspaceId: bridgeWorkspace.workspaceId,
        sessionId: target.sessionId,
        laneId,
        baseCommit: target.baseCommit,
      },
      package: preview.package,
      adapterFactory,
      confirm: (presentation) => host.confirmLaunch(presentation),
      // The person asked for a run, and the surface is showing that lane. When
      // this deployment has no stream, one read when the first event lands is
      // what makes the row say the lane is running, instead of holding the
      // previous run's event until someone reopens the surface. Once, and caused
      // by their own start — not a poll.
      //
      // The stream replaces that read, so it is decided when the event lands
      // rather than here: at this point the stream may still be connecting, and
      // a callback chosen now would be a read the stream makes redundant.
      onFirstPost: () => {
        if (streamDegraded) {
          void loadMissionControl();
        }
      },
      hostEnv,
    });
    if (!result.ok) {
      if (disposed) {
        return;
      }
      // A lane phase keeps its own fixed sentence: the phase is what tells a
      // person whether something was created on this machine. A launch refusal
      // already carries its own, and "not approved" is a decision rather than a
      // failure of the lane. A detection refusal is the same kind of sentence
      // for a different reason: it names the provider, which no phase table can
      // and the person needs in order to change the setting. A repository
      // refusal is a third: the run has one sentence per cause — no link, a
      // different repository, a detached head — and which one it is changes what
      // the person opens, links or checks out, so the table cannot speak for it.
      host.showWarning(
        result.phase === "launch" || result.phase === "detection" || result.phase === "repository"
          ? result.message
          : LANE_START_FAILED[result.phase],
      );
      return;
    }
    // The run is long-lived and this command is not: the posts settle after it
    // returns, so nothing here waits for them — but a run whose events could not
    // be recorded says so, once, rather than leaving a lane that looks live. The
    // handler is attached even when the shell has gone away: a rejection nobody
    // holds is a rejection the process throws away by crashing.
    //
    // Either way the surface reads once more when the run settles, so the row
    // shows the ending rather than the last event before it — but only on a
    // deployment with no stream. A live stream has already painted the ending
    // from the frame that carried it, so a read there would be the poll this
    // change exists to remove.
    void result.posted.then(
      () => {
        if (streamDegraded) {
          void loadMissionControl();
        }
      },
      () => {
        if (disposed) {
          return;
        }
        host.showWarning(EVENTS_UNREPORTED_MESSAGE);
        // Whatever did land is still the truth about this lane.
        if (streamDegraded) {
          void loadMissionControl();
        }
      },
    );
    if (disposed) {
      return;
    }
    // The handoff's cwd stays in-process: the launch used it, and an absolute
    // local path is not something this surface shows or sends.
    host.showInformation(LANE_START_READY_MESSAGE);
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
      // The stream is a socket that outlives a command; nothing else would
      // close it once the shell is gone.
      stopLaneStream();
      removeTrustListener();
      closeClient();
    },
  };
};
