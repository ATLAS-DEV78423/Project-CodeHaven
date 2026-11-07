import path from "node:path";
import type { BridgeWorkspace, WorkspaceId } from "@codehaven/contracts";
import type { BridgeClient } from "../bridge-client/client.ts";

/**
 * Resolve "the folder a person has open" to the bridge's own workspace id.
 *
 * WHY THIS MODULE EXISTS
 *
 * The bridge mints a fresh random id for each `--workspace` root at start
 * (`apps/local-agent-bridge/src/workspace.ts:45`), and both answers that
 * carry roots to the extension publish those ids: the handshake answer and
 * the `workspace.list` answer (`apps/local-agent-bridge/src/server.ts:560-576`),
 * which is what `BridgeClient.listWorkspaces()` requests
 * (`apps/desktop-extension/src/bridge-client/client.ts:427-430`). An id the
 * registry does not hold is accepted nowhere else: `approvedWorkspace`
 * answers undefined for it (`apps/local-agent-bridge/src/server.ts:452-453`),
 * `process.launch` refuses it as "the workspace is not approved"
 * (`server.ts:342-346`) and `resolveCwd` returns null
 * (`workspace.ts:65-69`). The API's tenant workspace id is a different value
 * from a different space, and a bridge call made with it is refused every
 * time. This is the mapping the `as WorkspaceId` cast at the lane-start call
 * site was standing where.
 *
 * WHAT IT NEVER DOES
 *
 * It returns an id and nothing else: a bridge-local absolute path must never
 * enter an API body, so no root crosses this boundary even as a detail of a
 * failure. And a bridge that cannot answer is a refusal, never a guess — the
 * choice is between the published approvals, and a caller that cannot read
 * them has no basis for picking one.
 */

/** The answer: the approved id for this folder, and which refusal it is not. */
export type BridgeWorkspaceChoice =
  | { readonly ok: true; readonly workspaceId: WorkspaceId }
  | { readonly ok: false; readonly reason: "no_folder_open" | "no_matching_workspace" };

/**
 * The published approval that covers the open folder, if any.
 *
 * Matching is `path.resolve` on both sides and then the bridge's own
 * containment test for a cwd (`apps/local-agent-bridge/src/workspace.ts:71-72`):
 * a `path.relative` that neither starts with `..` nor comes back absolute —
 * the folder is the root, or the folder is inside it. Compared through the
 * platform's own path module, that is case-insensitive where the filesystem
 * is (win32 folds a drive letter's case) and case-sensitive on POSIX, where
 * `/a/B` and `/a/b` are two directories and folding them would approve a
 * root the bridge never published. The longest matching root wins, so a
 * nested checkout picks the more specific approval rather than a shallower
 * one that happens to cover it.
 *
 * `folderPath` is what the host reports as the open folder; `undefined` is
 * "no folder is open", which is a different refusal from "the bridge approves
 * no workspace for it" — the person's fix differs, so the reason must too.
 */
export const resolveBridgeWorkspace = async (
  bridge: Pick<BridgeClient, "listWorkspaces">,
  folderPath: string | undefined,
): Promise<BridgeWorkspaceChoice> => {
  if (folderPath === undefined) {
    return { ok: false, reason: "no_folder_open" };
  }

  let published: BridgeWorkspace[];
  try {
    published = await bridge.listWorkspaces();
  } catch {
    // A bridge that cannot answer its own list is not a permission to guess
    // which approval its roots hold.
    return { ok: false, reason: "no_matching_workspace" };
  }

  const folder = path.resolve(folderPath);
  let chosen: { readonly workspaceId: WorkspaceId; readonly rootLength: number } | undefined;
  for (const workspace of published) {
    const root = path.resolve(workspace.root);
    // The bridge's rule, line for line: outside the root is a `..` or an
    // escape to an absolute relative; equal is inside (the relative is
    // empty), which neither test refuses.
    const relative = path.relative(root, folder);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      continue;
    }
    // Longest root wins: two published approvals can cover one folder, and
    // the more specific one is the one granted for this checkout.
    if (chosen === undefined || root.length > chosen.rootLength) {
      chosen = { workspaceId: workspace.workspaceId, rootLength: root.length };
    }
  }

  return chosen === undefined
    ? { ok: false, reason: "no_matching_workspace" }
    : { ok: true, workspaceId: chosen.workspaceId };
};
