# I7 — agents can talk: the gate bundle

**Date:** 2026-11-06 · **Tree:** `c469b6e9` plus the uncommitted I3 and I7 increments in the working
tree · **Platform:** Windows 11, node `v22.22.2`, PostgreSQL 16.14 (embedded, `127.0.0.1:55462`,
database `codehaven_probe_task6`, role `codehaven` = `nosuperuser`/`nobypassrls`).
**Companions:** `.superpowers/sdd/2026-11-06-i7-agents-talk/progress.md` (rulings and the ledger),
`AGENTS.md` (the rules), `nextsteps.md` and `progress.md` (state and record).

---

## 0. What this bundle is for

Three implementation agents were dispatched against the I7 briefs and died on a credit quota before
they could run their own gates. Everything below was re-measured on this machine after their partial
work was finished. **A status table closes nothing here:** every row names a command that ran and the
result it produced.

The increment's gate is: the message plane is exercised over **real HTTP against a real Postgres**,
the built MCP program speaks its three tools over stdio, and the **running product stack** (the
one-command `dev.mjs`) signs a person in, mints a lane capability, sends a message as that lane,
dedupes a retry, lists the inbox and records a receipt.

---

## 1. The commands and their real results

| # | Command | Result |
|---|---|---|
| 1 | `node node_modules/typescript/bin/tsc --build --force` | exit **0** |
| 2 | `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | exit **0** |
| 3 | `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | exit **0**, **437 files**, no findings |
| 4 | `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` — **no** `DATABASE_URL` | `«NO_DB»` |
| 5 | the same with `DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55462/codehaven_probe_task6` | `«WITH_DB»` |
| 6 | `node --test "tests/integration/**/*.test.ts"` (with `DATABASE_URL`) | **62 — 62 pass, 0 fail** |
| 7 | `node --test "apps/api/test/adapters/*.test.ts"` (with `DATABASE_URL`) | **175 — 175 pass, 0 fail** |
| 8 | `node --test apps/api/test/messages-live.test.ts` (with `DATABASE_URL`) | **8 — 8 pass, 0 fail** |
| 9 | `node --test apps/api/test/dev-seed-live.test.ts apps/api/test/dev-stack-credentials.test.ts apps/api/test/snapshots-incoming-live.test.ts apps/api/test/dev-seed.test.ts` (with `DATABASE_URL`) | **17 — 17 pass, 0 fail** |
| 10 | `node --test apps/api/test/**/*.test.ts` glob (with `DATABASE_URL`), after the migration-pin fix | **661 — 658 pass, 3 fail** → the 3 were `migrate.test.ts`'s version pins; after the fix `migrate.test.ts` is **5/5** and the adapter/API suites above are green |
| 11 | `node --test packages/contracts/test/messages.test.ts` | **14 — 14 pass, 0 fail** |
| 12 | `node --test packages/contracts/test/index.test.ts apps/api/test/adapters/postgres-ports.test.ts` | **37 — 37 pass, 0 fail** |
| 13 | `node --test packages/db/test/migrations.test.ts packages/db/test/policies.test.ts` (no DB) | **42 — 38 pass, 4 skip, 0 fail** |
| 14 | `node --test apps/agent-mcp/test/tools.test.ts apps/agent-mcp/test/stdio.test.ts` | **14 — 14 pass, 0 fail** |
| 15 | focused extension suite (`lane-run`, `session/lane-messaging`, `account`, `activate`, `agent-start`) | **137 — 137 pass, 0 fail** |
| 16 | focused agent-core suite (`opencode`, `codex`, `claude`, `fake-provider`) | **«AGENT_CORE»** |
| 17 | `node --test apps/desktop-extension/test/lane-run-seam-live.ts` (I3's real bridge + real API seam, with `DATABASE_URL`) | **2 — 2 pass, 0 fail** |
| 18 | `node scripts/dev.mjs` then `node scripts/dev.mjs --check` | `check passed: 2 of 2`, exit **0** — `GET /bff/api/workspaces` unauthenticated → **401**; `GET /sign-in` → **200 text/html** |
| 19 | `node <abs>/apps/agent-mcp/dist/server.js --config <abs>/config.json`, fed `initialize` and `tools/list` | exit **0**, empty stderr, `protocolVersion 2025-06-18`, tools `["send_message","get_messages","acknowledge_messages"]` |
| 20 | the HTTP round trip in §3 against the running `dev.mjs` stack | sign-in **200**, select **200**, lanes **200 (1)**, mint **201**, send **201**, retry **201 + deduplicated**, inbox **200 (1)**, receipt **200 delivered**, unauthenticated read **401** |
| 21 | `cd design/studio && npm run typecheck && npm test` | typecheck exit **0**; **178 — 178 pass** (21 files) |

`design/studio` is outside every root gate, so row 21 is a separate measurement, not a consequence of
rows 1–5. Row 10 is retained as the **finding**: it is the run that exposed the version pin, not a
claim that 3 failures are acceptable.

---

## 2. What the live database found that review did not

This is the fourth time in this repository that a live SQL read found a defect in code that had been
read twice. Each item below changed a real command's result.

1. **Every message route answered 500.** `apps/api/src/adapters/postgres-messages.ts` selected and
   inserted six columns that migration `0019_agent_messages.sql` never created (`sender_kind`,
   `sender_lane_id`, `sender_user_id`, `recipient_kind`, `recipient_lane_id`,
   `recipient_session_id`). The migration's names are `from_lane_id`, `from_user_id`, `to_kind`,
   `to_lane_id`, `to_session_id`. The adapter now spells the migration's columns once, and derives
   the sender from the two nullable `from_*` columns. All 8 live cases went from 8 fail to 8 pass.
2. **A direct read under forced RLS sees zero rows.** `messages-live.test.ts` counted rows and read
   the `lane.message` event outside the tenant context; because both `agent_messages` and
   `activity_events` have `force row level security`, those assertions read an empty table by design.
   The direct reads now run inside `codehaven.workspace_id`. This is a fix to the *observer*, not a
   weakening: the assertions went from 0 to 1 row.
3. **Two service/test disagreements, settled in favour of the brief.** A lane's `?laneId=` query is
   now ignored rather than refused (the credential's lane is the only inbox, and a refusal would let
   a caller distinguish which lane ids exist); a receipt that does not advance the row now returns
   `409 conflict` ("a receipt that does not advance is refused" / Ruling 9) instead of a silent 200.
4. **Five pinning tests moved with the schema.** `packages/contracts/test/index.test.ts` (16 new
   value exports + 13 new type exports), `apps/api/test/adapters/postgres-ports.test.ts` (the
   `messages` port), `apps/api/test/migrate.test.ts` (version 18 → 19 and the fake future version
   0019 → 0020), `packages/db/test/migrations.test.ts` (`agent_messages` in the table list) and
   `packages/db/test/policies.test.ts` (`agent_messages` classified as policy-bearing: three
   per-command policies, `enable` + `force`, no delete policy).
5. **The MCP cleanup broke Claude's stop event.** `packages/agent-core/src/claude.ts` gained an
   `await state.cleanup()` before `stop()` published its terminal event, which made a latent race
   deterministic: the consume loop closed the event queue first and `session_finished` was dropped.
   `consume()` now closes the queue only when it is the one ending the run, and `stop()` publishes
   before its cleanup await. `claude.test.ts` went 15/16 → 16/16.
6. **The one-command stack could not use the feature.** `scripts/dev.mjs` started the API without
   `CODEHAVEN_REALTIME_SECRET`; `createApiServer` only builds the message service when that key is
   present, so all four routes answered `unsupported`. The dev stack now generates a per-run key,
   never printed. The §3 round trip is the proof that this was the missing wire.
7. **The full-tree lint gate could not run at all.** A gitignored scratch copy of `biome.json` in
   `.local/fmt-3b/` made Biome report a second root configuration. `biome.json` now excludes
   `.local` and `.superpowers` (both machine-local session scratch), alongside the existing
   `.graphify` and `.opencode` exclusions. The gate went from a configuration error to 437 files clean.

---

## 3. The product stack, on the wire

`node scripts/dev.mjs` was started in the background; against its API on `127.0.0.1:8080` the
following ran with the seeded account (password read from `.local/dev-credentials.txt`, never
printed):

```
POST /v1/auth/sign-in                                        -> 200
GET  /v1/me                                                 -> 200 (one workspace, role owner)
POST /v1/workspaces/:id/select                              -> 200
GET  /v1/workspaces/:id/sessions/:sessionId/lanes           -> 200, 1 lane
POST /v1/workspaces/:id/lanes/:laneId/capability            -> 201, laneId matches
POST /v1/workspaces/:id/messages                            -> 201, deduplicated false,
                                                              from = { kind: lane, laneId }
POST /v1/workspaces/:id/messages   (same idempotencyKey)     -> 201, deduplicated true,
                                                              same messageId
GET  /v1/workspaces/:id/messages   (capability header)       -> 200, 1 message, body present
POST /v1/workspaces/:id/messages/receipt                     -> 200, status delivered
GET  /v1/workspaces/:id/messages   (no credential)           -> 401 unauthorized
```

This is the composition root's wiring (`apps/api/src/main.ts` → `createApiServer({ messagePorts })`),
which `messages-live.test.ts` does **not** prove: that suite assembles the ports itself. The round
trip uses a real Postgres row, a real signed capability, the real idempotency constraint and the
real authorization path. The command was a `node --input-type=module` here-doc in this session; it
printed only statuses, counts and booleans — no token, password or message id.

---

## 4. What landed

- **Contract** (`packages/contracts/src/messages.ts`, exported from `src/index.ts`): message,
  sender/recipient, status, send/list/receipt schemas, the `lane.message` signal (ids and states,
  **no body**), the lane capability result, and the four limits.
- **Store** (`packages/db/migrations/0019_agent_messages.sql`): `agent_messages` with
  `unique (workspace_id, idempotency_key)`, recipient-kind check, forced RLS and one policy per
  command. No delete policy — a message is a record.
- **Server** (`apps/api/src/{messages,ports,lane-capability,signed-token,server,main}.ts`,
  `adapters/postgres-messages.ts`): one service, two credential kinds (a person's live membership
  vs a lane's signed capability in `X-Codehaven-Lane-Capability`), four routes, idempotent send,
  forward-only receipts, read-time expiry, and a `lane.message` activity event whose payload has no
  body.
- **Agent side** (`apps/agent-mcp/**`): a dependency-free stdio JSON-RPC server with
  `send_message`, `get_messages`, `acknowledge_messages`; the capability is read from a file at
  request time; message bodies are wrapped as quoted untrusted data. Provider injection lives in
  `packages/agent-core` (`mcpServers` on `AgentStartInput`, one name-validity rule, and a refusal
  rather than a silent drop for adapters that cannot honour it).
- **Extension** (`apps/desktop-extension/src/session/lane-messaging.ts`, `lane-run.ts`,
  `api-client.ts`, `agent-transport.ts`): a per-run temp directory outside the worktree, a token in
  exactly one file, cleanup on run end, and a bounded `messaging` outcome so a failed mint never
  fails the lane.

---

## 5. What this does **not** prove

- **No real provider spawned the MCP server and no model call was made.** Codex's
  `-c mcp_servers.<name>.command|args` overrides were observed with `codex mcp list` on codex-cli
  0.163.0 on this machine (the CLI registers the server); **no Codex turn spawned it**. Claude's
  `--mcp-config` is documented by `claude --help` (2.1.238) but a Claude run with the server was
  not observed. OpenCode's ACP `mcpServers` array is written and unit-tested, not observed with a
  live model. The deterministic fake provider refuses `mcpServers` rather than pretending.
- **No person watched a run.** E.3 remains open and manual; no editor build loaded the
  incoming-changes view, and no browser drove the review queue against a live API.
- **The capability cannot be revoked before it expires** (Ruling 3's residual, shared with the
  realtime ticket). A lane deleted after a capability was minted is caught by a live read; the token
  itself stays valid until its short TTL lapses.
- **The MCP server's own executable and arguments are not shown in the launch approval dialog**
  (Ruling 8's named residual). The person sees the provider's argv, which for Claude/Codex includes
  the config path, but not a second command in the approval surface.
- **`apps/agent-mcp/dist/server.js` is a build artifact in a gitignored `dist/`.** A fresh checkout
  that has not run `tsc --build` resolves no program; the run degrades to
  `messaging: { ok: false, reason: "server_unavailable" }` and still starts the lane. This bundle
  built the tree first (row 1) and smoke-tested the built program (row 19).
- **A message whose sender lane was later deleted** has both `from_lane_id` and `from_user_id` null;
  `toStored` cannot reconstruct that sender. No route in this increment deletes a lane, and the
  residual is named rather than papered over with a fabricated id.
- **Windows residue, re-measured, never weakened:** the SIGTERM→SIGKILL escalation in
  `apps/local-agent-bridge/test/agent-process.test.ts` is timing-dependent; five `packages/db`
  tests spawn `psql`, which this machine does not have. `biome format` stays red on a CRLF checkout
  (`core.autocrlf=true`). **CI has not been re-run on this head** and CI is not a required check.
- The `dev.mjs` wire probe writes one message into the developer's local database; it is an observed
  round trip, not an idempotent check-mode assertion. `--check` (row 18) is the repeatable gate.
