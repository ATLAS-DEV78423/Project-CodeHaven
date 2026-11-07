/// <reference types="node" />
import { createHash } from "node:crypto";
import type { Dirent, Stats } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { type IgnoreReason, ignoredDirectory, ignoredFile, MAX_INDEXED_FILES } from "./ignore.ts";
import { type PathRejection, repoRelativeOf } from "./paths.ts";

/**
 * The scan: a bounded walk that hashes what it may read and says what it did not.
 *
 * THREE PROPERTIES, EACH OF WHICH IS A DECISION
 *
 * **Bounded.** A repository is not a fixed size. `maxFiles` caps the walk, the
 * ignore policy caps what is read per file, and a scan that hits the cap returns
 * `truncated: true` rather than quietly indexing a prefix and calling it complete.
 * The caller decides what to do with a truncated scan; this function does not
 * decide for it.
 *
 * **Reported.** Every path the walk refused is in `skipped` with a reason. A scan
 * that silently omits files is indistinguishable from one that found nothing, and
 * the difference matters the first time a user asks why their file is not in the
 * index.
 *
 * **Symlink-free.** A symbolic link is not followed, ever. A link inside the
 * repository can point anywhere, and "anywhere" is exactly what the path boundary
 * exists to exclude — so the check happens on the entry type before any read,
 * rather than on the resolved path afterwards.
 *
 * WHAT IT DOES NOT DO
 *
 * It does not parse `.gitignore`, it does not decode text, and it does not extract
 * symbols. Ignoring is a closed list (`ignore.ts` says why); text handling is F3's
 * retrieval concern; and a scan that tried to understand the code would be a parser
 * with a parser's failure modes for no gain at this layer.
 */

/** One file the index holds: an identity, a hash, and when it was read. */
export type IndexedFile = {
  /** Repository-relative, forward slashes, validated by the contract's schema. */
  readonly path: string;
  readonly size: number;
  /** sha256 of the bytes, hex — the same shape a memory anchor carries. */
  readonly contentHash: string;
  /** The file's mtime, in milliseconds, as the filesystem reported it. */
  readonly modifiedAt: number;
};

/** One path the scan refused. */
export type ScanSkip = {
  readonly path: string;
  readonly reason: IgnoreReason | PathRejection;
};

export type ScanResult = {
  readonly files: readonly IndexedFile[];
  readonly skipped: readonly ScanSkip[];
  /** True when the walk stopped at `maxFiles` rather than at the end of the tree. */
  readonly truncated: boolean;
};

export type ScanOptions = {
  /** The checkout root. Everything the scan reads is under it. */
  readonly root: string;
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;
};

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/**
 * Walk `root` and hash every file the policy allows.
 *
 * Directories are visited in name order so two scans of an unchanged tree produce
 * the same list in the same order — which is what makes a diff between two scans
 * mean something.
 */
export const scanRepository = async (options: ScanOptions): Promise<ScanResult> => {
  const root = path.resolve(options.root);
  const maxFiles = options.maxFiles ?? MAX_INDEXED_FILES;
  const files: IndexedFile[] = [];
  const skipped: ScanSkip[] = [];
  let truncated = false;

  /** How many stat+read jobs run at once. Bounded so a huge repo does not open
   * a thousand files at the same time. */
  const BATCH = 16;

  /** Directories still to visit, as absolute paths. */
  const pending: string[] = [root];

  while (pending.length > 0) {
    const directory = pending.pop();
    if (directory === undefined) {
      break;
    }

    let entries: Dirent[];
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      // A directory that cannot be listed is reported, not fatal: permissions and
      // races are normal, and one unreadable directory must not fail the index.
      const relative = repoRelativeOf(root, directory);
      skipped.push({
        path: relative.ok ? relative.path : ".",
        reason: "not_a_regular_file",
      });
      continue;
    }

    const candidates: { readonly entry: Dirent; readonly absolute: string; readonly relativePath: string }[] =
      [];

    for (const entry of entries.sort((left, right) => compare(left.name, right.name))) {
      const absolute = path.join(directory, entry.name);
      const relative = repoRelativeOf(root, absolute);
      if (!relative.ok) {
        skipped.push({ path: entry.name, reason: relative.reason });
        continue;
      }

      if (entry.isDirectory()) {
        const reason = ignoredDirectory(entry.name);
        if (reason === undefined) {
          pending.push(absolute);
        } else {
          skipped.push({ path: relative.path, reason });
        }
        continue;
      }

      if (!entry.isFile()) {
        // Symlinks, sockets, fifos and devices. A symlink is the one that matters:
        // following it would let a link inside the checkout read outside it.
        skipped.push({ path: relative.path, reason: "not_a_regular_file" });
        continue;
      }

      candidates.push({ entry, absolute, relativePath: relative.path });
    }

    for (let start = 0; start < candidates.length; start += BATCH) {
      if (files.length >= maxFiles) {
        truncated = true;
        pending.length = 0;
        break;
      }
      const remaining = maxFiles - files.length;
      const batch = candidates.slice(start, start + Math.min(BATCH, remaining));
      const results = await Promise.all(
        batch.map(async ({ entry, absolute, relativePath }) => {
          let info: Stats;
          try {
            info = await stat(absolute);
          } catch {
            return { skip: { path: relativePath, reason: "not_a_regular_file" as const } };
          }

          const reason = ignoredFile({
            path: relativePath,
            name: entry.name,
            size: info.size,
            ...(options.maxFileBytes === undefined ? {} : { maxFileBytes: options.maxFileBytes }),
          });
          if (reason !== undefined) {
            return { skip: { path: relativePath, reason } };
          }

          let bytes: Buffer;
          try {
            bytes = await readFile(absolute);
          } catch {
            return { skip: { path: relativePath, reason: "not_a_regular_file" as const } };
          }

          return {
            file: {
              path: relativePath,
              size: bytes.byteLength,
              contentHash: sha256(bytes),
              modifiedAt: Math.trunc(info.mtimeMs),
            },
          };
        }),
      );
      for (const result of results) {
        if ("file" in result) files.push(result.file);
        else skipped.push(result.skip);
      }
      if (start + batch.length < candidates.length && files.length >= maxFiles) {
        truncated = true;
        pending.length = 0;
        break;
      }
    }
    if (truncated) break;
  }

  return {
    files: files.sort((left, right) => compare(left.path, right.path)),
    skipped: skipped.sort((left, right) => compare(left.path, right.path)),
    truncated,
  };
};
