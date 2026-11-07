# Configuration System

## Approach

The Codehaven monorepo does not use a configuration library (no `dotenv`, no `@codehaven/config` package, no YAML/TOML loader). Each Node.js process is its own **composition root** that reads `process.env` directly at startup, validates every variable, and throws before the server listens if a required value is missing. Configuration is therefore: environment-variable driven, opt-in for optional features, and documented per-app via `.env.example` files.

There is no shared config schema, no runtime reload, no feature-flag service — feature toggles are just presence checks on specific env var names (`CODEHAVEN_REALTIME_SECRET`, `RESEND_API_KEY + CODEHAVEN_MAIL_FROM`, `SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY`, `CODEHAVEN_DEV_SEED`).

## Key files

- `apps/api/src/main.ts` — API composition root; defines `MissingConfigurationError`, the `required()` helper, parsers for `PORT`, `HOST`, `CODEHAVEN_REALTIME_SECRET`, email delivery selection, and `assertRoleEnforcesRowLevelSecurity()`.
- `apps/bff/src/main.ts` — BFF composition root; defines local `required()` / `optional()` helpers and constructs `BffConfig` from `API_ORIGIN`, `BFF_ORIGIN`, `BFF_PORT`, `WEB_DIST`, `SUPABASE_*`, `CODEHAVEN_FEDERATION_KEY`.
- `apps/local-agent-bridge/src/main.ts` — CLI bridge; parses argv flags (`--socket`, `--session-dir`, `--workspace`) and uses `os.homedir()`, `LOCALAPPDATA`, `tmpdir()` to derive a session directory; no env vars beyond platform ones.
- `apps/api/.env.example` — canonical list of variables the API accepts, with comments describing required vs optional, defaults, and security implications.
- `apps/bff/.env.example` — canonical list for the BFF, including the Supabase GitHub sign-in provider keys.
- `scripts/dev.mjs` — developer bootstrap script; pins default ports (`API_PORT=8080`, `BFF_PORT=4300`, `API_ORIGIN=http://127.0.0.1:8080`, `FRONT_DOOR=http://127.0.0.1:4300`), starts the DB/API/BFF as children, swallows connection strings from child stdout, writes generated seed credentials to `.local/dev-credentials.txt`.
- `scripts/live-db.mjs` — companion script invoked by `dev.mjs` to manage the embedded Postgres lifecycle.

## Architecture and conventions

### Required vs optional variables

Every app distinguishes two categories:

1. **Required** — parsed through a `required(env, name)` or `required(name)` helper that throws when absent or blank. The API's `MissingConfigurationError` carries only the variable name, never its value, because "a message that repeats rejected input is a habit that becomes a leak".
2. **Optional** — parsed via an `optional(name)` helper (or inline `env.X === undefined || env.X.trim() === "" ? undefined : env.X`) where absence means the feature is off, not broken. Examples: `CODEHAVEN_REALTIME_SECRET`, `SUPABASE_URL`+`SUPABASE_PUBLISHABLE_KEY`, `CODEHAVEN_FEDERATION_KEY`.

### Defaults are conservative

- `PORT` defaults to `8080` in the API; `HOST` defaults to `127.0.0.1` (loopback) — the comment explicitly says wildcard bind is refused because routes intentionally skip authorization next to credential endpoints.
- `BFF_ORIGIN` defaults to `http://127.0.0.1:4300`; `BFF_PORT` defaults to `4300`.
- Email delivery falls back in order: Resend provider → file directory → in-memory recorder. A provider without both `RESEND_API_KEY` and `CODEHAVEN_MAIL_FROM` degrades to the recorder rather than half-configuring the provider.
- Session directory defaults to the user-scoped path returned by `bridgeSessionDirectoryPath` from `@codehaven/contracts`.

### Secrets handling

- No secrets are ever logged. Error messages carry the *name* of the missing variable, never its value.
- Generated seed passwords go to `.local/dev-credentials.txt` (gitignored) and are swallowed from child stdout; the dev script prints only remediation text.
- `CODEHAVEN_AUTH_HMAC_KEY` and `CODEHAVEN_FEDERATION_KEY` must be ≥ 32 characters; they gate auth and federated identity respectively.
- Database roles that bypass row-level security cause startup failure (`assertRoleEnforcesRowLevelSecurity`) — production refuses to boot rather than serve cross-tenant reads silently.

### Per-process composition roots

Each app owns its own parsing and validation; there is no shared `config` module. This is intentional: `main.ts` in the API is described as "the composition root" where "everything the API needs to be a running process lives here". The BFF has an identical pattern with its own helpers. Tests import these composition-root functions (e.g. `createPostgresPorts`, `assertRoleEnforcesRowLevelSecurity`) to wire test doubles.

### Environment-file convention

`.env.example` files live beside each app's source and document every accepted variable. The top comment says "Copy to `.env.local` and fill in. Never commit `.env.local`." There is no code that loads `.env.local` automatically — developers set them in their shell or container environment. Tests that need a real stack read values from the surrounding environment.

### Feature flags

Feature toggles are boolean-ish presence checks on env var names:
- `CODEHAVEN_REALTIME_SECRET` enables realtime tickets.
- `RESEND_API_KEY` + `CODEHAVEN_MAIL_FROM` together enable the Resend email port.
- `CODEHAVEN_DEV_SEED` + `CODEHAVEN_DEV_SEED_PASSWORD` enable the dev seed.
- `SUPABASE_URL` + `SUPABASE_PUBLISHABLE_KEY` together enable the GitHub sign-in provider leg.
Absence leaves the corresponding route answering `unsupported`.

## Conventions and constraints

- **Convention**: Required environment variables are parsed through a local `required()` helper that throws on `undefined` or blank; optional ones through `optional()` or an inline presence check.
- **Convention**: Default hosts are loopback (`127.0.0.1`); binding to all interfaces requires an explicit `HOST`.
- **Convention**: Optional features are disabled by omission, never by setting an empty string — blank values are treated as absent.
- **Constraint**: `DATABASE_URL` is required for the API; without it the process throws `MissingConfigurationError` at startup. The comment states this is deliberate: "a server started without a database would answer unsupported for every route... which passes a smoke test and proves nothing."
- **Constraint**: Production mode (`NODE_ENV === "production"`) refuses to start if the connected Postgres role bypasses row-level security (`is_superuser` or `bypassrls` is true).
- **Constraint**: `PORT` values are validated to be integers in `0..65535`; unparseable values throw with the offending variable named.
- **Constraint**: The BFF binds exclusively to `127.0.0.1` in its `listen` call; it proxies `/bff/api/*` to the API, which sends no CORS headers and is not browser-facing.
- **Constraint**: The bridge rejects symbolic-link session directories, non-directory paths, directories owned by another user, and relative `--session-dir` values.
- **Rule**: Secrets must not appear in logs, error responses, or printed output. Enforced by the design of `MissingConfigurationError`, `StartupError`, and the dev script's swallow logic around child stdout.
- **Rule**: Federated identity requires the same `CODEHAVEN_FEDERATION_KEY` in both `apps/api` and `apps/bff`; absence closes the route rather than opening an insecure trust boundary.