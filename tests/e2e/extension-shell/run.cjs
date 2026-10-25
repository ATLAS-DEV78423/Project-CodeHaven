// Runs inside VS Code's extension host, so it must be CommonJS: VS Code loads
// this file with require(). Assertions use node:assert — the repository adds no
// test framework, and node --test cannot run inside the extension host.
const assert = require("node:assert/strict");
const vscode = require("vscode");

const EXTENSION_ID = "codehaven.desktop-extension";

const EXPECTED_COMMANDS = [
  "codehaven.connectBridge",
  "codehaven.disconnectBridge",
  "codehaven.signIn",
  "codehaven.openMissionControl",
];

async function run() {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `extension ${EXTENSION_ID} is not present in the workbench`);

  if (!extension.isActive) {
    await extension.activate();
  }
  assert.equal(extension.isActive, true, "activation did not complete");

  const registered = await vscode.commands.getCommands(true);
  for (const id of EXPECTED_COMMANDS) {
    assert.ok(registered.includes(id), `command ${id} is not registered`);
  }

  const expected = Number(process.env.CODEHAVEN_EXPECT_FOLDERS ?? "1");
  const folders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(
    folders.length,
    expected,
    `expected ${expected} workspace folder(s), saw ${folders.length}`,
  );

  if (process.env.CODEHAVEN_SCENARIO === "offline") {
    // No bridge is running in this harness, so this is the offline path.
    // Disconnecting must be a no-op rather than a crash, and the extension
    // must still be alive afterwards: offline leaves the editor usable.
    await vscode.commands.executeCommand("codehaven.disconnectBridge");
    assert.equal(extension.isActive, true, "the extension died on the offline path");
  }
}

module.exports = { run };
