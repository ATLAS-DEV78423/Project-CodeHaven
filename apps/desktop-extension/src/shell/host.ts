import type { ContextPreviewPresentation } from "../session/context-preview.ts";
import type { SecretStore } from "../session/credential.ts";
import type { IncomingChangesPresentation } from "../session/incoming-changes.ts";
import type { LaunchApprovalPresentation } from "../session/launch-approval.ts";
import type { MissionControlPresentation } from "../session/mission-control.ts";
import type { ExclusionStore } from "./exclusions.ts";
import type { ShellViewItem, StatusBarPresentation } from "./model.ts";

export type {
  ContextPreviewPresentation,
  ExclusionStore,
  IncomingChangesPresentation,
  MissionControlPresentation,
  ShellViewItem,
  StatusBarPresentation,
};

/** One choice in a host picker. */
export interface ShellPickItem {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

/** One prompt. `password` asks the host to hide what is typed. */
export interface ShellInputOptions {
  readonly prompt: string;
  readonly placeHolder?: string;
  readonly password?: boolean;
}

/**
 * What the shell needs from the editor.
 *
 * The host is the only seam between the shell and the editor: the shell
 * never imports the editor API, so the whole shell runs against a fake host.
 */
export interface ShellHost {
  /**
   * The paths of the open folders.
   *
   * The host returns the paths, and the model derives the label from them:
   * the base name is the label, the path is the detail.
   */
  workspaceFolders(): readonly string[];
  /** Whether the workspace is trusted. */
  isWorkspaceTrusted(): boolean;
  /**
   * Calls the listener when the workspace is trusted.
   *
   * It returns the function that removes the subscription, so the shell can
   * let go of the listener when it goes away.
   */
  onWorkspaceTrustGranted(listener: () => void): () => void;
  /**
   * Registers a command the editor can run.
   *
   * The handler may take one argument: a tree row that names a command carries
   * the row's id as the argument, which is how one command serves every row of
   * a surface. A command invoked from the palette passes none, and a handler
   * that needs one must refuse rather than guess.
   */
  registerCommand(id: string, handler: (argument?: unknown) => void | Promise<void>): void;
  /** Paints the status bar. */
  setStatusBar(presentation: StatusBarPresentation): void;
  /** Paints the rows of the collaboration view. */
  setViewItems(items: readonly ShellViewItem[]): void;
  /**
   * Paints the Mission Control surface.
   *
   * A separate paint rather than more rows in the collaboration view: the
   * collaboration view answers "is this editor connected", and Mission Control
   * answers "what is happening in this session". Merging them would make the
   * shell's own state scroll away behind a plan.
   */
  setMissionControl(presentation: MissionControlPresentation): void;
  /** Brings the Mission Control view into focus. */
  revealMissionControl(): void;
  /**
   * Paints the context preview: what this machine would offer a fresh agent.
   *
   * A third surface for the same reason Mission Control is a second one: its
   * rows are excerpts, which are longer than any shell-state row, and merging
   * them into the collaboration view would scroll "is this editor connected"
   * away behind somebody's source. The excerpt reaches this surface and nowhere
   * else — ADR-0006, painted.
   */
  setContextPreview(presentation: ContextPreviewPresentation): void;
  /** Brings the context preview view into focus. */
  revealContextPreview(): void;
  /**
   * Paints the incoming-changes view: what other lanes have published, what each
   * one changes, and which of them this machine can apply.
   *
   * A fourth surface for the same reason the other two are separate ones: its
   * rows are another person's work, and folding them into Mission Control would
   * put "what is happening in this session" and "what is waiting for me" in one
   * scroll. Required now that the view is contributed: a host that cannot paint
   * it cannot run the shell.
   */
  setIncomingChanges(presentation: IncomingChangesPresentation): void;
  /** Brings the incoming-changes view into focus. */
  revealIncomingChanges(): void;
  /** Shows an information message. */
  showInformation(message: string): void;
  /** Shows a warning message. */
  showWarning(message: string): void;
  /**
   * The OS keychain.
   *
   * A credential belongs here rather than in a settings file: settings sync, get
   * committed by accident, and show up in a support bundle. The shell reaches the
   * keychain only through this property, so no test needs an editor and no token
   * needs a file.
   */
  readonly secrets: SecretStore;
  /**
   * Where the shell keeps files that outlive a session: the index cache and
   * anything else that is a function of this machine rather than of a run.
   *
   * The host owns the location — the editor's global storage — and creates the
   * directory, so no caller has to know where that is or whether it exists.
   * Nothing here is data: losing it costs a rebuild, never a fact.
   */
  storagePath(name: string): string;
  /**
   * The person's context exclusions, persisted per workspace.
   *
   * Per workspace, not per machine: a hit taken out of one repository's
   * preview was not taken out of another's, and a machine-wide store would
   * say it was.
   */
  readonly exclusions: ExclusionStore;
  /** Asks the user for one line of text. `undefined` when they cancel. */
  input(options: ShellInputOptions): Promise<string | undefined>;
  /** Asks the user to choose one item. `undefined` when they dismiss the picker. */
  pick(items: readonly ShellPickItem[]): Promise<string | undefined>;
  /**
   * Ask the person to approve one local command.
   *
   * The presentation carries the exact executable, ordered argv and cwd, and no
   * environment value: an env is a credential more often than not, and the person
   * is approving a command, not an environment.
   *
   * `true` only when they chose to run it. A dismissed dialog is `false` — not an
   * error, and never a default.
   */
  confirmLaunch(presentation: LaunchApprovalPresentation): Promise<boolean>;
}
