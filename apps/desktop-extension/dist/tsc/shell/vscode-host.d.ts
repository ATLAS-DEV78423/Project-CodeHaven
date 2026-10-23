import type { ShellHost } from "./host.ts";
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
 * Build the shell's host from the editor.
 *
 * The host owns the editor objects it creates — the tree view, the status bar
 * entry and the command registrations — and disposes them together, so an
 * extension that goes away leaves nothing behind.
 */
export declare const createVsCodeHost: () => VsCodeHost;
//# sourceMappingURL=vscode-host.d.ts.map