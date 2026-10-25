import { z } from "zod";

/**
 * The repository identity a workspace is linked to, derived locally.
 *
 * CP2.5's whole point: the identity comes from the participant's own checkout,
 * is shown to a person, and is only recorded after that person confirms it. No
 * repository content is read, uploaded, or compared server-side — the only
 * thing that crosses the boundary is a canonical URL, a branch name and a
 * commit sha.
 *
 * ## Why the normalizer lives here
 *
 * The bridge proposes the identity and the API compares it against what is
 * stored. Both need the same notion of "the same repository", so the rule has
 * exactly one implementation, in the package both of them already depend on.
 * A second copy in either app would drift, and a drifted normalizer means a
 * workspace silently linked to a repository nobody chose.
 *
 * ## Why the canonical form drops the scheme and the credentials
 *
 * `git@github.com:org/repo.git`, `https://github.com/org/repo.git` and
 * `ssh://git@github.com:22/org/repo` are the same repository, and a user who
 * cloned over SSH must be able to link a workspace another member cloned over
 * HTTPS. Keeping the scheme would make those three different identities.
 *
 * Dropping the userinfo is not cosmetic: an HTTPS remote can carry a personal
 * access token (`https://user:ghp_xxx@host/repo.git`), and a provider
 * credential must never reach the backend or a log. The canonical form has no
 * place to put one, so a credential cannot survive canonicalization even by
 * accident — which is why every producer canonicalizes before the value leaves
 * the machine rather than trusting each call site to remember.
 */

/** How many remotes one proposal may carry. */
export const REPOSITORY_MAX_REMOTES = 16;

/** Longest remote URL accepted, before canonicalization. */
export const REPOSITORY_MAX_URL_LENGTH = 2048;

/** Longest branch name accepted. */
export const REPOSITORY_MAX_BRANCH_LENGTH = 255;

/** The default port of each scheme we understand. */
const SCHEME_DEFAULT_PORT: Readonly<Record<string, number>> = {
  http: 80,
  https: 443,
  ssh: 22,
  git: 9418,
};

/**
 * The schemes a repository remote may use.
 *
 * Closed on purpose. A remote is a place git fetches from, and these are the
 * transports git itself speaks; anything else is a value we would be guessing
 * at, and a guess about identity is worse than a refusal.
 */
const SUPPORTED_SCHEMES: ReadonlySet<string> = new Set([
  ...Object.keys(SCHEME_DEFAULT_PORT),
  "file",
]);

/** `[user@]host:path`, the scp-like form git has used since before URLs. */
const SCP_LIKE = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/;

const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/;

const stripTrailingSlashes = (path: string): string => path.replace(/\/+$/, "");

/** `org/repo.git` and `org/repo/` are `org/repo`. */
const withoutGitSuffix = (path: string): string => {
  const slashed = stripTrailingSlashes(path.replace(/^\/+/, ""));
  const trimmed = slashed.endsWith(".git") ? slashed.slice(0, -4) : slashed;
  return stripTrailingSlashes(trimmed);
};

const safeDecode = (value: string): string | undefined => {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
};

/**
 * What a host may look like: dot-separated labels, optionally with a port.
 *
 * This is what stops a relative path from being read as a host. `../haven.git`
 * has no colon and no scheme, so without this check it reaches the canonical
 * `host/path` branch, takes `..` as the host and produces the identity
 * `../haven` — a repository that cannot exist. An empty label is the tell.
 */
const HOST =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*(?::\d{1,5})?$/;

/** `host/path`, lowercased host, no scheme, no userinfo, no `.git`. */
const canonicalHostPath = (host: string, rawPath: string): string | undefined => {
  const normalizedHost = host.trim().toLowerCase();
  if (!HOST.test(normalizedHost)) {
    return undefined;
  }
  const normalizedPath = withoutGitSuffix(rawPath);
  // A remote with a host and no path is not a repository; it names a server.
  if (normalizedPath === "") {
    return undefined;
  }
  return `${normalizedHost}/${normalizedPath}`;
};

/**
 * An absolute filesystem path, as `file:` plus a slash-normalized path.
 *
 * A team can legitimately share a bare repository on a mounted volume, so a
 * local path is an identity rather than an error. A RELATIVE path is refused:
 * it means something different from every working directory, so it cannot
 * identify anything.
 *
 * The leading slash is preserved. Stripping it — as the repository-path cleaner
 * does — would turn `/srv/git/haven` into `file:srv/git/haven`, which then
 * re-canonicalizes as a host named `file` and stops being idempotent.
 */
const canonicalFilePath = (value: string): string | undefined => {
  const slashed = value.replaceAll("\\", "/");
  const absolute = slashed.startsWith("/") || WINDOWS_DRIVE.test(slashed);
  if (!absolute) {
    return undefined;
  }
  const trimmed = stripTrailingSlashes(slashed);
  const withoutGit = trimmed.endsWith(".git") ? trimmed.slice(0, -4) : trimmed;
  const normalized = stripTrailingSlashes(withoutGit);
  if (normalized === "" || normalized === "/") {
    return undefined;
  }
  return `file:${normalized}`;
};

const canonicalFromUrl = (raw: string): string | undefined => {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }

  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  if (!SUPPORTED_SCHEMES.has(scheme)) {
    return undefined;
  }

  const decodedPath = safeDecode(parsed.pathname);
  if (decodedPath === undefined) {
    return undefined;
  }

  // `hostname` is already lowercased and has no userinfo: the URL parser puts
  // `user:token@` in `username`/`password`, and neither is ever read here.
  const host = parsed.hostname;
  const defaultPort = SCHEME_DEFAULT_PORT[scheme];
  const port = parsed.port === "" ? defaultPort : Number(parsed.port);

  if (port !== defaultPort) {
    // A non-default port identifies a different server, so it stays — and the
    // scheme stays with it, because `host:port/path` is exactly the shape the
    // scp form uses for `host:path`. Keeping the scheme is what makes the two
    // unambiguous instead of leaving a heuristic to decide.
    const path = withoutGitSuffix(decodedPath);
    return path === "" ? undefined : `${scheme}://${host}:${port}/${path}`;
  }

  // The default port is noise that would split one repository into two
  // identities, so it is folded away with the scheme.
  return canonicalHostPath(host, decodedPath);
};

/**
 * The canonical form of a git remote, or `undefined` when it cannot be read.
 *
 * Idempotent: canonicalizing a canonical value returns it unchanged, which is
 * what lets the wire schema assert that only canonical values travel.
 */
export const canonicalizeRemoteUrl = (raw: string): string | undefined => {
  const value = raw.trim();
  if (value === "" || value.length > REPOSITORY_MAX_URL_LENGTH) {
    return undefined;
  }

  // Checked before the `://` form so `file:///srv/x` and the canonical
  // `file:/srv/x` reach the same branch, and neither is read as scp-like.
  if (value.startsWith("file:")) {
    return canonicalFilePath(value.slice("file:".length));
  }

  if (value.includes("://")) {
    return canonicalFromUrl(value);
  }

  if (WINDOWS_DRIVE.test(value) || value.startsWith("/") || value.startsWith("\\\\")) {
    return canonicalFilePath(value);
  }

  const scp = SCP_LIKE.exec(value);
  if (scp !== null) {
    return canonicalHostPath(scp[1] ?? "", scp[2] ?? "");
  }

  // The canonical form itself: `host/path`. Recognising it is what makes this
  // function idempotent, and the wire schema depends on that — it accepts a
  // value only if canonicalizing it changes nothing.
  const slash = value.indexOf("/");
  if (slash > 0) {
    return canonicalHostPath(value.slice(0, slash), value.slice(slash + 1));
  }

  return undefined;
};

/**
 * A remote URL that is already canonical.
 *
 * The refine is not a formality: it is what stops a raw remote — and therefore
 * a credential-bearing one — from being accepted anywhere on the wire. A value
 * that fails to canonicalize is refused, so the only URLs in the system are
 * ones the normalizer produced.
 */
export const canonicalRemoteUrlSchema = z
  .string()
  .min(1)
  .max(REPOSITORY_MAX_URL_LENGTH)
  .refine((value) => canonicalizeRemoteUrl(value) === value, {
    message: "a remote URL must be the canonical form produced by canonicalizeRemoteUrl",
  });

export const repositoryBranchSchema = z
  .string()
  .min(1)
  .max(REPOSITORY_MAX_BRANCH_LENGTH)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, "a branch name must be a plain git ref name");

export const repositoryCommitSchema = z.string().regex(/^[0-9a-f]{40}$/);

export const repositoryRemoteSchema = z.strictObject({
  name: z.string().min(1).max(64),
  url: canonicalRemoteUrlSchema,
});

export type RepositoryRemote = z.infer<typeof repositoryRemoteSchema>;

/**
 * What the local checkout says about the repository, and whether it is enough
 * to link.
 *
 * Each state is the user's next action, which is why there is no separate
 * `nextAction` field to fall out of step with it:
 *
 * | state                | what the person has to do                    |
 * |----------------------|----------------------------------------------|
 * | `ready`              | confirm the identity shown                   |
 * | `no_repository`      | open a repository                            |
 * | `no_remote`          | add a remote                                 |
 * | `unsupported_remote` | replace the remote with one we can read      |
 * | `multiple_remotes`   | choose which remote identifies the workspace |
 * | `detached_head`      | check out a branch                           |
 *
 * The states are also ordered by that precedence: a checkout with no remote is
 * `no_remote` even if HEAD is detached too, because adding the remote is the
 * first thing that has to happen.
 */
export const repositoryIdentitySchema = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("ready"),
    remoteUrl: canonicalRemoteUrlSchema,
    /** The branch that would be recorded, confirmed by the person. */
    defaultBranch: repositoryBranchSchema,
    /** The commit the person was looking at. Null in a repository with no commits. */
    headCommit: repositoryCommitSchema.nullable(),
    /** Every distinct remote, so the person can pick another one instead. */
    remotes: z.array(repositoryRemoteSchema).min(1).max(REPOSITORY_MAX_REMOTES),
  }),
  z.strictObject({
    state: z.literal("detached_head"),
    // Nullable because a repository can be both detached and commit-less; the
    // bridge only reports this state when HEAD is not on a branch, and the
    // person's action is the same either way.
    headCommit: repositoryCommitSchema.nullable(),
    remotes: z.array(repositoryRemoteSchema).min(1).max(REPOSITORY_MAX_REMOTES),
  }),
  z.strictObject({
    state: z.literal("multiple_remotes"),
    remotes: z.array(repositoryRemoteSchema).min(2).max(REPOSITORY_MAX_REMOTES),
  }),
  z.strictObject({
    state: z.literal("unsupported_remote"),
    /** Names only: the URL that could not be read is exactly the one we must not forward. */
    remoteNames: z.array(z.string().min(1).max(64)).min(1).max(REPOSITORY_MAX_REMOTES),
  }),
  z.strictObject({
    state: z.literal("no_remote"),
  }),
  z.strictObject({
    state: z.literal("no_repository"),
  }),
]);

export type RepositoryIdentity = z.infer<typeof repositoryIdentitySchema>;

export type RepositoryIdentityState = RepositoryIdentity["state"];

/** One remote as git reported it, before canonicalization. */
export type RawRepositoryRemote = {
  readonly name: string;
  readonly url: string;
};

const REMOTE_NAME_ORIGIN = "origin";

/**
 * Turn what the checkout reports into the proposal a person confirms.
 *
 * Pure, and shared by the bridge that produces the proposal and the tests that
 * pin it — so "the same repository" means one thing everywhere.
 *
 * `origin` wins when several remotes exist. That is not a guess about which
 * repository the team means; it is the convention git itself uses, and the
 * proposal still carries every remote so the person can confirm a different
 * one. With no `origin` there is no convention to lean on, so the person is
 * asked instead of being handed the first entry in a list whose order is not
 * meaningful.
 */
export const proposeRepositoryIdentity = (input: {
  readonly isRepository: boolean;
  readonly remotes: readonly RawRepositoryRemote[];
  /** Null when HEAD is detached, or when the branch has no commits yet. */
  readonly branch: string | null;
  /** Null in a repository with no commits. */
  readonly head: string | null;
}): RepositoryIdentity => {
  if (!input.isRepository) {
    return { state: "no_repository" };
  }

  const canonical: RepositoryRemote[] = [];
  const unsupported: string[] = [];
  for (const remote of input.remotes) {
    const url = canonicalizeRemoteUrl(remote.url);
    if (url === undefined) {
      unsupported.push(remote.name);
      continue;
    }
    canonical.push({ name: remote.name, url });
  }

  if (unsupported.length > 0) {
    return { state: "unsupported_remote", remoteNames: unsupported };
  }

  // Two remotes pointing at the same repository are one identity, not two.
  // Within a bucket the `origin` name wins, so the list a person reads names
  // the repository the way git itself would.
  const distinct = new Map<string, RepositoryRemote[]>();
  for (const remote of canonical) {
    const bucket = distinct.get(remote.url);
    if (bucket === undefined) {
      distinct.set(remote.url, [remote]);
    } else {
      bucket.push(remote);
    }
  }

  if (distinct.size === 0) {
    return { state: "no_remote" };
  }

  const remotes = [...distinct.values()]
    .map(
      (bucket) =>
        bucket.find((remote) => remote.name.toLowerCase() === REMOTE_NAME_ORIGIN) ??
        (bucket[0] as RepositoryRemote),
    )
    .sort((left, right) => left.name.localeCompare(right.name));

  const origin = remotes.find((remote) => remote.name.toLowerCase() === REMOTE_NAME_ORIGIN);

  if (remotes.length > 1 && origin === undefined) {
    return { state: "multiple_remotes", remotes };
  }

  const chosen = origin ?? (remotes[0] as RepositoryRemote);

  if (input.branch === null) {
    return { state: "detached_head", headCommit: input.head, remotes };
  }

  return {
    state: "ready",
    remoteUrl: chosen.url,
    defaultBranch: input.branch,
    headCommit: input.head,
    remotes,
  };
};
