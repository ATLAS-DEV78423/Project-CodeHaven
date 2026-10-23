import { spawn } from "node:child_process";
/** Run one git command with an argument array; the shell is never used. */
const runGit = (args, cwd) => new Promise((resolve) => {
    const child = spawn("git", args, { cwd, shell: false, stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
        stdout += chunk;
    });
    child.once("error", () => resolve({ code: null, stdout: "" }));
    child.once("close", (code) => resolve({ code, stdout }));
});
/**
 * The repository state of `workspaceRoot`.
 *
 * A directory that is not a repository is not an error: it reports the
 * workspace root, no branch, and no head.
 */
export const gitStatus = async (workspaceRoot) => {
    const toplevel = await runGit(["rev-parse", "--show-toplevel"], workspaceRoot);
    const repositoryRoot = toplevel.code === 0 && toplevel.stdout.trim() !== "" ? toplevel.stdout.trim() : workspaceRoot;
    const branchResult = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], workspaceRoot);
    const headResult = await runGit(["rev-parse", "HEAD"], workspaceRoot);
    const branch = branchResult.code === 0 ? branchResult.stdout.trim() : "";
    const head = headResult.code === 0 ? headResult.stdout.trim() : "";
    return {
        repositoryRoot,
        branch: branch === "" ? null : branch,
        head: head === "" ? null : head,
    };
};
//# sourceMappingURL=git.js.map