import { realpath } from "node:fs/promises";
import path from "node:path";
import {
  parseContract,
  type SnapshotFetchPayload,
  type SnapshotFetchResult,
  type SnapshotPushPayload,
  type SnapshotPushResult,
  snapshotFetchPayloadSchema,
  snapshotFetchResultSchema,
  snapshotPushPayloadSchema,
  snapshotPushResultSchema,
  snapshotRefFor,
} from "@codehaven/contracts";
import { createGitRunner, type GitRunner } from "./worktree.ts";

/**
 * Why a transport operation was refused.
 *
 * `stale_ref` is the one that matters: the ref already names a different
 * commit, so writing it would move somebody's snapshot. It is refused rather
 * than forced, and the local snapshot stays exactly where it was.
 */
export type TransportFailureCode = "not_found" | "missing_object" | "stale_ref" | "git_failed";

export class GitTransportError extends Error {
  readonly code: TransportFailureCode;

  constructor(code: TransportFailureCode) {
    super("the snapshot transport could not be completed");
    this.name = "GitTransportError";
    this.code = code;
  }
}

export interface TransportManagerOptions {
  readonly root: string;
  readonly runner?: GitRunner;
}

/**
 * Send and receive one snapshot ref over a remote the repository already has.
 *
 * WHAT TRAVELS
 *
 * A commit, its objects, and one ref under `refs/cosession/`. Nothing else: the
 * remote is a name the person configured, the ref is derived from the ids, and
 * neither a path nor a URL is ever read from a payload.
 *
 * WHY EVERY WRITE IS CREATE-ONLY
 *
 * A snapshot ref is immutable by construction. Both directions therefore read
 * the destination first and refuse a different commit there, instead of letting
 * Git's fast-forward rule decide — a ref that already names an ancestor would
 * otherwise be moved silently, which is the one thing the roadmap's stop
 * condition forbids. The lease on the push is the enforcement and the
 * `ls-remote` pre-check is the diagnosis: Git itself refuses a ref that appeared
 * after the read, and the pre-check turns the common case into `stale_ref`
 * rather than an opaque Git failure.
 */
export class GitTransportManager {
  readonly #root: string;
  readonly #runner: GitRunner;

  constructor(options: TransportManagerOptions) {
    this.#root = path.resolve(options.root);
    this.#runner = options.runner ?? createGitRunner();
  }

  async push(input: SnapshotPushPayload): Promise<SnapshotPushResult> {
    const payload = parseContract(snapshotPushPayloadSchema, input);
    const root = await this.#repositoryRoot();
    await this.#requireRemote(root, payload.remote);
    const ref = snapshotRefFor(payload.sessionId, payload.laneId, payload.snapshotId);

    const local = await this.#refAt(root, ref);
    if (local === undefined) throw new GitTransportError("missing_object");
    if (local !== payload.commit) throw new GitTransportError("stale_ref");

    const remote = await this.#remoteRefAt(root, payload.remote, ref);
    if (remote !== undefined && remote !== payload.commit) {
      throw new GitTransportError("stale_ref");
    }
    if (remote === undefined) {
      // The empty lease makes the push a compare-and-swap: Git refuses it if
      // the remote ref exists at all, so a writer that arrived between the
      // `ls-remote` and here cannot be fast-forwarded over.
      const pushed = await this.#runner(
        ["push", `--force-with-lease=${ref}:`, payload.remote, `${payload.commit}:${ref}`],
        root,
      );
      if (pushed.code !== 0) throw new GitTransportError("git_failed");
    }
    return parseContract(snapshotPushResultSchema, {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      laneId: payload.laneId,
      snapshotId: payload.snapshotId,
      ref,
      commit: payload.commit,
      remote: payload.remote,
      resultCode: "ok",
    });
  }

  async fetch(input: SnapshotFetchPayload): Promise<SnapshotFetchResult> {
    const payload = parseContract(snapshotFetchPayloadSchema, input);
    const root = await this.#repositoryRoot();
    await this.#requireRemote(root, payload.remote);
    const ref = snapshotRefFor(payload.sessionId, payload.laneId, payload.snapshotId);

    const remote = await this.#remoteRefAt(root, payload.remote, ref);
    if (remote === undefined) throw new GitTransportError("not_found");
    const local = await this.#refAt(root, ref);
    if (local !== undefined && local !== remote) throw new GitTransportError("stale_ref");

    if (local === undefined) {
      // `--no-tags` and no checkout: this moves one ref and the objects it
      // names, and never touches the working tree.
      const fetched = await this.#runner(
        ["fetch", "--no-tags", payload.remote, `${ref}:${ref}`],
        root,
      );
      if (fetched.code !== 0) throw new GitTransportError("git_failed");
    }
    const settled = await this.#refAt(root, ref);
    if (settled === undefined) throw new GitTransportError("git_failed");
    return parseContract(snapshotFetchResultSchema, {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      laneId: payload.laneId,
      snapshotId: payload.snapshotId,
      ref,
      commit: settled,
      remote: payload.remote,
      resultCode: "ok",
    });
  }

  async #repositoryRoot(): Promise<string> {
    const result = await this.#runner(["rev-parse", "--show-toplevel"], this.#root);
    if (result.code !== 0 || result.stdout.trim() === "") throw new GitTransportError("not_found");
    try {
      const root = await realpath(result.stdout.trim());
      if (root !== (await realpath(this.#root))) throw new GitTransportError("not_found");
      return root;
    } catch (error) {
      if (error instanceof GitTransportError) throw error;
      throw new GitTransportError("not_found");
    }
  }

  /** A remote is a name this repository answers for; nothing is invented. */
  async #requireRemote(root: string, remote: string): Promise<void> {
    const found = await this.#runner(["remote", "get-url", remote], root);
    if (found.code !== 0) throw new GitTransportError("not_found");
  }

  /** The commit a local ref names, or `undefined` when it does not exist. */
  async #refAt(root: string, ref: string): Promise<string | undefined> {
    const found = await this.#runner(["rev-parse", "--verify", "--quiet", ref], root);
    const commit = found.stdout.trim();
    return found.code === 0 && /^[0-9a-f]{40}$/.test(commit) ? commit : undefined;
  }

  /** The commit a ref names on the remote, or `undefined` when it has none. */
  async #remoteRefAt(root: string, remote: string, ref: string): Promise<string | undefined> {
    const listed = await this.#runner(["ls-remote", remote, ref], root);
    if (listed.code !== 0) throw new GitTransportError("git_failed");
    const line = listed.stdout.split("\n").find((entry) => entry.trim() !== "");
    const commit = line?.split("\t")[0]?.trim();
    return commit !== undefined && /^[0-9a-f]{40}$/.test(commit) ? commit : undefined;
  }
}

export const createGitTransportManager = (options: TransportManagerOptions): GitTransportManager =>
  new GitTransportManager(options);
