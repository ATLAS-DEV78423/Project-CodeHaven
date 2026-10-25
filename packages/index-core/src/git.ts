/// <reference types="node" />
import { spawn } from "node:child_process";

/**
 * What the index asks git, and why it is an interface.
 *
 * Two questions, both cheap and both about *not working*:
 *
 *   `head`         what commit is checked out, so an unchanged commit can skip the
 *                  scan entirely
 *   `isClean`      whether the working tree matches it, because an unchanged HEAD
 *                  with a dirty tree is a tree that changed anyway
 *   `changedBetween` which paths a commit range touched, so a caller can invalidate
 *                  exactly what moved instead of rescanning
 *
 * It is an interface rather than three functions because the index has to be
 * testable without a repository, and because the bridge may already have a git
 * runner it prefers. The implementation below is the default, not the only one.
 *
 * The shell is never used: every command is an argument array, so a path with a
 * space or a semicolon in it is a path and not a second command.
 */

export type GitPort = {
  /** The commit at HEAD, or `undefined` when this is not a repository. */
  readonly head: (root: string) => Promise<string | undefined>;
  /** Whether the working tree has no modified or untracked paths. */
  readonly isClean: (root: string) => Promise<boolean>;
  /**
   * The repository-relative paths that differ between two commits.
   *
   * `undefined` when the range cannot be read — an unknown commit, a shallow
   * clone, or a directory that is not a repository. A caller that gets `undefined`
   * must fall back to a scan rather than treat the range as empty: "I could not
   * ask" and "nothing changed" are different answers.
   */
  readonly changedBetween: (
    root: string,
    from: string,
    to: string,
  ) => Promise<readonly string[] | undefined>;
};

type GitResult = { readonly code: number | null; readonly stdout: string };

/** Run one git command with an argument array. Never throws. */
const runGit = (args: readonly string[], cwd: string): Promise<GitResult> =>
  new Promise((resolve) => {
    const child = spawn("git", [...args], {
      cwd,
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let stdout = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    // A missing binary is a failed command, not an exception: the index works in
    // a directory that has no git at all.
    child.once("error", () => resolve({ code: null, stdout: "" }));
    child.once("close", (code) => resolve({ code, stdout }));
  });

export const createGitPort = (): GitPort => ({
  head: async (root) => {
    const result = await runGit(["rev-parse", "HEAD"], root);
    const value = result.stdout.trim();
    return result.code === 0 && value !== "" ? value : undefined;
  },

  isClean: async (root) => {
    const result = await runGit(["status", "--porcelain"], root);
    // A directory that is not a repository is "not clean": the caller must scan
    // rather than skip, because there is no commit to compare against.
    if (result.code !== 0) {
      return false;
    }
    return result.stdout.trim() === "";
  },

  changedBetween: async (root, from, to) => {
    // `-z` because a path may contain a newline, and `--no-renames` because a
    // rename is a removal and an addition, which is what the index does with it.
    const result = await runGit(["diff", "--name-only", "-z", "--no-renames", from, to], root);
    if (result.code !== 0) {
      return undefined;
    }
    return result.stdout
      .split("\u0000")
      .filter((path) => path !== "")
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  },
});
