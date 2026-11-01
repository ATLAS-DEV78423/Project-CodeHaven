import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { type BffConfig, createBffHandler } from "./server.ts";
import { createGoTrue } from "./supabase.ts";

const required = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set. Copy .env.example to .env.local and fill it in.`);
  }
  return value;
};

/** The origin the browser uses. It builds the OAuth `redirect_to`, so it must be exact. */
const origin = process.env.BFF_ORIGIN ?? "http://127.0.0.1:4300";

const config: BffConfig = {
  supabaseUrl: required("SUPABASE_URL"),
  supabasePublishableKey: required("SUPABASE_PUBLISHABLE_KEY"),
  apiOrigin: process.env.API_ORIGIN ?? "http://127.0.0.1:8080",
  origin,
  // Secure cookies need HTTPS. Locally they are off, so the plain names are used.
  secureCookies: origin.startsWith("https://"),
  // `apps/web/dist`. `import.meta.url`, not a relative path: this file is run
  // from the repo root, so a relative path would resolve against the wrong place.
  staticDir: process.env.WEB_DIST ?? fileURLToPath(new URL("../../web/dist", import.meta.url)),
};

const auth = createGoTrue({
  url: config.supabaseUrl,
  publishableKey: config.supabasePublishableKey,
});

const port = Number(process.env.BFF_PORT ?? 4300);

createServer(createBffHandler({ config, auth })).listen(port, "127.0.0.1", () => {
  // Never print the key or any token: this line is the only startup output.
  process.stdout.write(`bff listening on http://127.0.0.1:${port}\n`);
});
