import * as os from "node:os";
import * as path from "node:path";
import { BRIDGE_SESSION_FILE_NAME, bridgeSessionDirectoryName } from "@codehaven/contracts";
import * as vscode from "vscode";

/**
 * The session file the shell reads when the user configures no path.
 *
 * The directory is per user, so two people on one machine never read each
 * other's bridge session.
 */
export function defaultSessionFilePath(): string {
  let username = "user";
  try {
    username = os.userInfo().username;
  } catch {
    // A system without a passwd entry still gets a usable directory.
  }
  return path.join(os.tmpdir(), bridgeSessionDirectoryName(username), BRIDGE_SESSION_FILE_NAME);
}

/**
 * The extension entry point.
 *
 * The shell arrives with the next tasks: activation starts nothing, and the
 * editor must not see an error while the shell is not built yet.
 */
export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(vscode.Disposable.from());
}
