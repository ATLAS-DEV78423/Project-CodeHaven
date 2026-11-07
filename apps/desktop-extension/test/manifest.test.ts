import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { COMMAND_IDS } from "../src/shell/commands.ts";

/** The package directory the manifest belongs to. */
const packageDirectory = path.resolve(import.meta.dirname, "..");

/** The manifest, as the editor reads it: the raw text and the parsed shape. */
const manifestText = readFileSync(path.join(packageDirectory, "package.json"), "utf8");

const manifest = JSON.parse(manifestText) as {
  name: string;
  publisher: string;
  main: string;
  type?: string;
  engines?: { vscode?: string };
  capabilities?: {
    untrustedWorkspaces?: {
      supported?: boolean;
      restrictedConfigurations?: string[];
    };
  };
  contributes?: {
    viewsContainers?: { activitybar?: Array<{ id: string }> };
    views?: Record<string, Array<{ id: string }>>;
    commands?: Array<{ command: string }>;
    configuration?: { properties?: Record<string, { type?: string }> };
  };
};

/** The contributed commands, in the order the manifest lists them. */
const contributedCommands = (): string[] =>
  (manifest.contributes?.commands ?? []).map((entry) => entry.command);

test("the manifest name is a valid VS Code extension name", () => {
  // vsce rejects a name outside this pattern, and a scoped npm name
  // (@scope/name) cannot be used as an extension id at all.
  assert.match(
    manifest.name,
    /^[a-z0-9][a-z0-9-]*$/,
    "the extension name must be lowercase alphanumeric with hyphens",
  );
});

test("the extension id is publisher.name", () => {
  assert.equal(`${manifest.publisher}.${manifest.name}`, "codehaven.desktop-extension");
});

test("the manifest points at the shipped bundle", () => {
  assert.equal(manifest.main, "./dist/extension.cjs");
});

test("the manifest names the editor it runs on", () => {
  assert.ok(manifest.engines?.vscode, "the manifest has no engines.vscode");
});

test("the entry point loads as CommonJS", () => {
  // The editor loads a ".js" entry point of a "type": "module" package with
  // import(), and the bundle's require("vscode") has no require in scope.
  assert.ok(
    manifest.main.endsWith(".cjs") || manifest.type !== "module",
    "the entry point must load as CommonJS",
  );
});

test("the manifest contributes exactly the shell's commands", () => {
  assert.deepEqual(contributedCommands().slice().sort(), Object.values(COMMAND_IDS).slice().sort());
});

test("the manifest pins the incoming snapshot verbs", () => {
  const commands = manifest.contributes?.commands ?? [];
  const expected = new Set([COMMAND_IDS.reviewSnapshot, COMMAND_IDS.applySnapshot]);
  assert.deepEqual(
    commands.filter((entry) =>
      expected.has(
        entry.command as
          | (typeof COMMAND_IDS)["reviewSnapshot"]
          | (typeof COMMAND_IDS)["applySnapshot"],
      ),
    ),
    [
      { command: COMMAND_IDS.reviewSnapshot, title: "Review Snapshot", icon: "$(eye)" },
      { command: COMMAND_IDS.applySnapshot, title: "Apply Snapshot", icon: "$(git-merge)" },
    ],
  );
});

test("the manifest contributes the four surface views", () => {
  const containers = manifest.contributes?.viewsContainers?.activitybar ?? [];
  assert.deepEqual(
    containers.map((entry) => entry.id),
    ["codehaven"],
  );

  // Every view is contributed, because each can be opened from the activity bar
  // without running its command. A view the host paints but the manifest does
  // not declare is a view that does not exist.
  const views = manifest.contributes?.views?.codehaven ?? [];
  assert.deepEqual(
    views.map((entry) => entry.id),
    [
      "codehaven.collaboration",
      "codehaven.missionControl",
      "codehaven.contextPreview",
      "codehaven.incomingChanges",
    ],
  );
});

test("the manifest contributes the bridge session file setting", () => {
  const property =
    manifest.contributes?.configuration?.properties?.["codehaven.bridge.sessionFilePath"];
  assert.ok(property !== undefined, "the manifest has no codehaven.bridge.sessionFilePath setting");
  assert.equal(property.type, "string");
});

test("the Git transport setting defaults to origin and accepts remote names", () => {
  const property = manifest.contributes?.configuration?.properties?.["codehaven.gitRemote"] as
    | { type?: string; default?: string; pattern?: string }
    | undefined;
  assert.deepEqual(property, {
    type: "string",
    default: "origin",
    pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$",
    description: "Git remote name used to push and fetch snapshots.",
  });
});

test("the manifest keeps the extension alive in an untrusted workspace", () => {
  // Without the capability the editor DISABLES the extension in a Restricted
  // Mode workspace: the extension host never loads it, so the whole refusal
  // path — the blocked row, the warning, the trust-grant reset — would be
  // dead code and the view would be blank.
  const untrusted = manifest.capabilities?.untrustedWorkspaces;
  assert.ok(untrusted !== undefined, "the manifest has no untrustedWorkspaces capability");
  assert.equal(untrusted.supported, true);

  // An untrusted workspace may not choose the bridge session file.
  assert.deepEqual(untrusted.restrictedConfigurations, ["codehaven.bridge.sessionFilePath"]);
});

test("every codicon in the manifest is a plain identifier", () => {
  const codicons = [...manifestText.matchAll(/\$\(([^)]*)\)/g)].map((match) => match[1] ?? "");

  assert.ok(codicons.length > 0, "the manifest uses no codicon");
  for (const codicon of codicons) {
    // A codicon reference is "$(name)". A path would be read as a file
    // relative to the extension, and the icon would not show at all.
    assert.match(
      codicon,
      /^[A-Za-z0-9_-]+$/,
      `the codicon "$${codicon}" is not a plain identifier`,
    );
  }
});
