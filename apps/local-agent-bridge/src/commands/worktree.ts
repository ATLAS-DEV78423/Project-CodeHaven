import { spawn } from "node:child_process";
import { lstat, mkdir, realpath } from "node:fs/promises";
import path from "node:path";
import {
  type GitDiffResult,
  gitCommitSchema,
  gitDiffPayloadSchema,
  type LaneWorktreeMetadata,
  type LocalWorktree,
  laneIdSchema,
  laneWorktreeMetadataSchema,
  parseContract,
  sessionIdSchema,
  type WorktreeCreatePayload,
  type WorktreeCreateResult,
  type WorktreeListResult,
  type WorktreeRemovePayload,
  type WorktreeRemoveResult,
  worktreeCreatePayloadSchema,
  worktreeListPayloadSchema,
  worktreeRemovePayloadSchema,
} from "@codehaven/contracts";
import { GitRecoveryJournal } from "../git-recovery-journal.ts";
import { diffLane, GitDiffError } from "./git.ts";

export interface GitCommandResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export type GitRunner = (args: readonly string[], cwd: string) => Promise<GitCommandResult>;

/** Run Git without a shell and with terminal prompting disabled. */
export const createGitRunner =
  (options: { onArguments?: (args: readonly string[]) => void } = {}): GitRunner =>
  (args, cwd) =>
    new Promise((resolve) => {
      options.onArguments?.(args);
      const child = spawn("git", [...args], {
        cwd,
        shell: false,
        env: { PATH: process.env.PATH ?? "", GIT_TERMINAL_PROMPT: "0" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.once("error", () => resolve({ code: null, stdout: "", stderr: "" }));
      child.once("close", (code) => resolve({ code, stdout, stderr }));
    });

type GitFailureCode =
  | "dirty"
  | "detached"
  | "missing_object"
  | "stale_base"
  | "unsafe_path"
  | "unsafe_branch"
  | "not_found"
  | "git_failed"
  | "recovery_required";

export class GitWorktreeError extends Error {
  readonly code: GitFailureCode;

  constructor(code: GitFailureCode) {
    super("the local Git operation could not be completed");
    this.name = "GitWorktreeError";
    this.code = code;
  }
}

type WorktreeInputIds = Pick<WorktreeCreatePayload, "workspaceId" | "sessionId" | "laneId">;

interface WorktreeManagerOptions {
  readonly root: string;
  readonly runner?: GitRunner;
  readonly journal?: GitRecoveryJournal;
  readonly managedDirectoryName?: string;
}

const isInside = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
};

/**
 * The one label one lane is known by, and the only place that spelling exists.
 *
 * `create` answers with this and `list` reconstructs it from the worktree's
 * directory name, which is the lane id — so it is the only form that survives a
 * bridge restart, and it is not caller data. Nothing else may derive a label.
 */
const managedLabel = (laneId: string): string => `lane-${laneId.slice(0, 12)}`;

const branchFor = (sessionId: string, laneId: string): string => `codehaven/${sessionId}/${laneId}`;

const DEFAULT_MANAGED_DIRECTORY = path.join(".git", "codehaven", "worktrees");

const parsePorcelain = (
  stdout: string,
): Map<string, { path: string; head: string; branch: string | null }> => {
  const result = new Map<string, { path: string; head: string; branch: string | null }>();
  let current: { path?: string; head?: string; branch: string | null } | undefined;
  const finish = (): void => {
    if (current?.path !== undefined && current.head !== undefined) {
      result.set(current.path, { path: current.path, head: current.head, branch: current.branch });
    }
    current = undefined;
  };
  for (const line of stdout.split("\n")) {
    if (line === "") {
      finish();
    } else if (line.startsWith("worktree ")) {
      finish();
      // Git prints the path in its own spelling (`C:/…` on Windows) while every
      // caller compares against `path.resolve` (`C:\…`). Normalise here, once,
      // so `list` and the lookup that `diff`/`remove` use agree on one key.
      current = { path: path.resolve(line.slice("worktree ".length)), branch: null };
    } else if (current !== undefined && line.startsWith("HEAD ")) {
      current.head = line.slice("HEAD ".length);
    } else if (current !== undefined && line.startsWith("branch refs/heads/")) {
      current.branch = line.slice("branch refs/heads/".length);
    }
  }
  finish();
  return result;
};

/**
 * The managed worktree for one lane, or a refusal.
 *
 * Exported so the snapshot manager performs the same lookup `diff` and `remove`
 * use: one branch check and one copy of `parsePorcelain`'s path normalisation.
 * A second copy would be the copy that drifts.
 */
export const resolveLaneWorktree = async (
  runner: GitRunner,
  root: string,
  sessionId: string,
  laneId: string,
  managedDirectoryName: string = DEFAULT_MANAGED_DIRECTORY,
): Promise<string> => {
  const managedRoot = path.resolve(root, managedDirectoryName);
  const target = path.resolve(managedRoot, sessionId, laneId);
  if (!isInside(root, target) || !isInside(managedRoot, target)) {
    throw new GitWorktreeError("unsafe_path");
  }
  const listed = await runner(["worktree", "list", "--porcelain"], root);
  if (listed.code !== 0) throw new GitWorktreeError("git_failed");
  if (parsePorcelain(listed.stdout).get(target)?.branch !== branchFor(sessionId, laneId)) {
    throw new GitWorktreeError("not_found");
  }
  return target;
};

export class GitWorktreeManager {
  readonly #root: string;
  readonly #runner: GitRunner;
  readonly #journal: GitRecoveryJournal;
  readonly #managedDirectoryName: string;

  constructor(options: WorktreeManagerOptions) {
    this.#root = path.resolve(options.root);
    this.#runner = options.runner ?? createGitRunner();
    this.#journal =
      options.journal ??
      new GitRecoveryJournal(path.join(this.#root, ".git", "codehaven", "recovery"));
    this.#managedDirectoryName = options.managedDirectoryName ?? DEFAULT_MANAGED_DIRECTORY;
  }

  async create(input: WorktreeCreatePayload): Promise<WorktreeCreateResult> {
    const payload = parseContract(worktreeCreatePayloadSchema, input);
    const root = await this.#repositoryRoot();
    const target = await this.#target(root, payload.sessionId, payload.laneId, true);
    await this.#preflight(root, payload.baseCommit);
    const branch = branchFor(payload.sessionId, payload.laneId);
    const expected = await this.#findWorktree(root, target);
    if (expected !== undefined) {
      if (expected.branch !== branch || expected.head !== payload.baseCommit) {
        throw new GitWorktreeError("unsafe_branch");
      }
      return this.#createdResult(payload, target, branch);
    }
    try {
      await lstat(target);
      throw new GitWorktreeError("unsafe_path");
    } catch (error) {
      if (error instanceof GitWorktreeError) throw error;
    }
    const branchRef = await this.#runner(
      ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
      root,
    );
    if (branchRef.code === 0) {
      throw new GitWorktreeError("unsafe_branch");
    }
    try {
      const args =
        branchRef.code === 0
          ? ["worktree", "add", target, branch]
          : ["worktree", "add", "-b", branch, target, payload.baseCommit];
      const added = await this.#runner(args, root);
      if (added.code !== 0) throw new GitWorktreeError("git_failed");
      const verified = await this.#verifyCreated(target, branch, payload.baseCommit);
      if (!verified) throw new GitWorktreeError("recovery_required");
    } catch (error) {
      await this.#record(
        payload,
        branch,
        payload.baseCommit,
        target,
        "worktree_add",
        error instanceof GitWorktreeError && error.code === "recovery_required"
          ? "recovery_required"
          : "git_failed",
      );
      throw new GitWorktreeError("recovery_required");
    }
    return this.#createdResult(payload, target, branch);
  }

  async list(input: { readonly workspaceId: string }): Promise<WorktreeListResult> {
    const payload = parseContract(worktreeListPayloadSchema, input);
    const root = await this.#repositoryRoot();
    const managedRoot = path.resolve(root, this.#managedDirectoryName);
    const result = await this.#runner(["worktree", "list", "--porcelain"], root);
    if (result.code !== 0) throw new GitWorktreeError("git_failed");
    const worktrees: LocalWorktree[] = [];
    for (const entry of parsePorcelain(result.stdout).values()) {
      if (!isInside(managedRoot, entry.path)) continue;
      const relative = path.relative(managedRoot, entry.path).split(path.sep);
      const sessionId = relative[0];
      const laneId = relative[1];
      if (relative.length !== 2 || sessionId === undefined || laneId === undefined) continue;
      if (!sessionIdSchema.safeParse(sessionId).success || !laneIdSchema.safeParse(laneId).success)
        continue;
      const expectedBranch = branchFor(sessionId, laneId);
      if (entry.branch !== expectedBranch || !gitCommitSchema.safeParse(entry.head).success)
        continue;
      if (await this.#hasSymlinkBetween(root, entry.path)) continue;
      const metadata = parseContract(laneWorktreeMetadataSchema, {
        label: managedLabel(laneId),
        branch: expectedBranch,
        baseCommit: entry.head,
        state: "ready",
      });
      worktrees.push({
        sessionId: sessionId as LocalWorktree["sessionId"],
        laneId: laneId as LocalWorktree["laneId"],
        metadata,
        path: entry.path,
      });
    }
    return { workspaceId: payload.workspaceId, worktrees };
  }

  async remove(input: WorktreeRemovePayload): Promise<WorktreeRemoveResult> {
    const payload = parseContract(worktreeRemovePayloadSchema, input);
    const root = await this.#repositoryRoot();
    const target = await this.#target(root, payload.sessionId, payload.laneId, false);
    const expected = await this.#findWorktree(root, target);
    if (
      expected === undefined ||
      expected.branch !== branchFor(payload.sessionId, payload.laneId)
    ) {
      throw new GitWorktreeError("not_found");
    }
    const status = await this.#runner(
      ["status", "--porcelain=v1", "--untracked-files=all"],
      target,
    );
    if (status.code !== 0) throw new GitWorktreeError("git_failed");
    if (status.stdout !== "") throw new GitWorktreeError("dirty");
    try {
      const removed = await this.#runner(["worktree", "remove", target], root);
      if (removed.code !== 0) throw new GitWorktreeError("recovery_required");
      let exists = true;
      try {
        await lstat(target);
      } catch {
        exists = false;
      }
      if (exists) throw new GitWorktreeError("recovery_required");
    } catch {
      await this.#record(
        payload,
        expected.branch,
        expected.head,
        target,
        "worktree_remove",
        "recovery_required",
      );
      throw new GitWorktreeError("recovery_required");
    }
    return {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      laneId: payload.laneId,
      resultCode: "ok",
    };
  }

  async diff(input: {
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly laneId: string;
    readonly baseCommit: string;
    readonly headCommit?: string | undefined;
  }): Promise<GitDiffResult> {
    const payload = parseContract(gitDiffPayloadSchema, input);
    const root = await this.#repositoryRoot();
    // A commit-to-commit diff reads no local state, so nothing is provisioned
    // and nothing is resolved: `#target` requires the directory to exist, which
    // is exactly what a snapshot may no longer have.
    const target =
      payload.headCommit === undefined
        ? await this.#ensureManagedWorktree(root, payload.sessionId, payload.laneId).then(() =>
            this.#target(root, payload.sessionId, payload.laneId, false),
          )
        : undefined;
    try {
      const lane = await diffLane({
        runner: this.#runner,
        root,
        ...(target === undefined ? {} : { worktree: target }),
        baseCommit: payload.baseCommit,
        ...(payload.headCommit === undefined ? {} : { headCommit: payload.headCommit }),
      });
      return {
        workspaceId: payload.workspaceId,
        sessionId: payload.sessionId,
        laneId: payload.laneId,
        baseCommit: payload.baseCommit,
        changedPaths: lane.changedPaths,
        fileCount: lane.fileCount,
        insertions: lane.insertions,
        deletions: lane.deletions,
        binaryFiles: lane.binaryFiles,
        resultCode: "ok",
      };
    } catch (error) {
      if (error instanceof GitDiffError) throw new GitWorktreeError(error.code);
      throw error;
    }
  }

  async #repositoryRoot(): Promise<string> {
    const result = await this.#runner(["rev-parse", "--show-toplevel"], this.#root);
    if (result.code !== 0 || result.stdout.trim() === "") throw new GitWorktreeError("not_found");
    try {
      const root = await realpath(result.stdout.trim());
      if (root !== (await realpath(this.#root))) throw new GitWorktreeError("unsafe_path");
      return root;
    } catch (error) {
      if (error instanceof GitWorktreeError) throw error;
      throw new GitWorktreeError("not_found");
    }
  }

  async #preflight(root: string, baseCommit: string): Promise<void> {
    const status = await this.#runner(["status", "--porcelain=v1", "--untracked-files=all"], root);
    if (status.code !== 0) throw new GitWorktreeError("git_failed");
    if (status.stdout !== "") throw new GitWorktreeError("dirty");
    const branch = await this.#runner(["symbolic-ref", "--short", "HEAD"], root);
    if (branch.code !== 0 || branch.stdout.trim() === "") throw new GitWorktreeError("detached");
    const head = await this.#runner(["rev-parse", "HEAD"], root);
    if (head.code !== 0 || !gitCommitSchema.safeParse(head.stdout.trim()).success)
      throw new GitWorktreeError("detached");
    const object = await this.#runner(["cat-file", "-e", `${baseCommit}^{commit}`], root);
    if (object.code !== 0) throw new GitWorktreeError("missing_object");
    if (head.stdout.trim() !== baseCommit) throw new GitWorktreeError("stale_base");
  }

  async #target(
    root: string,
    sessionId: string,
    laneId: string,
    createParents: boolean,
  ): Promise<string> {
    const managedRoot = path.resolve(root, this.#managedDirectoryName);
    const target = path.resolve(managedRoot, sessionId, laneId);
    if (!isInside(root, target) || !isInside(managedRoot, target))
      throw new GitWorktreeError("unsafe_path");
    if (createParents) {
      const relative = path.relative(root, path.dirname(target)).split(path.sep).filter(Boolean);
      let current = root;
      for (const segment of relative) {
        current = path.join(current, segment);
        try {
          const entry = await lstat(current);
          if (entry.isSymbolicLink() || !entry.isDirectory())
            throw new GitWorktreeError("unsafe_path");
        } catch (error) {
          if (error instanceof GitWorktreeError) throw error;
          await mkdir(current, { mode: 0o700 });
        }
      }
    }
    if (await this.#hasSymlinkBetween(root, target)) throw new GitWorktreeError("unsafe_path");
    try {
      const entry = await lstat(target);
      if (entry.isSymbolicLink() || !entry.isDirectory()) throw new GitWorktreeError("unsafe_path");
    } catch (error) {
      if (error instanceof GitWorktreeError) throw error;
      if (!createParents) throw new GitWorktreeError("not_found");
    }
    return target;
  }

  async #hasSymlinkBetween(root: string, target: string): Promise<boolean> {
    const relative = path.relative(root, target).split(path.sep).filter(Boolean);
    let current = root;
    for (const segment of relative) {
      current = path.join(current, segment);
      try {
        if ((await lstat(current)).isSymbolicLink()) return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async #findWorktree(
    root: string,
    target: string,
  ): Promise<{ head: string; branch: string | null } | undefined> {
    const result = await this.#runner(["worktree", "list", "--porcelain"], root);
    if (result.code !== 0) throw new GitWorktreeError("git_failed");
    return parsePorcelain(result.stdout).get(target);
  }

  async #verifyCreated(target: string, branch: string, baseCommit: string): Promise<boolean> {
    const realTarget = await realpath(target).catch(() => "");
    if (realTarget !== target) return false;
    const actualBranch = await this.#runner(["symbolic-ref", "--short", "HEAD"], target);
    const actualHead = await this.#runner(["rev-parse", "HEAD"], target);
    return (
      actualBranch.code === 0 &&
      actualHead.code === 0 &&
      actualBranch.stdout.trim() === branch &&
      actualHead.stdout.trim() === baseCommit
    );
  }

  async #ensureManagedWorktree(root: string, sessionId: string, laneId: string): Promise<void> {
    await resolveLaneWorktree(this.#runner, root, sessionId, laneId, this.#managedDirectoryName);
  }

  async #record(
    input: WorktreeInputIds,
    branch: string,
    baseCommit: string,
    localPath: string,
    stage: "worktree_add" | "worktree_remove",
    resultCode: "git_failed" | "recovery_required",
  ): Promise<void> {
    await this.#journal.record({
      ...input,
      branch,
      baseCommit,
      localPath,
      operation: stage === "worktree_add" ? "create" : "remove",
      stage,
      resultCode,
    });
  }

  #createdResult(
    input: WorktreeCreatePayload,
    target: string,
    branch: string,
  ): WorktreeCreateResult {
    // Derived, never echoed: this is the same `managedLabel` the post-hoc
    // `list` answers with, so the two ends of one lane agree without anyone
    // keeping them in agreement.
    const metadata: LaneWorktreeMetadata = parseContract(laneWorktreeMetadataSchema, {
      label: managedLabel(input.laneId),
      branch,
      baseCommit: input.baseCommit,
      state: "ready",
    });
    return {
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      laneId: input.laneId,
      metadata,
      path: target,
      resultCode: "ok",
    };
  }
}

export const createGitWorktreeManager = (options: WorktreeManagerOptions): GitWorktreeManager =>
  new GitWorktreeManager(options);
