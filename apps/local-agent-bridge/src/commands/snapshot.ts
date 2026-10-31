import { realpath } from "node:fs/promises";
import path from "node:path";
import {
  type GitCommit,
  gitCommitSchema,
  parseContract,
  type SnapshotCreatePayload,
  type SnapshotCreateResult,
  snapshotCreatePayloadSchema,
  snapshotCreateResultSchema,
  snapshotRefFor,
} from "@codehaven/contracts";
import { GitRecoveryJournal } from "../git-recovery-journal.ts";
import {
  createGitRunner,
  type GitRunner,
  GitWorktreeError,
  resolveLaneWorktree,
} from "./worktree.ts";

export type SnapshotFailureCode =
  | "not_found"
  | "stale_base"
  | "missing_object"
  | "empty_snapshot"
  | "unsafe_ref"
  | "git_failed"
  | "recovery_required";

export class GitSnapshotError extends Error {
  readonly code: SnapshotFailureCode;

  constructor(code: SnapshotFailureCode) {
    super("the local Git snapshot could not be created");
    this.name = "GitSnapshotError";
    this.code = code;
  }
}

export interface SnapshotManagerOptions {
  readonly root: string;
  readonly runner?: GitRunner;
  readonly journal?: GitRecoveryJournal;
}

/**
 * The all-zero object id, which is how `update-ref` says "this ref must not
 * exist yet". Without it a second call silently moves a ref another lane may
 * already be holding.
 */
const ZERO_OID = "0".repeat(40);

const snapshotRef = (payload: SnapshotCreatePayload): string =>
  snapshotRefFor(payload.sessionId, payload.laneId, payload.snapshotId);

const branchFor = (sessionId: string, laneId: string): string => `codehaven/${sessionId}/${laneId}`;

/** Commit a lane worktree into an immutable, local-only snapshot ref. */
export class GitSnapshotManager {
  readonly #root: string;
  readonly #runner: GitRunner;
  readonly #journal: GitRecoveryJournal;

  constructor(options: SnapshotManagerOptions) {
    this.#root = path.resolve(options.root);
    this.#runner = options.runner ?? createGitRunner();
    this.#journal =
      options.journal ??
      new GitRecoveryJournal(path.join(this.#root, ".git", "codehaven", "recovery"));
  }

  async create(input: SnapshotCreatePayload): Promise<SnapshotCreateResult> {
    const payload = parseContract(snapshotCreatePayloadSchema, input);
    const root = await this.#repositoryRoot();
    const worktree = await this.#worktree(root, payload);
    await this.#requireCommit(worktree, payload.baseCommit);
    await this.#requireAncestor(worktree, payload.baseCommit);
    const ref = snapshotRef(payload);
    const existing = await this.#existingRef(root, ref);
    if (existing !== undefined) {
      // A retry with the same id and nothing new to commit is the same
      // snapshot. No key is stored: the ref is the record, and its tree plus a
      // clean worktree are the evidence. Uncommitted work is deliberately not
      // a retry — it has to reach the create-only `update-ref` below, which is
      // the single refusal and the one that also holds if this check is wrong.
      const unchanged =
        !(await this.#hasChanges(worktree)) && (await this.#headTree(worktree)) === existing.tree;
      if (unchanged) {
        return this.#result(payload, ref, existing.commit, existing.tree, existing.createdAt);
      }
    }
    await this.#requireChanges(worktree);
    const commit = await this.#commit(worktree, payload);
    const tree = await this.#treeOfCommit(worktree, commit);
    const createdAt = await this.#commitTime(worktree, commit);
    const updated = await this.#runner(["update-ref", ref, commit, ZERO_OID], root);
    if (updated.code !== 0) {
      if (existing !== undefined) throw new GitSnapshotError("unsafe_ref");
      await this.#recordRecovery(payload, worktree);
      throw new GitSnapshotError("recovery_required");
    }
    return this.#result(payload, ref, commit, tree, createdAt);
  }

  async #repositoryRoot(): Promise<string> {
    const result = await this.#runner(["rev-parse", "--show-toplevel"], this.#root);
    if (result.code !== 0 || result.stdout.trim() === "") throw new GitSnapshotError("not_found");
    try {
      const root = await realpath(result.stdout.trim());
      if (root !== (await realpath(this.#root))) throw new GitSnapshotError("not_found");
      return root;
    } catch (error) {
      if (error instanceof GitSnapshotError) throw error;
      throw new GitSnapshotError("not_found");
    }
  }

  async #worktree(root: string, payload: SnapshotCreatePayload): Promise<string> {
    try {
      return await resolveLaneWorktree(this.#runner, root, payload.sessionId, payload.laneId);
    } catch (error) {
      if (error instanceof GitWorktreeError && error.code === "git_failed") {
        throw new GitSnapshotError("git_failed");
      }
      throw new GitSnapshotError("not_found");
    }
  }

  async #requireCommit(worktree: string, baseCommit: GitCommit): Promise<void> {
    const object = await this.#runner(["cat-file", "-e", `${baseCommit}^{commit}`], worktree);
    if (object.code !== 0) throw new GitSnapshotError("missing_object");
  }

  /**
   * The check that makes `baseCommit` a fact rather than a claim.
   *
   * A caller who read `list()` passes the worktree's *current* head as the
   * base, because `list()` reports `baseCommit: entry.head`. That base is an
   * ancestor of everything the lane has committed since, so it would record a
   * base the snapshot never came from.
   */
  async #requireAncestor(worktree: string, baseCommit: GitCommit): Promise<void> {
    const ancestry = await this.#runner(
      ["merge-base", "--is-ancestor", baseCommit, "HEAD"],
      worktree,
    );
    if (ancestry.code === 1) throw new GitSnapshotError("stale_base");
    if (ancestry.code !== 0) throw new GitSnapshotError("git_failed");
  }

  async #requireChanges(worktree: string): Promise<void> {
    if (await this.#hasChanges(worktree)) return;
    // A snapshot that commits nothing is a metadata record claiming work that
    // does not exist, which is worse than an error.
    throw new GitSnapshotError("empty_snapshot");
  }

  async #hasChanges(worktree: string): Promise<boolean> {
    const status = await this.#runner(
      ["status", "--porcelain=v1", "--untracked-files=all"],
      worktree,
    );
    if (status.code !== 0) throw new GitSnapshotError("git_failed");
    if (status.stdout !== "") return true;
    const quiet = await this.#runner(["diff", "--quiet", "HEAD", "--"], worktree);
    if (quiet.code === 0) return false;
    if (quiet.code === 1) return true;
    throw new GitSnapshotError("git_failed");
  }

  async #commit(worktree: string, payload: SnapshotCreatePayload): Promise<GitCommit> {
    const added = await this.#runner(["add", "-A"], worktree);
    if (added.code !== 0) throw new GitSnapshotError("git_failed");
    // `--no-verify` is deliberate, not a lint bypass: a commit hook is
    // arbitrary code from the workspace, and the bridge does not execute
    // workspace code. The identity is fixed for the same reason — reading it
    // from the workspace config would let the workspace choose the author.
    const committed = await this.#runner(
      [
        "-c",
        "user.name=CodeHaven",
        "-c",
        "user.email=codehaven@localhost",
        "commit",
        "--no-verify",
        "-m",
        `codehaven snapshot ${payload.snapshotId}`,
      ],
      worktree,
    );
    if (committed.code !== 0) throw new GitSnapshotError("git_failed");
    const head = await this.#runner(["rev-parse", "HEAD"], worktree);
    const commit = head.stdout.trim();
    if (head.code !== 0 || !gitCommitSchema.safeParse(commit).success) {
      throw new GitSnapshotError("git_failed");
    }
    return commit as GitCommit;
  }

  async #headTree(worktree: string): Promise<string> {
    const tree = await this.#runner(["rev-parse", "HEAD^{tree}"], worktree);
    if (tree.code !== 0) throw new GitSnapshotError("git_failed");
    return tree.stdout.trim();
  }

  async #treeOfCommit(cwd: string, commit: GitCommit): Promise<GitCommit> {
    const tree = await this.#runner(["rev-parse", `${commit}^{tree}`], cwd);
    const value = tree.stdout.trim();
    if (tree.code !== 0 || !gitCommitSchema.safeParse(value).success) {
      throw new GitSnapshotError("git_failed");
    }
    return value as GitCommit;
  }

  /** The commit's own timestamp, so a retry reproduces the same metadata. */
  async #commitTime(cwd: string, commit: GitCommit): Promise<string> {
    const seconds = await this.#runner(["show", "-s", "--format=%ct", commit], cwd);
    const parsed = Number.parseInt(seconds.stdout.trim(), 10);
    if (seconds.code !== 0 || !Number.isInteger(parsed)) {
      throw new GitSnapshotError("git_failed");
    }
    return new Date(parsed * 1000).toISOString();
  }

  async #existingRef(
    root: string,
    ref: string,
  ): Promise<{ commit: GitCommit; tree: string; createdAt: string } | undefined> {
    const found = await this.#runner(["rev-parse", "--verify", "--quiet", ref], root);
    if (found.code !== 0) return undefined;
    const commit = found.stdout.trim();
    if (!gitCommitSchema.safeParse(commit).success) throw new GitSnapshotError("unsafe_ref");
    const typed = commit as GitCommit;
    return {
      commit: typed,
      tree: await this.#treeOfCommit(root, typed),
      createdAt: await this.#commitTime(root, typed),
    };
  }

  async #recordRecovery(payload: SnapshotCreatePayload, worktree: string): Promise<void> {
    // The commit exists on the lane branch but no ref names it; a retry would
    // find a clean worktree and refuse `empty_snapshot`, so the state is
    // written down instead of being lost.
    await this.#journal.record({
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      laneId: payload.laneId,
      branch: branchFor(payload.sessionId, payload.laneId),
      baseCommit: payload.baseCommit,
      localPath: worktree,
      operation: "create",
      stage: "verify",
      resultCode: "recovery_required",
    });
  }

  #result(
    payload: SnapshotCreatePayload,
    ref: string,
    commit: GitCommit,
    tree: GitCommit,
    createdAt: string,
  ): SnapshotCreateResult {
    return parseContract(snapshotCreateResultSchema, {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      laneId: payload.laneId,
      metadata: {
        snapshotId: payload.snapshotId,
        workspaceId: payload.workspaceId,
        sessionId: payload.sessionId,
        laneId: payload.laneId,
        baseCommit: payload.baseCommit,
        commit,
        tree,
        ref,
        authorId: payload.authorId,
        deviceId: payload.deviceId,
        idempotencyKey: payload.idempotencyKey,
        createdAt,
        state: "local",
        // A local snapshot has never left this machine: nobody has reviewed it
        // and it has not been applied anywhere.
        reviewedBy: null,
        appliedLaneId: null,
        appliedResult: null,
        // A local snapshot has not been applied at all, so there is no conflict
        // for anyone to have settled. Required-nullable rather than omitted, for
        // the same reason the three above are: an absent field would read as
        // "unknown" and this one is known.
        resolvedAt: null,
      },
      resultCode: "ok",
    });
  }
}

export const createGitSnapshotManager = (options: SnapshotManagerOptions): GitSnapshotManager =>
  new GitSnapshotManager(options);
