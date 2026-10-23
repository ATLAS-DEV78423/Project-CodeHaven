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
export declare const WARNING_COLOR = "statusBarItem.warningForeground";
/**
 * Derive the shell state from the editor's state.
 *
 * The folders arrive as paths, so the label names the folder and the detail
 * names where it is.
 */
export declare const deriveShellState: (input: {
    workspaceFolders: readonly string[];
    isTrusted: boolean;
    bridge: BridgeStatus;
    bridgeDetail?: string;
}) => ShellState;
/**
 * The rows of the collaboration view.
 *
 * Every row names the state and, through its description, what to do next.
 */
export declare const shellViewItems: (state: ShellState) => ShellViewItem[];
/**
 * The status bar presentation.
 *
 * An untrusted workspace warns even when the bridge is fine, because the
 * local actions are what the trust gates.
 */
export declare const statusBarPresentation: (state: ShellState) => StatusBarPresentation;
//# sourceMappingURL=model.d.ts.map