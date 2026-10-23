/** The repository state the bridge reports for an approved workspace. */
export interface GitStatus {
    repositoryRoot: string;
    branch: string | null;
    head: string | null;
}
/**
 * The repository state of `workspaceRoot`.
 *
 * A directory that is not a repository is not an error: it reports the
 * workspace root, no branch, and no head.
 */
export declare const gitStatus: (workspaceRoot: string) => Promise<GitStatus>;
//# sourceMappingURL=git.d.ts.map