import { mkdirSync } from "node:fs";
import path from "node:path";
import * as vscode from "vscode";
import type {
  ContextPreviewPresentation,
  ContextPreviewRow,
  ContextPreviewSection,
} from "../session/context-preview.ts";
import type {
  IncomingChangeRow,
  IncomingChangesPresentation,
} from "../session/incoming-changes.ts";
import { APPROVAL_CHOICE_LABEL, isApprovedChoice } from "../session/launch-approval.ts";
import type {
  MissionControlPresentation,
  MissionControlRow,
  MissionControlSection,
  MissionControlSeverity,
} from "../session/mission-control.ts";
import { COMMAND_IDS } from "./commands.ts";
import { parseExcludedIds } from "./exclusions.ts";
import type { ShellHost, ShellViewItem } from "./host.ts";
import { WARNING_COLOR } from "./model.ts";

/** The view the shell paints. */
const VIEW_ID = "codehaven.collaboration";

/** The view Mission Control paints. */
const MISSION_CONTROL_VIEW_ID = "codehaven.missionControl";

/** The view the context preview paints. */
const CONTEXT_PREVIEW_VIEW_ID = "codehaven.contextPreview";

/** The view the incoming changes paint. */
const INCOMING_CHANGES_VIEW_ID = "codehaven.incomingChanges";

/** Where the workspace keeps the person's exclusions. Per workspace, never per machine. */
const EXCLUSIONS_KEY = "codehaven.contextExclusions";

/** Where the status bar entry sits among the others. */
const STATUS_BAR_PRIORITY = 100;

/**
 * The colour a row wears, by severity.
 *
 * A warning is the same colour the status bar uses for a state that needs
 * action; an attention row is quieter, because "somebody should look" is not
 * the same claim as "this is wrong". Both also carry their own glyph, so the
 * state is never carried by colour alone.
 */
const SEVERITY_COLOR: Partial<Record<MissionControlSeverity, string>> = {
  warning: WARNING_COLOR,
  attention: "list.warningForeground",
};

/**
 * The host of the shell, plus the editor objects it created.
 *
 * The editor keeps the tree view and the status bar entry alive until they
 * are disposed, so the host hands them back for disposal.
 */
export interface VsCodeHost extends ShellHost {
  /** Disposes the editor objects the host created. */
  dispose(): void;
}

/**
 * A tree item for one row of the shell's view.
 *
 * The row names the state and the next action; the item carries the same
 * words and the icon that goes with them.
 */
const toTreeItem = (item: ShellViewItem): vscode.TreeItem => {
  const treeItem = new vscode.TreeItem(item.label);
  treeItem.description = item.description;
  treeItem.tooltip = item.tooltip;
  // A warning row wears the warning color, so the state is not carried by
  // the glyph alone.
  treeItem.iconPath = new vscode.ThemeIcon(
    item.iconId,
    item.warning ? new vscode.ThemeColor(WARNING_COLOR) : undefined,
  );
  if (item.commandId !== undefined) {
    // A command carries a title, and the row's label is the title of the
    // action it names.
    treeItem.command = { title: item.label, command: item.commandId };
  }
  return treeItem;
};

/** The tree behind the collaboration view. */
interface CollaborationTree {
  /** The provider the view reads. */
  provider: vscode.TreeDataProvider<vscode.TreeItem>;
  /** Replaces the rows of the view. */
  setItems(items: readonly ShellViewItem[]): void;
  /** Releases the change event. */
  dispose(): void;
}

/**
 * The tree provider behind the collaboration view.
 *
 * The provider holds the latest rows and tells the view when they change, so
 * a repaint shows the rows of the state the shell is in now.
 */
const createTree = (): CollaborationTree => {
  const changed = new vscode.EventEmitter<vscode.TreeItem | undefined>();
  let rows: vscode.TreeItem[] = [];

  const provider: vscode.TreeDataProvider<vscode.TreeItem> = {
    onDidChangeTreeData: changed.event,
    getTreeItem: (element) => element,
    getChildren: (element) => (element === undefined ? rows : []),
  };

  return {
    provider,
    setItems: (items) => {
      rows = items.map(toTreeItem);
      changed.fire(undefined);
    },
    dispose: () => {
      changed.dispose();
    },
  };
};

/**
 * One node of the Mission Control tree.
 *
 * The surface is a tree of sections and rows rather than a webview: the editor
 * stays the centre of the screen, the panel collapses and moves like any other
 * view, and nothing here needs a bundle, a content-security policy, or a second
 * renderer. The summary and the next action are root nodes so that the answer to
 * "what now" is the second thing on screen in every state.
 */
type MissionControlNode =
  | { readonly kind: "summary"; readonly presentation: MissionControlPresentation }
  | { readonly kind: "action"; readonly presentation: MissionControlPresentation }
  | {
      readonly kind: "section";
      readonly section: MissionControlSection;
      readonly rows: readonly MissionControlRow[];
    }
  | { readonly kind: "row"; readonly row: MissionControlRow };

/** The tree item for one Mission Control node. */
const missionControlItem = (node: MissionControlNode): vscode.TreeItem => {
  switch (node.kind) {
    case "summary": {
      const item = new vscode.TreeItem(node.presentation.title);
      item.description = node.presentation.subtitle;
      item.tooltip = node.presentation.subtitle;
      item.iconPath = new vscode.ThemeIcon("dashboard");
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      return item;
    }
    case "action": {
      const action = node.presentation.nextAction;
      const item = new vscode.TreeItem(action.text);
      item.description = "Next action";
      item.tooltip = `Next action: ${action.text}`;
      item.iconPath = new vscode.ThemeIcon("arrow-right", new vscode.ThemeColor(WARNING_COLOR));
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      if (action.commandId !== undefined) {
        item.command = { title: action.text, command: action.commandId };
      }
      return item;
    }
    case "section": {
      const item = new vscode.TreeItem(node.section.title);
      item.description = `${node.rows.length}`;
      item.iconPath = new vscode.ThemeIcon("list-unordered");
      item.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
      return item;
    }
    case "row": {
      const row = node.row;
      const item = new vscode.TreeItem(row.label);
      item.description = row.description;
      item.tooltip = row.tooltip;
      const color = SEVERITY_COLOR[row.severity];
      item.iconPath = new vscode.ThemeIcon(
        row.iconId,
        color === undefined ? undefined : new vscode.ThemeColor(color),
      );
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      if (row.commandId !== undefined) {
        item.command = { title: row.label, command: row.commandId };
      }
      return item;
    }
  }
};

/** The tree behind the Mission Control view. */
interface MissionControlTree {
  readonly provider: vscode.TreeDataProvider<MissionControlNode>;
  setPresentation(presentation: MissionControlPresentation): void;
  dispose(): void;
}

/** The tree provider behind the Mission Control view. */
const createMissionControlTree = (): MissionControlTree => {
  const changed = new vscode.EventEmitter<MissionControlNode | undefined>();
  let roots: MissionControlNode[] = [];

  const provider: vscode.TreeDataProvider<MissionControlNode> = {
    onDidChangeTreeData: changed.event,
    getTreeItem: missionControlItem,
    getChildren: (element) => {
      if (element === undefined) {
        return roots;
      }
      // A section holds its rows; a row and the two header nodes hold nothing.
      return element.kind === "section"
        ? element.rows.map((row): MissionControlNode => ({ kind: "row", row }))
        : [];
    },
  };

  return {
    provider,
    setPresentation: (presentation) => {
      roots = [
        { kind: "summary", presentation },
        { kind: "action", presentation },
        ...presentation.sections.map(
          (section): MissionControlNode => ({ kind: "section", section, rows: section.rows }),
        ),
      ];
      changed.fire(undefined);
    },
    dispose: () => {
      changed.dispose();
    },
  };
};

/**
 * One node of the context preview tree.
 *
 * The same shape Mission Control uses — a header, a notice when there is
 * nothing, then sections and their rows — because the two surfaces are read
 * the same way. What differs is the content: a preview row's tooltip carries a
 * source excerpt, and this is the only tree in the extension whose tooltips do.
 */
type ContextPreviewNode =
  | { readonly kind: "summary"; readonly presentation: ContextPreviewPresentation }
  | { readonly kind: "notice"; readonly presentation: ContextPreviewPresentation }
  | {
      readonly kind: "section";
      readonly section: ContextPreviewSection;
      readonly rows: readonly ContextPreviewRow[];
    }
  | { readonly kind: "row"; readonly row: ContextPreviewRow };

/** The tree item for one preview node. */
const contextPreviewItem = (node: ContextPreviewNode): vscode.TreeItem => {
  switch (node.kind) {
    case "summary": {
      const item = new vscode.TreeItem(node.presentation.title);
      item.description = node.presentation.subtitle;
      item.tooltip = node.presentation.subtitle;
      item.iconPath = new vscode.ThemeIcon("eye");
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      return item;
    }
    case "notice": {
      // An empty preview explains itself rather than showing an empty tree:
      // an empty tree reads as "not loaded" when the truth is "nothing to
      // load".
      const item = new vscode.TreeItem(node.presentation.notice ?? "Nothing to preview yet.");
      item.iconPath = new vscode.ThemeIcon("info");
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      return item;
    }
    case "section": {
      const item = new vscode.TreeItem(node.section.title);
      item.description = `${node.rows.length}`;
      item.iconPath = new vscode.ThemeIcon("list-unordered");
      item.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
      return item;
    }
    case "row": {
      const row = node.row;
      const item = new vscode.TreeItem(row.label);
      item.description = row.description;
      // The tooltip is where an index row's excerpt lives. It is this row's
      // own text, never a joined preview: no item carries two excerpts.
      item.tooltip = row.tooltip;
      const color = SEVERITY_COLOR[row.severity];
      item.iconPath = new vscode.ThemeIcon(
        row.iconId,
        color === undefined ? undefined : new vscode.ThemeColor(color),
      );
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      // The row's id is the command's argument: one registered command serves
      // every toggleable row, and the id says which one was clicked.
      if (row.commandId !== undefined) {
        item.command = { title: row.label, command: row.commandId, arguments: [row.id] };
      }
      return item;
    }
  }
};

/** The tree behind the context preview view. */
interface ContextPreviewTree {
  readonly provider: vscode.TreeDataProvider<ContextPreviewNode>;
  setPresentation(presentation: ContextPreviewPresentation): void;
  dispose(): void;
}

/** The tree provider behind the context preview view. */
const createContextPreviewTree = (): ContextPreviewTree => {
  const changed = new vscode.EventEmitter<ContextPreviewNode | undefined>();
  let roots: ContextPreviewNode[] = [];

  const provider: vscode.TreeDataProvider<ContextPreviewNode> = {
    onDidChangeTreeData: changed.event,
    getTreeItem: contextPreviewItem,
    getChildren: (element) => {
      if (element === undefined) {
        return roots;
      }
      return element.kind === "section"
        ? element.rows.map((row): ContextPreviewNode => ({ kind: "row", row }))
        : [];
    },
  };

  return {
    provider,
    setPresentation: (presentation) => {
      roots = [
        { kind: "summary", presentation },
        ...(presentation.empty ? [{ kind: "notice", presentation } as const] : []),
        ...presentation.sections.map(
          (section): ContextPreviewNode => ({ kind: "section", section, rows: section.rows }),
        ),
      ];
      changed.fire(undefined);
    },
    dispose: () => {
      changed.dispose();
    },
  };
};

/**
 * One node of the incoming-changes tree.
 *
 * The same shape the other two surfaces use — a header, a next action, then the
 * rows — because a person reads all three the same way. Two things are different
 * here. A row has children: the panel is 200 px wide, and the sentences that
 * carry the decision (why apply is refused, what a merge would do) are longer
 * than any label, so they are detail leaves as well as the row's tooltip. And a
 * row carries no command: the verbs the model names are not registered until the
 * slice that reviews and applies a snapshot lands, and a row that opened a
 * palette entry which ran nothing would be a control that lies.
 */
type IncomingChangesNode =
  | { readonly kind: "summary"; readonly presentation: IncomingChangesPresentation }
  | { readonly kind: "action"; readonly presentation: IncomingChangesPresentation }
  | { readonly kind: "notice"; readonly text: string }
  | { readonly kind: "row"; readonly row: IncomingChangeRow }
  | { readonly kind: "detail"; readonly text: string };

/** What one row's children say: the refusal, and what an apply would do. */
const incomingRowDetails = (row: IncomingChangeRow): string[] => {
  const details: string[] = [];
  if (row.blocked !== undefined) {
    details.push(row.blocked);
  }
  if (row.preview !== undefined) {
    details.push(row.preview);
  }
  return details;
};

/** The tree item for one incoming-changes node. */
const incomingChangesItem = (node: IncomingChangesNode): vscode.TreeItem => {
  switch (node.kind) {
    case "summary": {
      const item = new vscode.TreeItem(node.presentation.title);
      item.description = node.presentation.subtitle;
      item.tooltip = node.presentation.subtitle;
      item.iconPath = new vscode.ThemeIcon("inbox");
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      return item;
    }
    case "action": {
      const item = new vscode.TreeItem(node.presentation.nextAction);
      item.description = "Next action";
      item.tooltip = `Next action: ${node.presentation.nextAction}`;
      item.iconPath = new vscode.ThemeIcon("arrow-right", new vscode.ThemeColor(WARNING_COLOR));
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      return item;
    }
    case "notice": {
      // An empty list explains itself rather than showing an empty tree: an
      // empty tree reads as "not loaded" when the truth is "nothing incoming".
      const item = new vscode.TreeItem(node.text);
      item.iconPath = new vscode.ThemeIcon("info");
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      return item;
    }
    case "row": {
      const row = node.row;
      const details = incomingRowDetails(row);
      const item = new vscode.TreeItem(row.label);
      item.description = row.description;
      item.tooltip = row.tooltip;
      item.iconPath = new vscode.ThemeIcon(
        row.iconId,
        row.warning ? new vscode.ThemeColor(WARNING_COLOR) : undefined,
      );
      item.collapsibleState =
        details.length === 0
          ? vscode.TreeItemCollapsibleState.None
          : vscode.TreeItemCollapsibleState.Collapsed;
      const verb = row.verbs[0];
      if (verb !== undefined) {
        item.command = {
          title: verb === "review" ? "Review Snapshot" : "Apply Snapshot",
          command: verb === "review" ? COMMAND_IDS.reviewSnapshot : COMMAND_IDS.applySnapshot,
          arguments: [row],
        };
      }
      return item;
    }
    case "detail": {
      const item = new vscode.TreeItem(node.text);
      item.iconPath = new vscode.ThemeIcon("info");
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      return item;
    }
  }
};

/** The tree behind the incoming-changes view. */
interface IncomingChangesTree {
  readonly provider: vscode.TreeDataProvider<IncomingChangesNode>;
  setPresentation(presentation: IncomingChangesPresentation): void;
  dispose(): void;
}

/**
 * The tree provider behind the incoming-changes view.
 *
 * It starts with one sentence instead of nothing: the view is contributed, so it
 * can be opened from the activity bar before the command that reads has ever run,
 * and a blank panel would read as a broken surface rather than an unread one.
 */
const createIncomingChangesTree = (): IncomingChangesTree => {
  const changed = new vscode.EventEmitter<IncomingChangesNode | undefined>();
  let roots: IncomingChangesNode[] = [
    { kind: "notice", text: "Open incoming changes to read what other lanes published." },
  ];

  const provider: vscode.TreeDataProvider<IncomingChangesNode> = {
    onDidChangeTreeData: changed.event,
    getTreeItem: incomingChangesItem,
    getChildren: (element) => {
      if (element === undefined) {
        return roots;
      }
      return element.kind === "row"
        ? incomingRowDetails(element.row).map(
            (text): IncomingChangesNode => ({ kind: "detail", text }),
          )
        : [];
    },
  };

  return {
    provider,
    setPresentation: (presentation) => {
      roots = [
        { kind: "summary", presentation },
        { kind: "action", presentation },
        // `empty` is the sentence for a row set of zero, and is empty exactly
        // when there are rows: the model guarantees the two cannot both show.
        ...(presentation.rows.length === 0
          ? [{ kind: "notice", text: presentation.empty } as const]
          : []),
        ...presentation.rows.map((row): IncomingChangesNode => ({ kind: "row", row })),
      ];
      changed.fire(undefined);
    },
    dispose: () => {
      changed.dispose();
    },
  };
};

/**
 * Build the shell's host from the editor.
 *
 * The host owns the editor objects it creates — the four tree views, the status
 * bar entry and the command registrations — and disposes them together, so an
 * extension that goes away leaves nothing behind.
 */
export const createVsCodeHost = (context: vscode.ExtensionContext): VsCodeHost => {
  const disposables: vscode.Disposable[] = [];

  const tree = createTree();
  disposables.push({ dispose: () => tree.dispose() });

  const treeView = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: tree.provider });
  disposables.push(treeView);

  const missionControl = createMissionControlTree();
  disposables.push({ dispose: () => missionControl.dispose() });

  const missionControlView = vscode.window.createTreeView(MISSION_CONTROL_VIEW_ID, {
    treeDataProvider: missionControl.provider,
  });
  disposables.push(missionControlView);

  const contextPreview = createContextPreviewTree();
  disposables.push({ dispose: () => contextPreview.dispose() });

  const contextPreviewView = vscode.window.createTreeView(CONTEXT_PREVIEW_VIEW_ID, {
    treeDataProvider: contextPreview.provider,
  });
  disposables.push(contextPreviewView);

  const incomingChanges = createIncomingChangesTree();
  disposables.push({ dispose: () => incomingChanges.dispose() });

  const incomingChangesView = vscode.window.createTreeView(INCOMING_CHANGES_VIEW_ID, {
    treeDataProvider: incomingChanges.provider,
  });
  disposables.push(incomingChangesView);

  const statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    STATUS_BAR_PRIORITY,
  );
  disposables.push(statusBar);

  return {
    // The paths, so the model's label is the folder's base name and its
    // detail is where the folder is.
    workspaceFolders: () =>
      vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? [],
    isWorkspaceTrusted: () => vscode.workspace.isTrusted,
    onWorkspaceTrustGranted: (listener) => {
      const disposable = vscode.workspace.onDidGrantWorkspaceTrust(listener);
      disposables.push(disposable);
      return () => disposable.dispose();
    },
    registerCommand: (id, handler) => {
      disposables.push(vscode.commands.registerCommand(id, handler));
    },
    setStatusBar: (presentation) => {
      statusBar.text = presentation.text;
      statusBar.tooltip = presentation.tooltip;
      statusBar.command = COMMAND_IDS.openMissionControl;
      statusBar.backgroundColor =
        presentation.themeColorId === null
          ? undefined
          : new vscode.ThemeColor(presentation.themeColorId);
      statusBar.show();
    },
    setViewItems: (items) => {
      tree.setItems(items);
    },
    setMissionControl: (presentation) => {
      missionControl.setPresentation(presentation);
    },
    revealMissionControl: () => {
      // Focusing the view is the editor's own command; `reveal` would need an
      // element, and the surface may legitimately be empty.
      void vscode.commands.executeCommand(`${MISSION_CONTROL_VIEW_ID}.focus`);
    },
    setContextPreview: (presentation) => {
      contextPreview.setPresentation(presentation);
    },
    revealContextPreview: () => {
      void vscode.commands.executeCommand(`${CONTEXT_PREVIEW_VIEW_ID}.focus`);
    },
    setIncomingChanges: (presentation) => {
      incomingChanges.setPresentation(presentation);
    },
    revealIncomingChanges: () => {
      void vscode.commands.executeCommand(`${INCOMING_CHANGES_VIEW_ID}.focus`);
    },
    showInformation: (message) => {
      void vscode.window.showInformationMessage(message);
    },
    showWarning: (message) => {
      void vscode.window.showWarningMessage(message);
    },
    // The person sees the exact command — one argv entry per line, so no two
    // arguments can read as one — and the folder it would run in. Only choosing
    // "Run" is an approval; a dismissal is a denial, and nothing is launched.
    confirmLaunch: async (presentation) => {
      const detail = [
        presentation.executable,
        ...presentation.args.map((argument) => `  ${JSON.stringify(argument)}`),
        `in ${presentation.cwd}`,
      ].join("\n");
      const choice = await vscode.window.showWarningMessage(
        "Run this command on your machine?",
        { modal: true, detail },
        APPROVAL_CHOICE_LABEL,
      );
      return isApprovedChoice(choice);
    },
    // The OS keychain, not a settings file: settings sync, get committed by
    // accident, and turn up in a support bundle. `SecretStorage` is the editor's
    // own answer to that, and wrapping it here keeps the shell free of `vscode`.
    secrets: {
      get: (key) => Promise.resolve(context.secrets.get(key)),
      store: async (key, value) => {
        await context.secrets.store(key, value);
      },
      delete: async (key) => {
        await context.secrets.delete(key);
      },
    },
    // The editor hands the extension a storage URI whose directory it does not
    // create, so the host creates it here and no caller learns the path.
    storagePath: (name) => {
      const uri = vscode.Uri.joinPath(context.globalStorageUri, name);
      mkdirSync(path.dirname(uri.fsPath), { recursive: true });
      return uri.fsPath;
    },
    // Workspace state, not global state: the exclusions belong to this
    // checkout. A blob this build cannot parse reads as no exclusions.
    exclusions: {
      read: async () => parseExcludedIds(context.workspaceState.get(EXCLUSIONS_KEY)),
      write: async (ids) => {
        await context.workspaceState.update(EXCLUSIONS_KEY, [...ids]);
      },
    },
    input: (options) =>
      Promise.resolve(
        vscode.window.showInputBox({
          prompt: options.prompt,
          ...(options.placeHolder === undefined ? {} : { placeHolder: options.placeHolder }),
          password: options.password === true,
          // Losing focus closes a prompt by default, which is how a user loses a
          // half-typed password to an unrelated click.
          ignoreFocusOut: true,
        }),
      ),
    pick: async (items) => {
      const quick = items.map((item) => ({
        label: item.label,
        id: item.id,
        ...(item.description === undefined ? {} : { description: item.description }),
      }));
      const chosen = await vscode.window.showQuickPick(quick, { ignoreFocusOut: true });
      return chosen?.id;
    },
    dispose: () => {
      for (const disposable of disposables) {
        disposable.dispose();
      }
    },
  };
};
