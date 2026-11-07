import assert from "node:assert/strict";
import test from "node:test";
import type { BridgeWorkspace, WorkspaceId } from "@codehaven/contracts";
import type { BridgeClient } from "../../src/bridge-client/client.ts";
import { resolveBridgeWorkspace } from "../../src/session/bridge-workspace.ts";

/**
 * The one module that turns "the folder a person has open" into a bridge
 * workspace id.
 *
 * The bridge mints a fresh random id per `--workspace` root at start, and
 * those ids — never the API's tenant workspace id — are the only ids it
 * accepts. Every case below therefore asserts the chosen id is the id of the
 * root that matched, not merely that an id was chosen: handing back a
 * different approval is the same defect this module exists to close.
 */

const OUTER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as WorkspaceId;
const INNER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as WorkspaceId;
const UNCOVERED = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as WorkspaceId;

const workspace = (workspaceId: WorkspaceId, root: string): BridgeWorkspace => ({
  workspaceId,
  root,
});

/** A bridge that publishes exactly these roots. */
const bridgeWith = (
  workspaces: readonly BridgeWorkspace[],
): Pick<BridgeClient, "listWorkspaces"> => ({
  listWorkspaces: async () => [...workspaces],
});

/**
 * The case rule is the platform's own: Windows spells one root `C:\` from one
 * reader and `c:\` from another (VS Code and a `--workspace` argument do this
 * routinely), and the resolver must not refuse a folder the bridge genuinely
 * approved over a letter's case. POSIX has no such rule — `/a/B` and `/a/b`
 * are two directories — so each fixture is gated on the platform whose
 * filesystem it describes, and the skip names the property it cannot express
 * there (AGENTS.md §5.1).
 */
const onWin32 = process.platform === "win32";
const skipNotWin32 = onWin32
  ? false
  : "case-insensitive containment is the Windows filesystem's rule; on POSIX these Windows-shaped strings are ordinary case-sensitive paths";
const skipWin32 = onWin32
  ? "on win32 the platform's path module folds case, so it cannot treat /a/B and /a/b as the two directories POSIX has"
  : false;
/**
 * The drive-letter rule is Windows' own too, and it is the reason the
 * containment test has a second half: POSIX has no drives, so two
 * Windows-shaped strings there are ordinary names whose relative climbs out
 * with `..` — the `isAbsolute` half of the rule is never reached.
 */
const skipNoDrives = onWin32
  ? false
  : "a relative that comes back absolute is what a second drive yields; POSIX has no drive letters, so the same strings only produce a `..`";

test("a Windows folder whose case differs from the published root still resolves", {
  skip: skipNotWin32,
}, async () => {
  const choice = await resolveBridgeWorkspace(
    bridgeWith([workspace(INNER, "C:\\Users\\Stanley\\AppData\\Local\\Temp\\codehaven-ws")]),
    "c:\\users\\STANLEY\\AppData\\Local\\Temp\\codehaven-ws\\lane-abc",
  );

  assert.deepEqual(choice, { ok: true, workspaceId: INNER });
});

test("a nested Windows checkout takes the longest published root across case", {
  skip: skipNotWin32,
}, async () => {
  const choice = await resolveBridgeWorkspace(
    bridgeWith([workspace(OUTER, "C:\\repo"), workspace(INNER, "c:\\REPO\\project")]),
    "C:\\Repo\\project\\extensions",
  );

  // Longest-wins on real Windows paths, with every participant spelled in a
  // different case: the folder is inside both approvals, and the deeper root
  // is the one granted for this checkout.
  assert.deepEqual(choice, { ok: true, workspaceId: INNER });
});

test("a Windows folder on another drive than every published root is not covered", {
  skip: skipNoDrives,
}, async () => {
  // The half of the bridge's rule that a `..` test cannot see. Between drives
  // `path.relative` answers with an absolute path — `D:\repo\sub` — which
  // climbs out of nothing and so starts with no `..`: only the `isAbsolute`
  // test refuses it. The sibling-prefix case below is the `..` half, and no
  // other fixture in this file reaches this one, which is why deleting that
  // clause leaves every other test here green.
  const choice = await resolveBridgeWorkspace(
    bridgeWith([workspace(INNER, "C:\\repo")]),
    "D:\\repo\\sub",
  );

  assert.deepEqual(choice, { ok: false, reason: "no_matching_workspace" });
});

test("on POSIX a folder that differs from the root only in case is not covered", {
  skip: skipWin32,
}, async () => {
  const choice = await resolveBridgeWorkspace(
    bridgeWith([workspace(INNER, "/home/ada/Project")]),
    "/home/ada/project/lane",
  );

  // Case-folding here would approve the wrong root — a directory the bridge
  // never published — so on POSIX the resolver must stay case-sensitive.
  assert.deepEqual(choice, { ok: false, reason: "no_matching_workspace" });
});

test("a folder equal to one published root takes that root's id, not the other's", async () => {
  const choice = await resolveBridgeWorkspace(
    bridgeWith([workspace(UNCOVERED, "/home/ada/other"), workspace(INNER, "/home/ada/project")]),
    "/home/ada/project",
  );

  // Two roots are published and only one is equal to the folder: the answer is
  // the id of the covering root, and the unrelated published id is not it.
  assert.deepEqual(choice, { ok: true, workspaceId: INNER });
});

test("a folder inside one of two covering roots resolves to the longest root's id", async () => {
  const choice = await resolveBridgeWorkspace(
    bridgeWith([workspace(OUTER, "/home/ada"), workspace(INNER, "/home/ada/project")]),
    "/home/ada/project/extensions",
  );

  // A nested checkout carries two approvals; the more specific one is the
  // one that was granted for this folder, whichever order it was published in.
  assert.deepEqual(choice, { ok: true, workspaceId: INNER });
});

test("the longest root wins when it was published first", async () => {
  const choice = await resolveBridgeWorkspace(
    bridgeWith([workspace(INNER, "/home/ada/project"), workspace(OUTER, "/home/ada")]),
    "/home/ada/project",
  );

  assert.deepEqual(choice, { ok: true, workspaceId: INNER });
});

test("a folder covered by no root refuses with no_matching_workspace", async () => {
  // A sibling with a shared prefix is not inside the root: the relative
  // climbs out with `..`, or "/home/ada/project-two" would read as covered
  // by "/home/ada/project".
  const sibling = await resolveBridgeWorkspace(
    bridgeWith([workspace(INNER, "/home/ada/project")]),
    "/home/ada/project-two",
  );
  assert.deepEqual(sibling, { ok: false, reason: "no_matching_workspace" });

  // A bridge that is up but has no roots answers the same refusal: an empty
  // list is not a permission to pick from nothing.
  const nonePublished = await resolveBridgeWorkspace(bridgeWith([]), "/home/ada/project");
  assert.deepEqual(nonePublished, { ok: false, reason: "no_matching_workspace" });
});

test("no folder open refuses with no_folder_open, and the bridge is not asked", async () => {
  let asked = 0;
  const bridge = {
    listWorkspaces: async () => {
      asked += 1;
      return [workspace(INNER, "/home/ada/project")];
    },
  } satisfies Pick<BridgeClient, "listWorkspaces">;

  const choice = await resolveBridgeWorkspace(bridge, undefined);

  assert.deepEqual(choice, { ok: false, reason: "no_folder_open" });
  assert.equal(asked, 0);
});

test("a bridge that cannot answer is not a permission to guess", async () => {
  const bridge = {
    listWorkspaces: async () => {
      throw new Error("the bridge refused");
    },
  } satisfies Pick<BridgeClient, "listWorkspaces">;

  const choice = await resolveBridgeWorkspace(bridge, "/home/ada/project");

  assert.deepEqual(choice, { ok: false, reason: "no_matching_workspace" });
});
