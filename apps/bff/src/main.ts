import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createApiIdentity } from "./identity.ts";
import { type BffConfig, createBffHandler } from "./server.ts";

const required = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set. Copy .env.example to .env.local and fill it in.`);
  }
  return value;
};

/** The origin the browser uses. It decides the cookie names, so it must be exact. */
const origin = process.env.BFF_ORIGIN ?? "http://127.0.0.1:4300";

/**
 * Where the accounts live.
 *
 * Loopback by default, and required to be something this server can reach: the
 * browser never talks to `apps/api`, because `apps/api` sends no CORS headers
 * and is not meant to be a browser-facing origin.
 */
const apiOrigin = required("API_ORIGIN");

const config: BffConfig = {
  apiOrigin,
  // Secure cookies need HTTPS. Locally they are off, so the plain names are used.
  secureCookies: origin.startsWith("https://"),
  // `apps/web/dist`. `import.meta.url`, not a relative path: this file is run
  // from the repo root, so a relative path would resolve against the wrong place.
  staticDir: process.env.WEB_DIST ?? fileURLToPath(new URL("../../web/dist", import.meta.url)),
};

const identity = createApiIdentity({ apiOrigin });

const port = Number(process.env.BFF_PORT ?? 4300);

createServer(createBffHandler({ config, identity })).listen(port, "127.0.0.1", () => {
  // Never print a token: this line is the only startup output.
  process.stdout.write(`bff listening on http://127.0.0.1:${port}\n`);
});
