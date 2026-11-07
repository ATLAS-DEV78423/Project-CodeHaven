import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createApiIdentity } from "./identity.ts";
import { type BffConfig, createBffHandler, type ProviderDeps } from "./server.ts";
import { createGoTrue } from "./supabase.ts";

const required = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set. Copy .env.example to .env.local and fill it in.`);
  }
  return value;
};

/** Blank is absent, which is the same convention every key in this project uses. */
const optional = (name: string): string | undefined => {
  const value = process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value;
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

const staticDir = process.env.WEB_DIST ?? fileURLToPath(new URL("../../web/dist", import.meta.url));

const config: BffConfig = {
  apiOrigin,
  origin,
  // Secure cookies need HTTPS. Locally they are off, so the plain names are used.
  secureCookies: origin.startsWith("https://"),
  // `apps/web/dist`. `import.meta.url`, not a relative path: this file is run
  // from the repo root, so a relative path would resolve against the wrong place.
  staticDir,
};

// An explicit `WEB_DIST` that does not exist is a config typo, not an empty app.
// Fail at start. The default path may be absent before `apps/web` is built.
if (process.env.WEB_DIST !== undefined && process.env.WEB_DIST.trim() !== "" && !existsSync(staticDir)) {
  throw new Error("the WEB_DIST directory does not exist");
}

/**
 * The provider hand-off, when both halves are configured.
 *
 * Both or neither: a URL with no publishable key is a deployment that tried and
 * failed, and a key with no URL is nothing at all. Either way the honest answer
 * is to leave the routes off and let the start route redirect to a page that
 * says so — not to start a button that cannot complete.
 */
const supabaseUrl = optional("SUPABASE_URL");
const supabasePublishableKey = optional("SUPABASE_PUBLISHABLE_KEY");
const provider: ProviderDeps | undefined =
  supabaseUrl === undefined || supabasePublishableKey === undefined
    ? undefined
    : {
        supabaseUrl,
        supabasePublishableKey,
        auth: createGoTrue({ url: supabaseUrl, publishableKey: supabasePublishableKey }),
      };

/**
 * The key `apps/api` accepts on `POST /v1/auth/federated`.
 *
 * Absent means the bridge is closed: a GitHub sign-in would reach a route that
 * answers `unsupported`, so `identity.federate` refuses here instead of opening
 * a socket to be told so.
 */
const federationKey = optional("CODEHAVEN_FEDERATION_KEY");

const identity = createApiIdentity({
  apiOrigin,
  ...(federationKey === undefined ? {} : { federationKey }),
});

const portOf = (): number => {
  const raw = process.env.BFF_PORT;
  if (raw === undefined || raw.trim() === "") return 4300;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("the BFF_PORT environment variable is not a port number");
  }
  return port;
};

const port = portOf();

createServer(
  createBffHandler({ config, identity, ...(provider === undefined ? {} : { provider }) }),
).listen(port, "127.0.0.1", () => {
  // Never print a token: this line is the only startup output. It does say
  // whether the provider leg exists, because a deployment that thinks it has one
  // and does not is the failure this line is cheap insurance against.
  const providerLeg = provider === undefined ? "off" : "on";
  process.stdout.write(
    `bff listening on http://127.0.0.1:${port} (provider sign-in: ${providerLeg})\n`,
  );
});
