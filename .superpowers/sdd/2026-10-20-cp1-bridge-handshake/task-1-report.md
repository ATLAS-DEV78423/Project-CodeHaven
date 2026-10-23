# Task 1 Report — Bridge protocol contracts

## What I implemented

### `packages/contracts/src/bridge.ts` (new)

The local bridge's wire shapes, exactly as the brief specifies:

- `BRIDGE_PROTOCOL_VERSION = 1` and `BRIDGE_MAX_MESSAGE_BYTES = 65_536`.
- `bridgeCommandSchema` — `z.enum(["handshake", "workspace.list", "process.launch", "process.stop", "git.status"])`.
- `bridgeWorkspaceSchema`, `bridgeApprovalSchema` (approved by `"user"` only).
- `handshakePayloadSchema`, `handshakeResultSchema`, `workspaceListResultSchema`.
- `processLaunchPayloadSchema`, `processLaunchResultSchema`, `processStopPayloadSchema`, `processStopResultSchema`.
- `gitStatusPayloadSchema`, `gitStatusResultSchema` (head is 40 lowercase hex, branch is nullable but never empty).
- `bridgeRequestSchema` — a `z.discriminatedUnion("command", ...)` with one `z.strictObject` member per command; the `workspace.list` payload is `z.strictObject({})`.
- `bridgeResponseSchema` — a strict object with a `.refine` that makes a response either ok or an error, never both.
- `bridgeSessionFileSchema`.
- The inferred type for every schema above.

The one deviation from the brief's literal text: the request/response `id` field uses a module-local `requestIdSchema` const (`z.string().min(1).max(64)`) shared by the union members instead of repeating the literal five times. Same schema, same inferred type.

### `packages/contracts/src/logging.ts` (modified)

Extended the allow-list suffixes to `["Id", "Count", "Version", "Code", "Ms", "At", "Bytes"]`. The exact-key list is unchanged. `executable`, `cwd`, `args`, `stdout`, and `stderr` end with none of the new suffixes and stay redacted.

### `packages/contracts/src/index.ts` (modified)

Added a value block and a matching `export type { ... }` block re-exporting the 17 bridge values and 15 bridge types.

### `packages/contracts/test/bridge.test.ts` (new)

25 tests covering every assertion the brief names.

### `packages/contracts/test/logging.test.ts` (modified)

Three new tests: `exitCode` passes through, `latencyMs` passes through, and `executable` / `cwd` / `stderr` stay redacted.

### `packages/contracts/test/index.test.ts` (modified)

Added the 17 new value names to `PUBLIC_NAMES` and the 15 new type names to the `PublicTypes` alias (so a missing or renamed type export fails the typecheck, not just the runtime export set).

## What I tested and the results

- `node --test packages/contracts/test/bridge.test.ts` — 25 pass, 0 fail.
- `node --test packages/contracts/test/logging.test.ts` — 51 pass, 0 fail.
- `node --test packages/contracts/test/index.test.ts` — 3 pass, 0 fail.
- `pnpm typecheck` — exit 0.
- `pnpm test` (whole workspace) — 141 pass, 0 fail, 0 skipped, no warnings.
- `pnpm lint` — `Checked 28 files ... No fixes applied.`
- `pnpm format:check` — clean after one `pnpm format` run (Biome broke the `head:` chain in `gitStatusResultSchema` across lines).

## TDD Evidence

### RED

Command:

```
node --test packages/contracts/test/bridge.test.ts
```

Output:

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/stanley/Projects/CodeHaven/packages/contracts/src/bridge.ts' imported from /home/stanley/Projects/CodeHaven/packages/contracts/test/bridge.test.ts
    at finalizeResolution (node:internal/modules/esm/resolve:272:11)
    at moduleResolve (node:internal/modules/esm/resolve:899:19)
    ...
  code: 'ERR_MODULE_NOT_FOUND',
  url: 'file:///home/stanley/Projects/CodeHaven/packages/contracts/src/bridge.ts'

✖ packages/contracts/test/bridge.test.ts (113.930195ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Why it was expected: the brief's Step 2 names this exact failure — the test file imports `../src/bridge.ts`, which did not exist until Step 3. The test was written first and the module was missing, so the failure is the module-resolution error, not an assertion failure.

### GREEN

Command:

```
node --test packages/contracts/test/bridge.test.ts
```

Output (tail):

```
✔ the protocol version is 1 (1.360244ms)
✔ a command is one of the known ones (0.431588ms)
✔ a handshake request parses (3.220452ms)
✔ a handshake request needs a full token (0.397575ms)
✔ a handshake request needs the agreed protocol version (0.271823ms)
✔ a handshake request needs a client version (0.239124ms)
✔ a request rejects an undeclared top-level key (0.197595ms)
✔ a request rejects a payload that does not match its command (1.426617ms)
✔ a request rejects an unknown command (0.281843ms)
✔ a workspace list request carries no payload fields (0.643272ms)
✔ a launch payload parses (1.426009ms)
✔ a launch payload needs an approval (0.299162ms)
✔ a launch payload is approved by a user only (0.325183ms)
✔ a launch payload carries no environment (0.235204ms)
✔ a launch argument is capped in length (0.419819ms)
✔ an ok response parses (1.309795ms)
✔ an error response parses (0.802525ms)
✔ a response is either ok or an error, never both (0.333732ms)
✔ a session file parses (1.441785ms)
✔ a session file lists its workspaces (0.182239ms)
✔ a handshake result parses (0.560946ms)
✔ a handshake result needs the agreed protocol version (0.211535ms)
✔ a git status result parses (1.019289ms)
✔ a git status result needs a branch or none at all (0.223275ms)
✔ a git status result needs a lowercase commit hash (0.141711ms)
ℹ tests 25
ℹ suites 0
ℹ pass 25
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

## Files changed

- `packages/contracts/src/bridge.ts` (new, 160 lines)
- `packages/contracts/src/index.ts` (+36)
- `packages/contracts/src/logging.ts` (+8, −1)
- `packages/contracts/test/bridge.test.ts` (new, 253 lines)
- `packages/contracts/test/logging.test.ts` (+21)
- `packages/contracts/test/index.test.ts` (+45, −5)

No other file was touched. No dependency was added.

## Self-review findings

- **Completeness** — every schema, constant, type export, and test assertion the brief names is present. Verified by a script that imports the barrel and asserts all 17 value names resolve.
- **Quality** — the exported names match the brief's spelling exactly. The type names follow the barrel's existing convention (`bridgeRequestSchema` → `BridgeRequest`).
- **Discipline** — no extra helpers, no speculative fields, no barrel file of its own, no dependency. The only judgement call is the shared `requestIdSchema` const, which avoids five copies of the same literal.
- **Testing** — every assertion in the brief's Step 1 list has a test. The output is pristine: no warnings, no skips, no TODOs.

One thing worth flagging for the later tasks: the `At` suffix rule is broad. A key like `pathAt` or `textAt` would pass the allow list, and the exact-key list already contains `startedAt` / `endedAt` / `occurredAt`. The brief asked for `At` explicitly, so I implemented it as specified, but a future checkpoint that wants only known timestamp keys should replace the suffix with exact keys.

## Issues or concerns

None blocking. The `At` suffix breadth above is the only note, and it follows the brief exactly.

---

# Fix report — review findings

Commit: `c244f67` fix(contracts): replace the broad At suffix with exact timestamp keys

## Finding 1 (Important) — the `At` suffix rule was too broad

**What I changed** (`packages/contracts/src/logging.ts`):

- Removed `"At"` from `ALLOWED_KEY_SUFFIXES`. The list is now
  `["Id", "Count", "Version", "Code", "Ms", "Bytes"]` — `Code`, `Ms`, and
  `Bytes` are unchanged, as required.
- Added the exact keys `detectedAt`, `createdAt`, and `updatedAt` to
  `ALLOWED_KEYS`. `startedAt`, `endedAt`, and `occurredAt` were already exact
  keys and stay as they were.
- Rewrote the suffix doc comment to say that a timestamp is allowed by its
  exact key only, and to name `pathAt` as the reason.

**Covering tests** (`packages/contracts/test/logging.test.ts`):

- `redactValue keeps a timestamp by its exact key` — `detectedAt` and
  `createdAt` pass through.
- `redactValue redacts a key that only looks like a timestamp` — `pathAt` and
  `textAt` are redacted.

**RED verification** — the new test genuinely catches the regression. With the
old `logging.ts` stashed (suffix list still containing `"At"`):

```
git stash push -- packages/contracts/src/logging.ts
node --test packages/contracts/test/logging.test.ts
ℹ tests 53
ℹ pass 52
ℹ fail 1
```

The failure is `redactValue redacts a key that only looks like a timestamp`.
After restoring the fix, all 53 pass.

## Finding 2 (Minor) — `stdout` and `stderr` were not pinned

**What I changed** (`packages/contracts/test/logging.test.ts`): extended
`redactValue redacts a launch target` to also assert that `stdout` and
`stderr` are redacted, alongside the existing `executable` and `cwd`
assertions. All five keys the brief names are now pinned in one test.

**Covering test:** `redactValue redacts a launch target`.

## Finding 3 (Minor) — nothing pinned the response schema's strictness

**What I changed** (`packages/contracts/test/bridge.test.ts`): added
`a response rejects an undeclared key`, which asserts that a response
carrying an unknown top-level key is rejected by `bridgeResponseSchema`.

**Covering test:** `a response rejects an undeclared key`.

**RED verification** — the test genuinely catches strictness lapsing. With
`bridgeResponseSchema`'s `z.strictObject` temporarily downgraded to
`z.object`:

```
ℹ tests 26
ℹ pass 25
ℹ fail 1
```

The failure is `a response rejects an undeclared key`. `bridge.ts` was restored
from a backup afterwards and is byte-identical to the committed version — the
fix touched no production schema, only its test.

## Commands and output

```
node --test packages/contracts/test/logging.test.ts
✔ redactValue keeps a timestamp by its exact key (0.094383ms)
✔ redactValue redacts a key that only looks like a timestamp (0.080237ms)
✔ redactValue redacts a launch target (0.091596ms)
ℹ tests 53
ℹ pass 53
ℹ fail 0
```

```
node --test packages/contracts/test/bridge.test.ts
✔ a request rejects an undeclared top-level key (0.351402ms)
✔ a response rejects an undeclared key (0.138985ms)
ℹ tests 26
ℹ pass 26
ℹ fail 0
```

```
pnpm typecheck
$ tsc --build && tsc -p tsconfig.test.json
(exit 0)

pnpm test
ℹ tests 144
ℹ suites 0
ℹ pass 144
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0

pnpm lint
$ biome check --formatter-enabled=false .
Checked 28 files in 33ms. No fixes applied.

pnpm format:check
$ biome format .
Checked 28 files in 15ms. No fixes applied.
```

## Files changed

- `packages/contracts/src/logging.ts` (+10, −5)
- `packages/contracts/test/logging.test.ts` (+20)
- `packages/contracts/test/bridge.test.ts` (+11)

Only the three files the fix request named were touched. `packages/contracts/src/bridge.ts`
and `packages/contracts/src/index.ts` are unchanged from commit `4b1866e`.

## Concerns

None. The `At` suffix is gone, so a path or free text can no longer reach a
log line under a timestamp-looking key.
