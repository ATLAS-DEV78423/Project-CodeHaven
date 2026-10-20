import * as os from "node:os";
import * as path from "node:path";
import { BRIDGE_SESSION_FILE_NAME, bridgeSessionDirectoryName } from "@codehaven/contracts";
import * as vscode from "vscode";
import { connectBridge } from "./bridge-client/client.ts";
import { activateShell } from "./shell/activate.ts";
import { createVsCodeHost } from "./shell/vscode-host.ts";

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
 * Activation starts nothing: the shell paints the workspace and the idle
 * bridge, and the bridge connects only when the user asks for it.
 */
export function activate(context: vscode.ExtensionContext): void {
  const configured = vscode.workspace
    .getConfiguration("codehaven")
    .get<string>("bridge.sessionFilePath", "");
  const sessionFilePath = configured || defaultSessionFilePath();
  const host = createVsCodeHost();
  const controller = activateShell(host, {
    sessionFilePath,
    connect: (filePath) => connectBridge({ sessionFilePath: filePath }),
  });
  // The shell goes first, so it stops painting before the editor objects it
  // painted on are disposed.
  context.subscriptions.push({ dispose: () => controller.dispose() }, host);
}
