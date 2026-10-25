/// <reference types="node" />
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, realpathSync } from "node:fs";
import path from "node:path";
import type { LocalWorkspaceState } from "./freshness.ts";

/**
 * The observed state of a checkout, produced by the package that consumes it.
 *
 * WHY THIS LIVES HERE AND NOT IN AN APP
 *
 * This module was written in `apps/local-agent-bridge`, where the memory
 * fabric's adapter wave expected it to be used. The context preview then needed
 * the same observation from `apps/desktop-extension`, which forced the call the
 * producer had deferred: borrow it across the app boundary (a relative import
 * between two deployables, with no precedent in this repository), ask the
 * bridge for it over IPC (the state carries one sha256 per tracked file, which
 * does not fit the 64 KiB bridge frame), or write a second producer (two
 * implementations of one fact drift).
 *
 * The answer is the one that keeps exactly one producer: the observation moves
 * to the package that owns both the type (`LocalWorkspaceState`) and its only
 * consumer (`createAnchorResolver`). An app that needs the state imports it
 * from here. A second producer is a defect, not a variant — recorded as
 * ADR-0007.
 *
 * The git runner below is private for the same reason `index-core`'s is: the
 * questions this module asks git are its own, and a shared runner would be a
 * package built for fifteen lines.
 */

/**
 * Why the workspace state could not be observed.
 *
 * A reason is a code, never a sentence: the consumer is the freshness
 * resolver, and it must be able to tell an unobservable workspace apart from
 * a clean one. `git_unavailable` means the git binary could not be run at
 * all, `not_a_repository` means there is no repository at the root, and
 * `no_commits` means the repository exists but HEAD is unborn.
 */
export type WorkspaceStateFailureReason = "git_unavailable" | "not_a_repository" | "no_commits";

/**
 * The observed state, or the reason there is none.
 *
 * A directory that is not a repository is a reportable outcome, not a crash:
 * "unobservable" and "clean" are different facts and the resolver needs both.
 */
export type WorkspaceStateOutcome =
  | { ok: true; state: LocalWorkspaceState }
  | { ok: false; reason: WorkspaceStateFailureReason };

/** One git command's exit code and stdout. A missing binary is code `null`. */
interface GitResult {
  code: number | null;
  stdout: string;
}

/** Run one git command with an argument array; the shell is never used. */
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
    child.once("error", () => resolve({ code: null, stdout: "" }));
    child.once("close", (code) => resolve({ code, stdout }));
  });

/** True when `candidate` is `root` itself or lies inside it. */
const isInside = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

/**
 * The repo-relative paths `git status --porcelain -z` reports as differing
 * from HEAD: modified, added, deleted, renamed, copied, unmerged, and
 * untracked-but-not-ignored. Ignored files are never reported by porcelain.
 *
 * A rename or copy entry carries its origin path in the next `-z` record, so
 * that record is consumed with the entry and both paths are reported: the
 * origin differs from HEAD by no longer existing.
 */
const parseChangedPaths = (raw: string): string[] => {
  const records = raw.split("\0").filter((record) => record !== "");
  const paths: string[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const entry = records[index];
    if (entry === undefined) {
      continue;
    }
    const status = entry.slice(0, 2);
    const target = entry.slice(3);
    if (status.includes("R") || status.includes("C")) {
      const origin = records[index + 1];
      index += 1;
      if (origin !== undefined) {
        paths.push(origin);
      }
    }
    paths.push(target);
  }
  return paths;
};

/**
 * The sha256 of one file, streamed in chunks, or null when it cannot be read.
 *
 * A file that vanished between the index listing and the read, a symlink
 * loop, or a permission error is an absence of proof, not a crash.
 */
const hashFile = async (absolutePath: string): Promise<string | null> => {
  const hash = createHash("sha256");
  try {
    const stream = createReadStream(absolutePath);
    for await (const chunk of stream) {
      hash.update(chunk);
    }
  } catch {
    return null;
  }
  return hash.digest("hex");
};

/**
 * The observed state of the worktree at `workspaceRoot`.
 *
 * The producer opens files and runs git, but nothing leaves the machine: the
 * hashes are the only facts it reports. Every tracked file is hashed by
 * content, which is O(worktree) and acceptable for a first slice; each path
 * is hashed at most once because `git ls-files` lists each index entry once.
 *
 * `baseCommit` is present only when the current branch has a configured
 * upstream, and is then the merge-base with it. No upstream means no value is
 * invented.
 *
 * `symbolHashes` is deliberately absent: symbol anchors resolve against a
 * symbol index this producer does not have, and an empty map would answer
 * "every symbol is missing" as if it were an observation. Absent is honest;
 * the resolver reports `symbol_missing` and doubts the memory.
 */
export const collectLocalWorkspaceState = async (
  workspaceRoot: string,
): Promise<WorkspaceStateOutcome> => {
  const toplevel = await runGit(["rev-parse", "--show-toplevel"], workspaceRoot);
  if (toplevel.code === null) {
    return { ok: false, reason: "git_unavailable" };
  }
  if (toplevel.code !== 0) {
    return { ok: false, reason: "not_a_repository" };
  }

  const head = await runGit(["rev-parse", "HEAD"], workspaceRoot);
  if (head.code === null) {
    return { ok: false, reason: "git_unavailable" };
  }
  const headCommit = head.stdout.trim();
  if (head.code !== 0 || headCommit === "") {
    return { ok: false, reason: "no_commits" };
  }

  // The merge-base with the upstream exists only when the branch tracks one;
  // an unconfigured upstream is absent, not an error.
  let baseCommit: string | undefined;
  const upstream = await runGit(
    ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
    workspaceRoot,
  );
  const upstreamRef = upstream.code === 0 ? upstream.stdout.trim() : "";
  if (upstreamRef !== "") {
    const mergeBase = await runGit(["merge-base", "HEAD", upstreamRef], workspaceRoot);
    const merged = mergeBase.code === 0 ? mergeBase.stdout.trim() : "";
    if (merged !== "") {
      baseCommit = merged;
    }
  }

  const listed = await runGit(["ls-files", "-z"], workspaceRoot);
  const tracked = listed.stdout.split("\0").filter((entry) => entry !== "");

  const status = await runGit(
    ["status", "--porcelain", "-z", "--untracked-files=all"],
    workspaceRoot,
  );
  const changedPaths = parseChangedPaths(status.stdout);

  // The workspace root is the read boundary: a tracked symlink that resolves
  // outside it is refused, never followed.
  let realRoot: string;
  try {
    realRoot = realpathSync(workspaceRoot);
  } catch {
    realRoot = path.resolve(workspaceRoot);
  }

  const fileHashes = new Map<string, string>();
  for (const relative of tracked) {
    const absolute = path.resolve(workspaceRoot, relative);
    let real: string;
    try {
      real = realpathSync(absolute);
    } catch {
      continue;
    }
    if (!isInside(realRoot, real)) {
      continue;
    }
    const digest = await hashFile(real);
    if (digest !== null) {
      fileHashes.set(relative, digest);
    }
  }

  return {
    ok: true,
    state: {
      headCommit,
      ...(baseCommit === undefined ? {} : { baseCommit }),
      fileHashes,
      changedPaths,
    },
  };
};
