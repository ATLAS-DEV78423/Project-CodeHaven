import { readFile, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

/**
 * The app and the API share an origin, which is the whole reason this server
 * exists: `apps/api` sends no CORS headers, so the only way a browser can reach
 * it is to be on the same origin as the thing that calls it.
 *
 * Serving the built SPA here also means history routing works. `/settings/members`
 * is a real path a person can reload, and it has no file behind it — so anything
 * that is not a file falls back to `index.html` and the client router takes over.
 */

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

/** Vite writes content-hashed names into `assets/`, so those are safe to cache hard. */
const IMMUTABLE = /^\/assets\/.+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

const contentType = (file: string): string =>
  TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

/**
 * Resolve a request path inside the root, or `null` if it escapes.
 *
 * `normalize` collapses `..` before the join, and the prefix check is against the
 * root plus a separator so a sibling like `/dist-old` cannot pass as a child of
 * `/dist`.
 *
 * The root is `resolve`d first, and that is not tidiness: `resolve` returns
 * backslashes on Windows while a configured root is very often written with
 * forward slashes (`C:/app/dist`, which is what `WEB_DIST` looks like). Comparing
 * the two as strings then fails on every path, and the whole bundle 404s — a
 * failure that only appears on Windows and only with a configured root, which is
 * exactly the deployment that has one.
 */
export const resolveInside = (root: string, pathname: string): string | null => {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // A malformed escape is a malformed request, not a path.
    return null;
  }
  if (decoded.includes("\0")) return null;
  const base = resolve(root);
  const candidate = resolve(join(base, normalize(decoded)));
  return candidate === base || candidate.startsWith(base + sep) ? candidate : null;
};

export const serveStatic = async (
  root: string,
  pathname: string,
  method: string,
  response: ServerResponse,
): Promise<boolean> => {
  const requested = resolveInside(root, pathname);
  if (requested === null) return false;

  // A missing asset is a real 404 — answering it with HTML would make a broken
  // bundle look like a working page that simply has no styles.
  const looksLikeAsset = pathname.startsWith("/assets/") || extname(pathname) !== "";
  const found = (await isFile(requested))
    ? requested
    : looksLikeAsset
      ? null
      : join(root, "index.html");
  if (found === null) return false;

  let body: Buffer;
  try {
    body = await readFile(found);
  } catch {
    return false;
  }

  const immutable = IMMUTABLE.test(pathname);
  response.writeHead(200, {
    "content-type": contentType(found),
    // `index.html` is the entry point of a versioned bundle: caching it is how a
    // browser ends up asking for assets the server no longer has.
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
  });
  response.end(method === "HEAD" ? undefined : body);
  return true;
};
