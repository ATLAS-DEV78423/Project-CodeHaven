import path from "node:path";
import { repoRelativePathSchema } from "@codehaven/contracts";

/**
 * Repository-relative paths, and the boundary that makes them safe.
 *
 * WHY THE BOUNDARY IS A FUNCTION AND NOT A CONVENTION
 *
 * The index reads files. Every read is a chance to read the wrong one, and the
 * wrong ones are not hypothetical: a `..` in a path, an absolute path handed in by
 * a caller, a symlink inside the repository that points at `/etc`, a Windows path
 * with a drive letter. Each of those is one bug away from shipping somebody's
 * private key into a cache.
 *
 * So the rule is one function, applied to every path the index produces or
 * accepts: resolve it, and refuse anything that does not land inside the root.
 * `repoRelativePathSchema` — the contract the memory anchors already use — then
 * refuses the shapes that survive resolution but still mean trouble (`..`
 * segments, a leading slash, backslashes).
 */

/** What the caller gets when a path is not usable: nothing, and no exception to catch. */
export type PathRejection = "outside_root" | "not_relative" | "empty" | "invalid_shape";

/**
 * A repository-relative path for an absolute one, or the reason there is none.
 *
 * The root is resolved first, so a caller that passes a path with a trailing slash,
 * a `..` of its own, or a different case on a case-insensitive filesystem still
 * gets an answer about the file rather than about the string.
 */
export const repoRelativeOf = (
  root: string,
  absolute: string,
):
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: PathRejection } => {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(absolute);
  const relative = path.relative(resolvedRoot, resolved);

  if (relative === "") {
    return { ok: false, reason: "empty" };
  }
  if (path.isAbsolute(relative) || relative.startsWith("..")) {
    return { ok: false, reason: "outside_root" };
  }

  // Windows separators become the forward slashes the contract requires. A
  // backslash reaching the schema is a rejection, and it is a rejection that
  // would look like a bug in the caller rather than in this function.
  const normalized = relative.split(path.sep).join("/");
  if (normalized.length === 0) {
    return { ok: false, reason: "empty" };
  }
  if (!repoRelativePathSchema.safeParse(normalized).success) {
    return { ok: false, reason: "invalid_shape" };
  }
  return { ok: true, path: normalized };
};

/**
 * The absolute path for a repository-relative one, or nothing.
 *
 * The inverse of `repoRelativeOf`, and it refuses for the same reasons: a caller
 * that hands in `../../etc/passwd` gets `undefined` rather than a path that
 * resolves outside the checkout.
 */
export const absolutePathOf = (root: string, relative: string): string | undefined => {
  if (!repoRelativePathSchema.safeParse(relative).success) {
    return undefined;
  }
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relative);
  const back = path.relative(resolvedRoot, resolved);
  if (back === "" || path.isAbsolute(back) || back.startsWith("..")) {
    return undefined;
  }
  return resolved;
};

/** Whether `relative` sits under `directory` — the check a directory walk needs. */
export const isUnder = (directory: string, relative: string): boolean =>
  relative === directory || relative.startsWith(`${directory}/`);
