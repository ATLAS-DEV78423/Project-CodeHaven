import * as os from "node:os";
import * as path from "node:path";
import {
  BRIDGE_SESSION_FILE_NAME,
  bridgeSessionDirectoryPath,
  type ProviderId,
} from "@codehaven/contracts";
import * as vscode from "vscode";
import { connectBridge } from "./bridge-client/client.ts";
import { createApiClient } from "./session/api-client.ts";
import { DEFAULT_PROVIDER_ID } from "./session/providers.ts";
import { activateShell } from "./shell/activate.ts";
import { createVsCodeHost } from "./shell/vscode-host.ts";

/**
 * The session file the shell reads when the user configures no path.
 *
 * The directory is per user, so two people on one machine never read each other's bridge session,
 * and it sits in the root the platform restricts to this one. `bridgeSessionDirectoryPath` is the
 * same composition the bridge builds its own default from, so the writer and the reader cannot
 * drift — and it carries the same refusal, so the reader cannot fall back to a relative directory
 * that resolves against the editor's working directory.
 *
 * A refusal is this file's to report, not `activate()`'s to rethrow: an unusable machine is stated
 * as a warning and answers with no path, exactly as a malformed `codehaven.api.baseUrl` does. The
 * shell then says the bridge is unavailable when it is asked for it, and never reads a
 * `session.json` out of the working tree.
 */
export function defaultSessionFilePath(): string {
  let username = "user";
  try {
    username = os.userInfo().username;
  } catch {
    // A system without a passwd entry still gets a usable directory.
  }
  try {
    return path.join(
      bridgeSessionDirectoryPath({
        platform: process.platform,
        localAppData: process.env.LOCALAPPDATA,
        homeDirectory: os.homedir(),
        tempDirectory: os.tmpdir(),
        username,
      }),
      BRIDGE_SESSION_FILE_NAME,
    );
  } catch {
    // The rule refuses a machine with no root it restricts to this user, and a composition it cannot
    // make absolute; its message names no path, and neither does this one (AGENTS.md §5.3).
    void vscode.window.showWarningMessage(
      "This machine has no CodeHaven bridge session directory the platform restricts to this user, so the bridge is unavailable.",
    );
    return "";
  }
}

/**
 * The extension entry point.
 *
 * Activation starts nothing: the shell paints the workspace and the idle
 * bridge, and the bridge connects only when the user asks for it.
 */
export function activate(context: vscode.ExtensionContext): void {
  const configuration = vscode.workspace.getConfiguration("codehaven");
  const configured = configuration.get<string>("bridge.sessionFilePath", "");
  const sessionFilePath = configured || defaultSessionFilePath();
  /**
   * The provider a lane is started for.
   *
   * The setting is an enum in the manifest, and the shell falls back to the
   * default for anything else — a value the settings store accepted is not a
   * reason to refuse activation.
   */
  const providerId = configuration.get<ProviderId>("provider", DEFAULT_PROVIDER_ID);
  const transportRemote = configuration.get<string>("gitRemote", "origin");

  /**
   * The account, when this build is pointed at a server.
   *
   * An empty setting is the normal case for a build with no server, and a
   * malformed one is a configuration mistake rather than a crash: activation
   * continues without an account, and the sign-in command says why. Throwing here
   * would take the whole extension down over one setting.
   */
  const baseUrl = configuration.get<string>("api.baseUrl", "");
  let account: { readonly client: ReturnType<typeof createApiClient> } | undefined;
  if (baseUrl !== "") {
    try {
      account = { client: createApiClient({ baseUrl }) };
    } catch {
      void vscode.window.showWarningMessage(
        "codehaven.api.baseUrl is not an http(s) URL, so sign-in is unavailable.",
      );
    }
  }

  const host = createVsCodeHost(context);
  const controller = activateShell(host, {
    sessionFilePath,
    providerId,
    transportRemote,
    ...(account === undefined ? {} : { account }),
    connect: (filePath) => connectBridge({ sessionFilePath: filePath }),
  });
  // The shell goes first, so it stops painting before the editor objects it
  // painted on are disposed.
  context.subscriptions.push({ dispose: () => controller.dispose() }, host);
}
