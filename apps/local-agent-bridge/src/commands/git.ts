import { spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import {
  type GitCommit,
  type GitDiffResult,
  proposeRepositoryIdentity,
  type RawRepositoryRemote,
  type RepositoryIdentity,
  repoRelativePathSchema,
} from "@codehaven/contracts";
import type { GitRunner } from "./worktree.ts";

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

/**
 * Run one git command with an argument array; the shell is never used.
 *
 * The child is given `PATH` and `GIT_TERMINAL_PROMPT` and nothing else, the
 * same closed environment {@link createGitRunner} hands every other git call.
 * Spawning with no `env` would hand git the bridge's whole environment — every
 * `GIT_*` variable and every credential the person running the bridge has
 * exported — and `GIT_CONFIG_GLOBAL`/`GIT_CONFIG_COUNT` would then decide which
 * repository `git.status`/`git.identity` reads and what a config-injected alias
 * can make it run (AGENTS.md §5.3: a launch declares its whole environment).
 */
export const runGit = (args: string[], cwd: string): Promise<GitResult> =>
  new Promise((resolve) => {
    const child = spawn("git", args, {
      cwd,
      shell: false,
      env: { PATH: process.env.PATH ?? "", GIT_TERMINAL_PROMPT: "0" },
      stdio: ["ignore", "pipe", "ignore"],
    });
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
  // Git prints forward slashes on Windows; a client comparing this against its own
  // `path.resolve` would find two different roots for one repository. The four other
  // `--show-toplevel` readers here resolve before they compare or publish, and this is
  // the same rule.
  const repositoryRoot =
    toplevel.code === 0 && toplevel.stdout.trim() !== ""
      ? await realpath(toplevel.stdout.trim())
      : workspaceRoot;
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

/** `remote.<name>.url <value>`, the shape `git config --get-regexp` prints. */
const REMOTE_URL_LINE = /^remote\.(.+)\.url\s+(.+)$/;

const parseRemotes = (stdout: string): RawRepositoryRemote[] => {
  const remotes: RawRepositoryRemote[] = [];
  for (const line of stdout.split("\n")) {
    const match = REMOTE_URL_LINE.exec(line.trim());
    const name = match?.[1];
    const url = match?.[2];
    if (name !== undefined && url !== undefined) {
      remotes.push({ name, url });
    }
  }
  return remotes;
};

/**
 * The branch HEAD is on, or null when HEAD is detached.
 *
 * `rev-parse --abbrev-ref HEAD` answers `HEAD` both for a detached HEAD and for
 * a branch with no commits yet, so the two are told apart by asking for the
 * symbolic ref: an unborn branch still has one, a detached HEAD does not.
 */
const currentBranch = async (workspaceRoot: string): Promise<string | null> => {
  const abbrev = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], workspaceRoot);
  const name = abbrev.code === 0 ? abbrev.stdout.trim() : "";
  if (name !== "" && name !== "HEAD") {
    return name;
  }
  const symbolic = await runGit(["symbolic-ref", "--short", "HEAD"], workspaceRoot);
  const symbolicName = symbolic.code === 0 ? symbolic.stdout.trim() : "";
  return symbolicName === "" ? null : symbolicName;
};

/**
 * The repository identity proposal for an approved workspace.
 *
 * Reads metadata only — `git config` for remotes, `rev-parse` for HEAD — so
 * nothing here opens a packfile, let alone uploads one. The URLs are
 * canonicalized by `proposeRepositoryIdentity`, which is also what removes a
 * credential from an HTTPS remote: the raw value never leaves this function.
 *
 * The branch proposed is the one CHECKED OUT. The remote's own default branch
 * would need a network read, which this path must not do, and a person confirms
 * the proposal anyway — so the honest local answer beats a guess dressed up as
 * a fact.
 */
export const gitIdentity = async (workspaceRoot: string): Promise<RepositoryIdentity> => {
  const inside = await runGit(["rev-parse", "--is-inside-work-tree"], workspaceRoot);
  if (inside.code !== 0 || inside.stdout.trim() !== "true") {
    return proposeRepositoryIdentity({
      isRepository: false,
      remotes: [],
      branch: null,
      head: null,
    });
  }

  const [remoteConfig, branch, headResult] = await Promise.all([
    // Exits non-zero when no remote is configured, which is a state rather
    // than a failure: the proposal reports `no_remote`.
    runGit(["config", "--get-regexp", "^remote\\..*\\.url$"], workspaceRoot),
    currentBranch(workspaceRoot),
    runGit(["rev-parse", "HEAD"], workspaceRoot),
  ]);

  const head = headResult.code === 0 ? headResult.stdout.trim() : "";
  return proposeRepositoryIdentity({
    isRepository: true,
    remotes: remoteConfig.code === 0 ? parseRemotes(remoteConfig.stdout) : [],
    branch,
    head: /^[0-9a-f]{40}$/.test(head) ? head : null,
  });
};

/** Why a lane diff was refused. Both are states a caller can act on. */
export type DiffFailureCode = "missing_object" | "git_failed";

/**
 * A dedicated error rather than `GitWorktreeError`, because `worktree.ts`
 * imports this module: naming that class here would close an import cycle.
 * `GitWorktreeManager.diff` translates it back to the code it has always thrown.
 */
export class GitDiffError extends Error {
  readonly code: DiffFailureCode;

  constructor(code: DiffFailureCode) {
    super("the local Git diff could not be completed");
    this.name = "GitDiffError";
    this.code = code;
  }
}

export interface LaneDiffInput {
  readonly runner: GitRunner;
  /** The repository root. Every commit-to-commit command runs here, not in a worktree. */
  readonly root: string;
  /**
   * The lane worktree, read only when `headCommit` is absent.
   *
   * Optional because the commit target must be reachable when there is no
   * worktree left to name — a snapshot outlives the worktree it was taken from,
   * and a caller that had to invent a path would be asserting one exists.
   */
  readonly worktree?: string;
  readonly baseCommit: GitCommit;
  /** When present, diff `baseCommit..headCommit`; when absent, base against the worktree. */
  readonly headCommit?: GitCommit;
}

export interface LaneDiff {
  readonly changedPaths: GitDiffResult["changedPaths"];
  readonly fileCount: number;
  readonly insertions: number;
  readonly deletions: number;
  readonly binaryFiles: number;
  readonly headCommit: GitCommit | null;
}

/**
 * What one lane changes relative to its base: counts and repository-relative
 * paths, never patch text.
 *
 * One implementation serves two targets, and the target is the cwd. A commit
 * target runs at the repository root, because a published snapshot may have no
 * worktree left to run in — that is the whole reason the target exists. A
 * worktree target runs inside the worktree, because that is where the
 * uncommitted remainder of the lane lives.
 */
export const diffLane = async (input: LaneDiffInput): Promise<LaneDiff> => {
  const cwd = input.headCommit === undefined ? input.worktree : input.root;
  // A diff has exactly one target: two commits, or a worktree to read. A caller
  // that named neither has no diff to ask for, and guessing a directory here
  // would answer about the wrong repository.
  if (cwd === undefined) throw new GitDiffError("git_failed");
  const range =
    input.headCommit === undefined ? [input.baseCommit] : [input.baseCommit, input.headCommit];
  const object = await input.runner(["cat-file", "-e", `${input.baseCommit}^{commit}`], cwd);
  if (object.code !== 0) throw new GitDiffError("missing_object");
  // A commit target names two objects, and the head is the one a snapshot
  // carries: a published commit is absent from this machine far more often than
  // a base is. `git diff` answers an absent head with the same non-zero exit as
  // an unreadable repository, which would arrive as `git_failed` — the code
  // that means "the repository would not answer" — so the object is checked
  // here, where the absence still has its own name.
  if (input.headCommit !== undefined) {
    const head = await input.runner(["cat-file", "-e", `${input.headCommit}^{commit}`], cwd);
    if (head.code !== 0) throw new GitDiffError("missing_object");
  }
  const names = await input.runner(
    ["diff", "--name-only", "-z", "--no-renames", ...range, "--"],
    cwd,
  );
  const stats = await input.runner(["diff", "--numstat", "--no-renames", ...range, "--"], cwd);
  if (names.code !== 0 || stats.code !== 0) throw new GitDiffError("git_failed");
  const changedPaths = names.stdout.split("\0").filter((name) => name !== "");
  for (const changedPath of changedPaths) {
    // A path that leaves the repository is not a path this result can carry,
    // whichever target produced it.
    if (!repoRelativePathSchema.safeParse(changedPath).success) {
      throw new GitDiffError("git_failed");
    }
  }
  let insertions = 0;
  let deletions = 0;
  let binaryFiles = 0;
  for (const line of stats.stdout.split("\n").filter((value) => value !== "")) {
    const fields = line.split("\t");
    if (fields.length < 3) throw new GitDiffError("git_failed");
    if (fields[0] === "-" || fields[1] === "-") {
      binaryFiles += 1;
    } else {
      insertions += Number.parseInt(fields[0] ?? "", 10);
      deletions += Number.parseInt(fields[1] ?? "", 10);
    }
  }
  return {
    changedPaths: changedPaths as GitDiffResult["changedPaths"],
    fileCount: changedPaths.length,
    insertions,
    deletions,
    binaryFiles,
    headCommit: input.headCommit ?? null,
  };
};
