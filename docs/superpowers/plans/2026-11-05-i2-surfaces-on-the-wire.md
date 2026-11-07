# I2 — The surfaces that exist get wired to the data that exists

**Goal:** Three seams where the code exists but nothing calls it, closed with tests. No new feature
invented, no route created that the server does not already serve, no human-gated claim ticked.

**Why these three:** an investigation of `nextsteps.md` §3.3 found four documented "unplugged" seams.
Two of them are not wiring — the coordination engine needs new persisted tenant state (a migration and
a new authorized route) and the memory-drift resolver needs a per-symbol content digest the index does
not compute, for an anchor kind nothing in production writes. Both are deferred with a ruling, not
silently dropped. These three are the remaining, genuinely closeable gaps.

**Spec / authorities:** `AGENTS.md` (the rules) · `docs/superpowers/plans/2026-10-31-s2-incoming-
changes-surface.md` (the model and read this plan consumes — it landed, do not rebuild it) ·
ADR-0006 · ADR-0009 · `docs/handoffs/2026-10-31-ui-lane.md` §3 (the seam's contract).

---

## Global Constraints

- Biome is the only linter, `node --test` the only runner (`design/studio` runs its own vitest; it is
  outside the pnpm workspace and outside root Biome).
- ESM `nodenext`: relative imports carry the explicit `.ts` extension. No new dependency anywhere.
- `zod` objects are `strictObject`; a new field is a reviewed decision, never a passthrough.
- **Nothing may travel that a snapshot does not carry**: no source text, no patch, no hunk, no absolute
  path, no token in any payload.
- The server is the only authority on state. A surface renders the state the server returned and labels
  what this machine added.
- Every write endpoint is authenticated, workspace-scoped, and authorized. A browser write through the
  bff carries the CSRF token the bff holds; a client must not be able to forge one.
- Never weaken, skip, or delete a failing test to reach green. A skip must name the platform property
  it cannot express.
- Invoke binaries directly (`node node_modules/typescript/bin/tsc`,
  `node node_modules/@biomejs/biome/bin/biome`); do not run `pnpm run <script>` on this machine.
- Run `biome format --write` on the files you touched before finishing.
- **Implementers do not commit.** The controller reviews each report, verifies the tests, then commits.

---

## Task 1: The incoming-changes view gets a caller and a paint

`readIncomingChanges` (`apps/desktop-extension/src/session/incoming-changes-read.ts:248`) has zero
production callers and `ShellHost.setIncomingChanges` (`src/shell/host.ts:101`) is optional and
implemented by no host. The model and the read are unit-proven already; this task makes the product
actually reach them.

**Files:** `apps/desktop-extension/src/shell/commands.ts` · `src/shell/activate.ts` · `src/shell/host.ts`
· `src/shell/vscode-host.ts` · `apps/desktop-extension/package.json` · `test/activate.test.ts`
· `test/manifest.test.ts` (read it; do not edit it to make a test pass unless the manifest genuinely
changed and the pin is the point)

**Produces:** an openable view listing incoming snapshots with their verbs and the `blocked` sentence,
fed by `readIncomingChanges`, painted through a **required** `setIncomingChanges`.

**Must pass:** `node --test "apps/desktop-extension/test/**/*.test.ts"` — the file's own
`createFakeHost` seam records `setIncomingChanges`, so a test asserts the presentation arrives with real
rows, and that a lane with no bridge paints `bridge_unavailable` rather than pretending there are no
changes. `test/manifest.test.ts` must stay green: contributed commands and `COMMAND_IDS` agree.

**Do not:** add a bridge command, a route, or a second model. `deriveIncomingChanges` already decides
every branch.

---

## Task 2: A memory decision enters the log it was missing

`settle` (`apps/api/src/collaboration-memory.ts:369`) writes `memory.approved` / `.rejected` /
`.archived` and never calls `enqueue`, while `propose` does. The consequence is concrete: approving a
proposal leaves no activity row, so nothing downstream can see the decision that `propose` was queued
to announce.

**Files:** `apps/api/src/collaboration-memory.ts` · test in `apps/api/test/memory-routes.test.ts`
(template: the existing "an editor proposes, and a viewer reads it but may not propose" outbox
assertion, and `memory-routes.test.ts:236` for the owner-approve path).

**Produces:** symmetry — a decision is enqueued exactly as a proposal is, under the same ordering rule
already documented at the `propose` call site (memory first, then the queue).

**Must pass:** a new test asserting an owner's approve leaves exactly one pending outbox row naming a
real `memory.approved` event, plus `node --test "apps/api/test/**/*.test.ts"`.

**Decide and record:** whether a decision should also notify the proposer. The current projection
(`packages/collaboration-domain/src/notifications.ts:44`) notifies owners on `memory.proposed` and
nobody on `memory.approved`. Changing recipient rules is a product decision — **enqueue only; do not
invent a new notification recipient.** If the recipient change looks necessary, stop and report instead.

---

## Task 3: The review queue and the notifications become real

`design/studio/src/pages/MemoryQueue.tsx` is a mock: `PROPOSALS` is hardcoded (`:19`), `decide()`
(`:75-76`) only sets local React state, and the endpoint string at `:149` is **rendered as text**.
`account/Notifications.tsx` and `ui/NotificationsPopover.tsx` hardcode their lists. Meanwhile the
server already serves `GET …/memory`, `POST …/memory/:id/decision` (`approve|reject|archive`),
`GET …/notifications` and `POST …/notifications/:id/read` — and `apps/bff` proxies **none** of them.

**Files:** `apps/bff/src/**` (a proxy path for the four routes, following the existing CSRF-for-writes
pattern) · `apps/bff/test/**` · `design/studio/src/lib/api.ts` · `src/pages/MemoryQueue.tsx` ·
`src/pages/account/Notifications.tsx` (and `src/ui/NotificationsPopover.tsx` if it reads the same data)
· studio tests under `design/studio/test/`.

**Produces:** the queue lists real proposals, Approve/Reject calls the server and reflects the status
the server returns, notifications list and ack real rows.

**Must pass:** `apps/bff` — `node --test "apps/bff/test/**/*.test.ts"`; a forwarded write carries the
CSRF token and a browser cannot forge it (the existing harness records headers). `design/studio` —
`cd design/studio && npm run typecheck && npm test`, both green, with the mock data deleted rather than
shadowed by real data.

**Do not:** add API routes; they exist. Do not render an email or a token. Do not leave the hardcoded
arrays in place as a fallback.

---

## Explicitly deferred, with the ruling

- **Coordination engine ↔ lane UI.** `src/coordination/model.ts` genuinely has no production importer,
  but closing it needs new persisted claim/handoff/checkpoint state, a migration, RLS, and a new
  authorized route. That is a slice, not a wire, and it touches tenant data — not attempted here.
- **Index ↔ memory drift.** The resolver's missing input is `symbolHashes`; the index writes every
  symbol row with its *file's* hash, so there is no per-symbol digest to pass. Supplying the file hash
  would make symbol anchors read `stale` instead of `unresolvable` — a worse lie. Nothing in production
  writes a `kind: "symbol"` anchor today.

## Not closable by an agent, and not claimed here

E.3 (a person watching a run), the Codex/Claude live probes, a real email provider key, `localOnly`
semantics, and whether OpenCode's silent tool use is acceptable. Each is `nextsteps.md` §5 or
`AGENTS.md` §9. No task in this plan may report any of them as done.
