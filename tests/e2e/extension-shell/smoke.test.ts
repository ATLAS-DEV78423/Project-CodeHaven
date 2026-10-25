import { homedir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { runTests } from "@vscode/test-electron";
import { createMultiRootWorkspace, createSingleFolderWorkspace } from "./fixtures.ts";

const extensionDevelopmentPath = path.resolve(
  import.meta.dirname,
  "../../../apps/desktop-extension",
);
const extensionTestsPath = path.join(import.meta.dirname, "run.cjs");

type LaunchOptions = {
  /** The folder or .code-workspace to open; omitted for an empty window. */
  workspacePath?: string;
  expectFolders: number;
  /** Arguments a state needs beyond a positional path. */
  extraArgs?: readonly string[];
  scenario?: "activation" | "offline";
};

/** Launch one editor for one state, and let run.cjs assert inside it. */
const launch = async ({
  workspacePath,
  expectFolders,
  extraArgs = [],
  scenario = "activation",
}: LaunchOptions): Promise<void> => {
  await runTests({
    extensionDevelopmentPath,
    extensionTestsPath,
    launchArgs: [
      ...(workspacePath === undefined ? [] : [workspacePath]),
      ...extraArgs,
      // Load only the extension under test, and skip the first-run surfaces
      // that would otherwise sit in front of the workbench.
      "--disable-extensions",
      "--skip-welcome",
      "--skip-release-notes",
      "--no-sandbox",
    ],
    extensionTestsEnv: {
      CODEHAVEN_EXPECT_FOLDERS: String(expectFolders),
      CODEHAVEN_SCENARIO: scenario,
    },
    // 3.1.0 reads no environment variable for the download directory, so the
    // cache has to be named here for CI's actions/cache step to find it.
    cachePath: path.join(homedir(), ".vscode-test"),
  });
};

test("the extension activates in a normal workspace and registers its commands", async () => {
  await launch({ workspacePath: createSingleFolderWorkspace(), expectFolders: 1 });
});

test("the extension activates in an empty window", async () => {
  await launch({ expectFolders: 0 });
});

test("the extension activates in a multi-root workspace", async () => {
  const workspaceFile = createMultiRootWorkspace();
  // A .code-workspace path passed positionally may be opened as a *file*
  // rather than as a workspace, leaving the window with no folders at all.
  // --folder-uri is the difference between "open this file" and "open this
  // workspace": it goes through the path resolution that recognises the
  // workspace file and loads both of its folders.
  await launch({
    expectFolders: 2,
    extraArgs: ["--folder-uri", pathToFileURL(workspaceFile).href],
  });
});

test("the extension stays usable with no bridge running", async () => {
  await launch({
    workspacePath: createSingleFolderWorkspace(),
    expectFolders: 1,
    scenario: "offline",
  });
});
