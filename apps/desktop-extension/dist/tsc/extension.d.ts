import * as vscode from "vscode";
/**
 * The session file the shell reads when the user configures no path.
 *
 * The directory is per user, so two people on one machine never read each
 * other's bridge session.
 */
export declare function defaultSessionFilePath(): string;
/**
 * The extension entry point.
 *
 * Activation starts nothing: the shell paints the workspace and the idle
 * bridge, and the bridge connects only when the user asks for it.
 */
export declare function activate(context: vscode.ExtensionContext): void;
//# sourceMappingURL=extension.d.ts.map