/**
 * One normalizer for a repository remote, and one slug rule for a workspace name.
 *
 * Two pages ask a person to type a remote and then show them what will be stored —
 * onboarding step 2 and the settings page that re-links it. A second copy of this
 * logic would let the two disagree about the same string, which is the exact defect
 * `canonicalizeRemoteUrl` exists to prevent on the server.
 */

export interface Remote {
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
}

/** `git@github.com:acme/api.git` and `https://github.com/acme/api` are the same remote. */
export const parseRemote = (raw: string): Remote | null => {
  const trimmed = raw.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  if (trimmed === "") return null;
  const scp = /^[^@\s]+@([^:\s]+):(.+)$/.exec(trimmed);
  let url: URL;
  try {
    url = new URL(scp === null ? trimmed : `https://${scp[1]}/${scp[2]}`);
  } catch {
    return null;
  }
  const [owner, repo] = url.pathname.replace(/^\/+/, "").split("/");
  if (url.hostname === "" || owner === undefined || repo === undefined) return null;
  if (owner === "" || repo === "") return null;
  return { host: url.hostname, owner, repo };
};

/** The one spelling the server stores, shown back so two spellings read as one remote. */
export const canonicalRemote = (remote: Remote): string => `${remote.host}/${remote.owner}/${remote.repo}`;

export const slugify = (value: string): string =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
