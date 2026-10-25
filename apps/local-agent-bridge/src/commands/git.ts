import { spawn } from "node:child_process";
import {
  proposeRepositoryIdentity,
  type RawRepositoryRemote,
  type RepositoryIdentity,
} from "@codehaven/contracts";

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
export const runGit = (args: string[], cwd: string): Promise<GitResult> =>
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
