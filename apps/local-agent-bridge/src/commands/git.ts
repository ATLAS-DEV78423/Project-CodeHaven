import { spawn } from "node:child_process";

/** The repository state the bridge reports for an approved workspace. */
export interface GitStatus {
  repositoryRoot: string;
  branch: string | null;
  head: string | null;
}

interface GitResult {
  code: number | null;
  stdout: string;
}

/** Run one git command with an argument array; the shell is never used. */
const runGit = (args: string[], cwd: string): Promise<GitResult> =>
  new Promise((resolve) => {
    const child = spawn("git", args, { cwd, shell: false, stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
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
export const gitStatus = async (workspaceRoot: string): Promise<GitStatus> => {
  const toplevel = await runGit(["rev-parse", "--show-toplevel"], workspaceRoot);
  const repositoryRoot =
    toplevel.code === 0 && toplevel.stdout.trim() !== "" ? toplevel.stdout.trim() : workspaceRoot;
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
