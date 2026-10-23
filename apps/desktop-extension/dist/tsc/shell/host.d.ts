import type { ShellViewItem, StatusBarPresentation } from "./model.ts";
export type { ShellViewItem, StatusBarPresentation };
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
    /** Registers a command the editor can run. */
    registerCommand(id: string, handler: () => void | Promise<void>): void;
    /** Paints the status bar. */
    setStatusBar(presentation: StatusBarPresentation): void;
    /** Paints the rows of the collaboration view. */
    setViewItems(items: readonly ShellViewItem[]): void;
    /** Shows an information message. */
    showInformation(message: string): void;
    /** Shows a warning message. */
    showWarning(message: string): void;
}
//# sourceMappingURL=host.d.ts.map