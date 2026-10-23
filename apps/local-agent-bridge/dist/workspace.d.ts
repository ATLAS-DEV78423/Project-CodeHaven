import { type BridgeWorkspace } from "@codehaven/contracts";
/** The approved workspaces, and the rule that keeps a cwd inside one of their roots. */
export declare class WorkspaceRegistry {
    #private;
    readonly workspaces: BridgeWorkspace[];
    constructor(roots: string[]);
    has(workspaceId: string): boolean;
    /**
     * The absolute cwd when it lies inside the workspace root, otherwise null.
     *
     * A relative cwd is resolved against the workspace root, not against the
     * bridge's working directory, so a request that names a subdirectory of the
     * workspace means that subdirectory. A cwd that leaves the root by `..` or
     * by an unrelated absolute path is rejected.
     */
    resolveCwd(workspaceId: string, cwd: string): string | null;
}
/** Build a registry over the given roots, one workspace id per root. */
export declare const createWorkspaceRegistry: (roots: string[]) => WorkspaceRegistry;
//# sourceMappingURL=workspace.d.ts.map