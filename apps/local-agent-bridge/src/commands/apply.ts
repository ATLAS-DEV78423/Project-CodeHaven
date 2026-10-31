import { realpath } from "node:fs/promises";
import path from "node:path";
import {
  type ApplyPayload,
  type ApplyResult,
  applyPayloadSchema,
  applyResultSchema,
  type GitCommit,
  type LaneId,
  parseContract,
  repoRelativePathSchema,
  type SessionId,
  type WorkspaceId,
} from "@codehaven/contracts";
import { GitRecoveryJournal } from "../git-recovery-journal.ts";
import {
  createGitRunner,
  type GitRunner,
  GitWorktreeError,
  resolveLaneWorktree,
} from "./worktree.ts";

export type ApplyFailureCode =
  | "not_found"
  | "stale_base"
  | "missing_object"
  | "dirty_target"
  | "unsafe_path"
  | "git_failed"
  | "recovery_required";

export class GitApplyError extends Error {
  readonly code: ApplyFailureCode;

  constructor(code: ApplyFailureCode) {
    super("the local Git apply could not be completed");
    this.name = "GitApplyError";
    this.code = code;
  }
}

export interface ApplyManagerOptions {
  readonly root: string;
  readonly runner?: GitRunner;
  readonly journal?: GitRecoveryJournal;
}

const branchFor = (sessionId: string, laneId: string): string => `codehaven/${sessionId}/${laneId}`;

/**
 * Merge one lane's snapshot commit into another lane's worktree.
 *
 * Nothing is committed: `merge --no-commit` leaves the result staged for a
 * person to review, and a conflict leaves both sides in the file. An apply that
 * committed would move a branch on the strength of a merge nobody reviewed and
 * would leave a conflict with no person able to resolve it.
 */
export class GitApplyManager {
  readonly #root: string;
  readonly #runner: GitRunner;
  readonly #journal: GitRecoveryJournal;

  constructor(options: ApplyManagerOptions) {
    this.#root = path.resolve(options.root);
    this.#runner = options.runner ?? createGitRunner();
    this.#journal =
      options.journal ??
      new GitRecoveryJournal(path.join(this.#root, ".git", "codehaven", "recovery"));
  }

  async apply(input: ApplyPayload): Promise<ApplyResult> {
    const payload = parseContract(applyPayloadSchema, input);
    const root = await this.#repositoryRoot();
    // Only the target is resolved. The source lane's worktree is not read —
    // the snapshot is a commit, so a lane whose worktree was removed can still
    // have its work applied, and requiring one would refuse a valid apply.
    const target = await this.#target(root, payload.sessionId, payload.targetLaneId);
    await this.#requireCommit(target, payload.snapshotCommit);
    await this.#requireCommit(target, payload.baseCommit);
    // Both ancestry checks run before anything is written, so a refusal leaves
    // the target exactly as it was. If the base moved, Git would compute a
    // different merge than the one a reviewer saw, so it is refused rather
    // than attempted.
    await this.#requireAncestor(target, payload.baseCommit, "HEAD");
    await this.#requireAncestor(target, payload.baseCommit, payload.snapshotCommit);
    await this.#requireClean(target, {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      targetLaneId: payload.targetLaneId,
      snapshotCommit: payload.snapshotCommit,
    });

    // Written before the merge, removed when the merge settles cleanly: an
    // apply that dies mid-merge leaves the record behind, which is the whole
    // point of the journal. A conflicted apply is journalled as
    // `recovery_required` rather than a `conflicted` code, because the enum has
    // no such member and the two states are the same to a journal reader: both
    // mean a merge is on disk that only a person can finish.
    const record = await this.#journal.record({
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      // The source lane is the one whose work is being applied; the target is
      // named separately. `branch` and `localPath` describe the worktree the
      // merge touches, because that is where a person has to act.
      laneId: payload.sourceLaneId,
      targetLaneId: payload.targetLaneId,
      branch: branchFor(payload.sessionId, payload.targetLaneId),
      baseCommit: payload.baseCommit,
      snapshotCommit: payload.snapshotCommit,
      localPath: target,
      operation: "apply",
      stage: "apply_merge",
      resultCode: "recovery_required",
    });

    const merged = await this.#runner(
      [
        // `merge --no-commit` still validates the committer identity before it
        // writes the merge state, and the runner deliberately has no `HOME` and
        // reads no workspace config. The fixed identity is the same one the
        // snapshot commit uses; nothing is committed here, so it attributes no
        // work to anyone.
        "-c",
        "user.name=CodeHaven",
        "-c",
        "user.email=codehaven@localhost",
        "merge",
        "--no-ff",
        "--no-commit",
        payload.snapshotCommit,
      ],
      target,
    );
    if (merged.code === 0) {
      await this.#journal.remove(record);
      return this.#result(payload, "ok", []);
    }
    // Exit 1 is a conflict, and the conflict sides are the deliverable: no
    // `merge --abort` here. The record stays because the target is mid-merge.
    if (merged.code !== 1) throw new GitApplyError("recovery_required");
    const conflictedPaths = await this.#conflictedPaths(target);
    if (conflictedPaths.length === 0) throw new GitApplyError("recovery_required");
    return this.#result(payload, "conflicted", conflictedPaths);
  }

  async #repositoryRoot(): Promise<string> {
    const result = await this.#runner(["rev-parse", "--show-toplevel"], this.#root);
    if (result.code !== 0 || result.stdout.trim() === "") throw new GitApplyError("not_found");
    try {
      const root = await realpath(result.stdout.trim());
      if (root !== (await realpath(this.#root))) throw new GitApplyError("not_found");
      return root;
    } catch (error) {
      if (error instanceof GitApplyError) throw error;
      throw new GitApplyError("not_found");
    }
  }

  async #target(root: string, sessionId: string, laneId: string): Promise<string> {
    try {
      return await resolveLaneWorktree(this.#runner, root, sessionId, laneId);
    } catch (error) {
      if (error instanceof GitWorktreeError) {
        if (error.code === "unsafe_path") throw new GitApplyError("unsafe_path");
        if (error.code === "git_failed") throw new GitApplyError("git_failed");
      }
      throw new GitApplyError("not_found");
    }
  }

  async #requireCommit(cwd: string, commit: GitCommit): Promise<void> {
    const object = await this.#runner(["cat-file", "-e", `${commit}^{commit}`], cwd);
    if (object.code !== 0) throw new GitApplyError("missing_object");
  }

  /**
   * `merge-base --is-ancestor` answers 1 for "no" and anything else non-zero
   * for "could not ask", and the two are not the same refusal.
   */
  async #requireAncestor(cwd: string, ancestor: GitCommit, descendant: string): Promise<void> {
    const ancestry = await this.#runner(
      ["merge-base", "--is-ancestor", ancestor, descendant],
      cwd,
    );
    if (ancestry.code === 1) throw new GitApplyError("stale_base");
    if (ancestry.code !== 0) throw new GitApplyError("git_failed");
  }

  /**
   * A dirty target is refused, and the reason decides the code.
   *
   * An unfinished record for THIS snapshot means an earlier process died
   * between `merge --no-commit` and its cleanup: the target is mid-merge and
   * only a person can finish it. `recovery_required` says that, and the surface
   * can offer resolve/repair. A dirty target with no such record is the
   * caller's own uncommitted work, and `dirty_target` says that instead —
   * merging over it would discard work nobody asked to discard.
   */
  async #requireClean(
    target: string,
    scope: {
      readonly workspaceId: WorkspaceId;
      readonly sessionId: SessionId;
      readonly targetLaneId: LaneId;
      readonly snapshotCommit: GitCommit;
    },
  ): Promise<void> {
    const status = await this.#runner(
      ["status", "--porcelain=v1", "--untracked-files=all"],
      target,
    );
    if (status.code !== 0) throw new GitApplyError("git_failed");
    if (status.stdout === "") return;
    const record = await this.#journal.findApply(scope);
    throw new GitApplyError(record === undefined ? "dirty_target" : "recovery_required");
  }

  async #conflictedPaths(target: string): Promise<ApplyResult["conflictedPaths"]> {
    const result = await this.#runner(
      ["diff", "--name-only", "--diff-filter=U", "-z"],
      target,
    );
    if (result.code !== 0) throw new GitApplyError("recovery_required");
    const paths = result.stdout.split("\0").filter((value) => value !== "");
    for (const conflictedPath of paths) {
      // A conflict this result cannot name is one a person cannot be sent to,
      // and the merge has already happened, so the record stays.
      if (!repoRelativePathSchema.safeParse(conflictedPath).success) {
        throw new GitApplyError("recovery_required");
      }
    }
    return paths as ApplyResult["conflictedPaths"];
  }

  #result(
    payload: ApplyPayload,
    resultCode: ApplyResult["resultCode"],
    conflictedPaths: ApplyResult["conflictedPaths"],
  ): ApplyResult {
    return parseContract(applyResultSchema, {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      sourceLaneId: payload.sourceLaneId,
      targetLaneId: payload.targetLaneId,
      baseCommit: payload.baseCommit,
      snapshotCommit: payload.snapshotCommit,
      conflictedPaths,
      resultCode,
    });
  }
}

export const createGitApplyManager = (options: ApplyManagerOptions): GitApplyManager =>
  new GitApplyManager(options);
