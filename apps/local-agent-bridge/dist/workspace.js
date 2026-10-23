import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";
import { BRIDGE_MAX_WORKSPACE_ROOT_LENGTH, BRIDGE_MAX_WORKSPACES, workspaceIdSchema, } from "@codehaven/contracts";
/** The approved workspaces, and the rule that keeps a cwd inside one of their roots. */
export class WorkspaceRegistry {
    workspaces;
    #roots;
    constructor(roots) {
        if (roots.length === 0) {
            throw new Error("at least one workspace root is required");
        }
        if (roots.length > BRIDGE_MAX_WORKSPACES) {
            // A list of workspaces that does not fit one frame cannot be reported.
            throw new Error("too many workspace roots");
        }
        const workspaces = [];
        const rootsById = new Map();
        for (const root of roots) {
            const resolved = path.resolve(root);
            if (resolved.length > BRIDGE_MAX_WORKSPACE_ROOT_LENGTH) {
                // A root this long does not fit the frame that carries it, and the
                // rejected value is never echoed.
                throw new Error(`a workspace root must be at most ${BRIDGE_MAX_WORKSPACE_ROOT_LENGTH} characters`);
            }
            let isDirectory;
            try {
                isDirectory = statSync(resolved).isDirectory();
            }
            catch {
                // The rejected value is never echoed: a path must not reach a log or a wire error.
                throw new Error("workspace root does not exist");
            }
            if (!isDirectory) {
                throw new Error("workspace root is not a directory");
            }
            const workspaceId = workspaceIdSchema.parse(randomUUID());
            workspaces.push({ workspaceId, root: resolved });
            rootsById.set(workspaceId, resolved);
        }
        this.workspaces = workspaces;
        this.#roots = rootsById;
    }
    has(workspaceId) {
        return this.#roots.has(workspaceId);
    }
    /**
     * The absolute cwd when it lies inside the workspace root, otherwise null.
     *
     * A relative cwd is resolved against the workspace root, not against the
     * bridge's working directory, so a request that names a subdirectory of the
     * workspace means that subdirectory. A cwd that leaves the root by `..` or
     * by an unrelated absolute path is rejected.
     */
    resolveCwd(workspaceId, cwd) {
        const root = this.#roots.get(workspaceId);
        if (root === undefined) {
            return null;
        }
        const resolved = path.resolve(root, cwd);
        const relative = path.relative(root, resolved);
        if (relative.startsWith("..") || path.isAbsolute(relative)) {
            return null;
        }
        return resolved;
    }
}
/** Build a registry over the given roots, one workspace id per root. */
export const createWorkspaceRegistry = (roots) => new WorkspaceRegistry(roots);
//# sourceMappingURL=workspace.js.map