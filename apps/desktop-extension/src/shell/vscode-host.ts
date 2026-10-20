import * as vscode from "vscode";
import { COMMAND_IDS } from "./commands.ts";
import type { ShellHost, ShellViewItem } from "./host.ts";
import { WARNING_COLOR } from "./model.ts";

/** The view the shell paints. */
const VIEW_ID = "codehaven.collaboration";

/** Where the status bar entry sits among the others. */
const STATUS_BAR_PRIORITY = 100;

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
 * Build the shell's host from the editor.
 *
 * The host owns the editor objects it creates — the tree view, the status bar
 * entry and the command registrations — and disposes them together, so an
 * extension that goes away leaves nothing behind.
 */
export const createVsCodeHost = (): VsCodeHost => {
  const disposables: vscode.Disposable[] = [];

  const tree = createTree();
  disposables.push({ dispose: () => tree.dispose() });

  const treeView = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: tree.provider });
  disposables.push(treeView);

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
    showInformation: (message) => {
      void vscode.window.showInformationMessage(message);
    },
    showWarning: (message) => {
      void vscode.window.showWarningMessage(message);
    },
    dispose: () => {
      for (const disposable of disposables) {
        disposable.dispose();
      }
    },
  };
};
