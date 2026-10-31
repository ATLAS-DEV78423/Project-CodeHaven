import { realpath } from "node:fs/promises";
import path from "node:path";
import {
  type ApplyPayload,
  type ApplyResult,
  applyPayloadSchema,
  applyResultSchema,
  type GitCommit,
  type GitMergePreviewPayload,
  type GitMergePreviewResult,
  gitMergePreviewPayloadSchema,
  gitMergePreviewResultSchema,
  type LaneId,
  type LaneStatePayload,
  type LaneStateResult,
  laneStatePayloadSchema,
  laneStateResultSchema,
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

  /**
   * The two facts about a lane that only its worktree can answer.
   *
   * `--diff-filter=U` is the unmerged set — exactly what `git status` shows
   * under "Unmerged paths", which is what a person resolving the conflict will
   * see — and `-z` because a path may contain a newline, so a line split would
   * invent a file. `MERGE_HEAD` is the state itself rather than a record of one:
   * `merge --no-commit` writes it and a commit or `merge --abort` removes it.
   *
   * Both reads are of the worktree, so a failure is a real failure: the caller
   * gets an error rather than an empty answer that would read as "resolved".
   */
  async laneState(input: LaneStatePayload): Promise<LaneStateResult> {
    const payload = parseContract(laneStatePayloadSchema, input);
    const root = await this.#repositoryRoot();
    const target = await this.#target(root, payload.sessionId, payload.laneId);
    const diff = await this.#runner(["diff", "--name-only", "--diff-filter=U", "-z"], target);
    if (diff.code !== 0) throw new GitApplyError("git_failed");
    return parseContract(laneStateResultSchema, {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      laneId: payload.laneId,
      conflictedPaths: diff.stdout.split("\0").filter((entry) => entry !== ""),
      // Reused rather than re-read: `rev-parse --verify` answers 1 for "no
      // merge" and anything else non-zero for "could not ask", and reporting
      // the second as `false` would tell a person their merge is gone.
      mergePending: await this.#mergeInProgress(target),
    });
  }

  /**
   * Computes the merge without performing it.
   *
   * `merge-tree --write-tree` merges in the object store and writes a tree object,
   * touching neither the index nor the working tree, so a preview cannot leave a
   * lane mid-merge. That property is the reason this uses plumbing instead of
   * `git merge --no-commit`: a preview that can corrupt the thing it previews is
   * worse than no preview.
   *
   * `--merge-base` is given explicitly rather than letting git compute it, because
   * the snapshot records the base it was taken from and a preview that merged
   * against a different base would disagree with the apply it is previewing.
   */
  async preview(input: GitMergePreviewPayload): Promise<GitMergePreviewResult> {
    const payload = parseContract(gitMergePreviewPayloadSchema, input);
    const root = await this.#repositoryRoot();
    // Only the target is resolved, for the same reason `apply` resolves only
    // the target: the snapshot is a commit, so the source lane's worktree need
    // not exist for its work to be previewed.
    const target = await this.#target(root, payload.sessionId, payload.targetLaneId);
    const head = await this.#runner(["rev-parse", "HEAD"], target);
    if (head.code !== 0) throw new GitApplyError("git_failed");

    const status = await this.#runner(
      ["status", "--porcelain=v1", "--untracked-files=all"],
      target,
    );
    if (status.code !== 0) throw new GitApplyError("git_failed");
    const targetDirty = status.stdout !== "";

    // The same ancestry check `apply` runs, through the same method: a preview
    // that promised a merge apply then refused would be worse than no preview.
    // `apply` refuses the base as `stale_base`; here the refusal is an answer,
    // because nothing was going to be written either way.
    try {
      await this.#requireAncestor(target, payload.baseCommit, "HEAD");
      await this.#requireAncestor(target, payload.baseCommit, payload.snapshotCommit);
    } catch (error) {
      if (!(error instanceof GitApplyError) || error.code !== "stale_base") throw error;
      // A tree oid is required by the schema, and a sentinel would be a value a
      // caller could mistake for a merge. The target's own head tree is real,
      // readable, and says exactly what the stale preview is: no merge.
      const tree = await this.#runner(["rev-parse", "HEAD^{tree}"], target);
      if (tree.code !== 0) throw new GitApplyError("git_failed");
      return parseContract(gitMergePreviewResultSchema, {
        workspaceId: payload.workspaceId,
        sessionId: payload.sessionId,
        sourceLaneId: payload.sourceLaneId,
        targetLaneId: payload.targetLaneId,
        baseCommit: payload.baseCommit,
        snapshotCommit: payload.snapshotCommit,
        treeOid: tree.stdout.trim(),
        conflictedPaths: [],
        targetDirty,
        resultCode: "stale_base",
      });
    }

    const merged = await this.#runner(
      [
        "merge-tree",
        "--write-tree",
        "--name-only",
        "--no-messages",
        `--merge-base=${payload.baseCommit}`,
        head.stdout.trim(),
        payload.snapshotCommit,
      ],
      target,
    );
    // 0 = clean, 1 = conflicts; anything else is not a merge result at all.
    if (merged.code !== 0 && merged.code !== 1) throw new GitApplyError("git_failed");

    const [treeOid, ...paths] = merged.stdout.split("\n").filter((line) => line !== "");
    if (treeOid === undefined) throw new GitApplyError("git_failed");
    const conflictedPaths = paths.map((line) => line.trim()).filter((line) => line !== "");

    return parseContract(gitMergePreviewResultSchema, {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      sourceLaneId: payload.sourceLaneId,
      targetLaneId: payload.targetLaneId,
      baseCommit: payload.baseCommit,
      snapshotCommit: payload.snapshotCommit,
      treeOid: treeOid.trim(),
      conflictedPaths,
      targetDirty,
      // Derived from the paths rather than from the exit code: the schema
      // requires the two to agree, and deriving from the one the person sees
      // means they cannot disagree. A `--name-only` that printed nothing for a
      // conflicted merge would be a change in git, and this would then report
      // `clean` rather than throw on a lie.
      resultCode: conflictedPaths.length === 0 ? "clean" : "conflicted",
    });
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
    const ancestry = await this.#runner(["merge-base", "--is-ancestor", ancestor, descendant], cwd);
    if (ancestry.code === 1) throw new GitApplyError("stale_base");
    if (ancestry.code !== 0) throw new GitApplyError("git_failed");
  }

  /**
   * Whether the target worktree has a merge on disk.
   *
   * `rev-parse -q --verify MERGE_HEAD` exits 0 when a merge is in progress and
   * 1 when there is none; any other non-zero answer means Git could not be
   * asked, which is not the same as "no".
   */
  async #mergeInProgress(target: string): Promise<boolean> {
    const result = await this.#runner(["rev-parse", "-q", "--verify", "MERGE_HEAD"], target);
    if (result.code === 0) return true;
    if (result.code === 1) return false;
    throw new GitApplyError("git_failed");
  }

  /**
   * A dirty target is refused, and the reason decides the code.
   *
   * A record names a MERGE, not dirt. It is written before `merge --no-commit`
   * and removed when the merge settles, so a record whose merge is no longer on
   * disk is stale — a process died before the merge ran, or a person resolved
   * the conflict or aborted it — and it is removed rather than trusted.
   * `recovery_required` sends a person to repair a repository, so it is
   * answered only while a merge actually exists for this target. An unfinished
   * record whose merge IS on disk means the target is mid-merge and only a
   * person can finish it. Dirt with no merge on disk is the caller's own
   * uncommitted work, and `dirty_target` says so — merging over it would
   * discard work nobody asked to discard.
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
    const record = await this.#journal.findApply(scope);
    const merging = record !== undefined && (await this.#mergeInProgress(target));
    if (record !== undefined && !merging) {
      // Stale: it names a merge that is not on disk, so the next merge is safe.
      await this.#journal.remove(record);
    }
    if (merging) throw new GitApplyError("recovery_required");
    if (status.stdout === "") return;
    throw new GitApplyError("dirty_target");
  }

  async #conflictedPaths(target: string): Promise<ApplyResult["conflictedPaths"]> {
    const result = await this.#runner(["diff", "--name-only", "--diff-filter=U", "-z"], target);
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
