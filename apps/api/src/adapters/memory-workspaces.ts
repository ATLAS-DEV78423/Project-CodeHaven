import type { UserId } from "@codehaven/contracts";
import type {
  StoredMembership,
  StoredWorkspace,
  WorkspacePort,
  WorkspaceSummary,
} from "../ports.ts";

/**
 * The in-memory reference implementation of `WorkspacePort`.
 *
 * It is the executable statement of the port contract, matching the style of
 * the other in-memory adapters: the tests import it instead of re-declaring a
 * store of their own, and a Postgres adapter is measured against it. Every
 * method is one synchronous step over one map — `createWorkspace` is an insert
 * keyed by `workspaceId`, `findWorkspace` is the indexed equality lookup — so
 * a create is visible to the very next read.
 *
 * `listWorkspacesForUser` is the in-memory twin of the `workspaces`-join-
 * `memberships` query the Postgres adapter runs, so it reads the same
 * membership map the read port uses — pass it the way `createMemoryTokenPort`
 * takes one, the way production wiring shares one membership store across
 * every port.
 */

/** A `WorkspacePort` backed by one map, plus the state tests assert against. */
export type MemoryWorkspacePort = WorkspacePort & {
  /** Live records, keyed by workspace id. */
  readonly workspaces: Map<string, StoredWorkspace>;
};

export const createMemoryWorkspacePort = (options?: {
  readonly memberships?: ReadonlyMap<string, StoredMembership>;
}): MemoryWorkspacePort => {
  const workspaces = new Map<string, StoredWorkspace>();

  const listWorkspacesForUser = async (userId: UserId): Promise<readonly WorkspaceSummary[]> => {
    const summaries: WorkspaceSummary[] = [];
    for (const membership of options?.memberships?.values() ?? []) {
      // A removed membership is not a workspace the user is in, and a
      // membership with no workspace row describes nothing to list.
      if (membership.userId !== userId || membership.removedAt !== undefined) {
        continue;
      }
      const workspace = workspaces.get(membership.workspaceId);
      if (workspace === undefined) {
        continue;
      }
      summaries.push({
        workspaceId: workspace.workspaceId,
        name: workspace.name,
        role: membership.role,
      });
    }
    // One deterministic order, so a client and a test see the same list.
    return summaries.sort((left, right) =>
      left.workspaceId < right.workspaceId ? -1 : left.workspaceId > right.workspaceId ? 1 : 0,
    );
  };

  return {
    workspaces,
    createWorkspace: async (workspace) => {
      workspaces.set(workspace.workspaceId, workspace);
    },
    findWorkspace: async (workspaceId) => workspaces.get(workspaceId),
    listWorkspacesForUser,
  };
};
