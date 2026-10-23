# Task 8 report — Public surface, cross-package round-trip, and full verification

**Commit:** `f6aae4a` — `feat(contracts): expose the public contract surface and round-trip fixture`
**Branch:** `feature/cp1-foundation`

## What I implemented

### 1. `packages/contracts/src/index.ts` — the public surface (modified)

Replaced the `export {};` placeholder with the brief's exact re-export block: six value
re-export blocks (one per source file: `ids.ts`, `schemas.ts`, `events.ts`, `errors.ts`,
`capabilities.ts`, `logging.ts`) and five `export type` blocks (ids, schemas, events, errors,
capabilities). Every name and every source path is character-for-character as the brief
specifies; nothing extra is exported.

- 36 runtime value exports: `uuidSchema`, `userIdSchema`, `deviceIdSchema`, `workspaceIdSchema`,
  `sessionIdSchema`, `laneIdSchema`, `planStepIdSchema`, `eventIdSchema`, `snapshotIdSchema`,
  `repoRelativePathSchema`, `workspaceIdentitySchema`, `workspaceRoleSchema`,
  `sessionLifecycleSchema`, `indexHitSchema`, `contextManifestSchema`, `snapshotMetadataSchema`,
  `isoTimestampSchema`, `eventTypeSchema`, `eventSchemaVersionSchema`, `durableEventSchema`,
  `eventCursorSchema`, `EVENT_PAYLOAD_MAX_BYTES`, `EVENT_PAYLOAD_MAX_KEYS`, `errorCodeSchema`,
  `errorEnvelopeSchema`, `ContractValidationError`, `parseContract`, `providerIdSchema`,
  `agentCapabilitiesSchema`, `agentCapabilityManifestSchema`, `agentStateSchema`,
  `agentEventSchema`, `REDACTED`, `redactText`, `redactValue`, `createLogger`.
- 22 type exports: `DeviceId`, `EventId`, `LaneId`, `PlanStepId`, `SessionId`, `SnapshotId`,
  `UserId`, `WorkspaceId`, `ContextManifest`, `IndexHit`, `SessionLifecycle`, `SnapshotMetadata`,
  `WorkspaceRole`, `DurableEvent`, `EventCursor`, `ErrorCode`, `ErrorEnvelope`,
  `AgentCapabilities`, `AgentCapabilityManifest`, `AgentEvent`, `AgentState`, `ProviderId`.

Every type the brief names already existed in its source file as
`export type X = z.infer<typeof xSchema>` (Tasks 2–7), so no source file needed a type added.

### 2. `packages/contracts/src/errors.ts` — one line (modified)

`ContractValidationError` now sets `this.name = "ContractValidationError"` in its constructor.

**Why:** the brief's Step 1 requires the integration test to assert that `parseContract(...)`
"throws an error whose `name` is `ContractValidationError`". Before this change the class
inherited `Error.prototype.name`, so `error.name` was `"Error"` (only `instanceof` and
`error.constructor.name` identified the type). This is the deferred Task 5 finding
("`ContractValidationError.name` stays 'Error'; `instanceof` works but log triage loses the
type name"). `errors.ts` is one of the files the brief names in its commit list, and the
assignment is standard practice for a typed error — one line, no behavior change otherwise
(the message and the issue list are untouched, so the "never echo the rejected value"
guarantee still holds).

### 3. `packages/contracts/test/index.test.ts` — barrel test (created)

- Imports all 36 public names from `../src/index.ts` and asserts each is defined.
- Round-trip: parses a full `durableEventSchema` fixture, `JSON.stringify`s it, parses the JSON
  text, re-parses it with the schema, and asserts the two results are deep-equal.

### 4. `tests/integration/smoke.test.ts` — cross-package round-trip (modified)

Replaced the placeholder body with the brief's assertions, importing `durableEventSchema`,
`parseContract`, and `agentCapabilityManifestSchema` from `@codehaven/contracts`:

- a valid event fixture and a valid capability manifest both parse through the package's public
  entry point (field-level assertions on the parsed values);
- `parseContract(durableEventSchema, invalidEvent)` throws an error whose `name` is
  `"ContractValidationError"`;
- the imported package exposes `durableEventSchema` as a zod schema (see deviation note below).

## Deviations from the brief (one, deliberate)

**"Assert the imported package exposes `durableEventSchema` as a function (zod schema)."**

In Zod 4 a schema is an *object*, not a callable: `typeof z.object({...}) === "object"`
(verified against the repo's zod 4.6.7). A literal `assert.equal(typeof durableEventSchema,
"function")` would fail against correct code, so the test asserts the same intent in a way
that is true of a zod schema:

```ts
assert.equal(typeof durableEventSchema, "object");
assert.equal(typeof durableEventSchema.parse, "function");
assert.equal(typeof durableEventSchema.safeParse, "function");
```

The test still fails if the export is missing or is not a zod schema. `zod` is deliberately
*not* imported in the integration test (it is not a dependency of `tests/integration` and
adding one is out of scope), so `instanceof z.ZodType` was not available.

Everything else follows the brief verbatim.

## What I tested and the results

| Check | Result |
|---|---|
| `node --test packages/contracts/test/index.test.ts` | 2 pass, 0 fail |
| `node --test tests/integration/smoke.test.ts` | 4 pass, 0 fail |
| `pnpm lint` | exit 0, "Checked 25 files… No fixes applied" |
| `pnpm format:check` | exit 0, "Checked 25 files… No fixes applied" (no reformat needed) |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 81 pass, 0 fail |
| `pnpm test:integration` | 4 pass, 0 fail |
| `pnpm test:e2e` | exit 0 (0 tests — no `tests/e2e` directory yet) |
| `pnpm build` | exit 0; emitted `packages/contracts/dist/index.js` and `packages/contracts/dist/index.d.ts` |
| `grep -rn "from \"@codehaven" packages/contracts/src` | no output — the contracts package imports nothing from other workspace packages |

Extra verification (not committed):

- Barrel export set checked against the brief's list by script: 36 runtime exports, **0 missing,
  0 extra**.
- All 22 type names resolved through `@codehaven/contracts` in a scratch file typechecked by
  `tsc -p tsconfig.test.json` (exit 0); the scratch file was removed afterward.
- The emitted `dist/index.d.ts` (which references `./ids.ts`) was confirmed to resolve for an
  external consumer via `tsc --noEmit` (exit 0).

## TDD Evidence

### RED

Command:

```bash
node --test packages/contracts/test/index.test.ts && node --test tests/integration/smoke.test.ts
```

Output (both fail; expected — the barrel was still `export {}`):

```
file:///home/stanley/Projects/CodeHaven/packages/contracts/test/index.test.ts:4
  ContractValidationError,
  ^^^^^^^^^^^^^^^^^^^^^^^
SyntaxError: The requested module '../src/index.ts' does not provide an export named 'ContractValidationError'
    at #asyncInstantiate (node:internal/modules/esm/module_job:463:21)
✖ packages/contracts/test/index.test.ts (66.216488ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
--- exit: 1 ---

file:///home/stanley/Projects/CodeHaven/tests/integration/smoke.test.ts:4
  agentCapabilityManifestSchema,
  ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
SyntaxError: The requested module '@codehaven/contracts' does not provide an export named 'agentCapabilityManifestSchema'
    at #asyncInstantiate (node:internal/modules/esm/module_job:463:21)
✖ tests/integration/smoke.test.ts (61.47187ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
--- exit: 1 ---
```

**Why this is the expected failure:** the failure is a module-resolution error on the *first*
missing named export of the still-empty barrel, not a logic error in the new tests. The
integration failure names the package specifier `@codehaven/contracts`, proving the cross-package
path itself resolves and only the re-exports are missing.

### GREEN

Command:

```bash
node --test packages/contracts/test/index.test.ts && node --test tests/integration/smoke.test.ts
```

Output:

```
✔ the barrel exports every public name (0.535253ms)
✔ a durable event round-trips through JSON unchanged (2.495909ms)
ℹ tests 2
ℹ pass 2
ℹ fail 0
--- exit: 0 ---

✔ a durable event parses through the package's public entry point (2.414753ms)
✔ a capability manifest parses through the package's public entry point (1.012618ms)
✔ an invalid event throws a ContractValidationError through the public entry point (0.908304ms)
✔ the package exposes durableEventSchema as a zod schema (0.134974ms)
ℹ tests 4
ℹ pass 4
ℹ fail 0
--- exit: 0 ---
```

Output is pristine — no warnings, no skipped tests, no stderr noise.

## Files changed

| File | Change |
|---|---|
| `packages/contracts/src/index.ts` | replaced the `export {};` placeholder with the 36 value + 22 type re-exports |
| `packages/contracts/src/errors.ts` | +1 line: `this.name = "ContractValidationError";` in the constructor |
| `packages/contracts/test/index.test.ts` | created: public-surface test + JSON round-trip test |
| `tests/integration/smoke.test.ts` | replaced the placeholder body with the cross-package round-trip assertions |

No other files were touched. No dependencies were added.

## Self-review findings

- **Completeness:** all 36 value names and all 22 type names from the brief are exported;
  script-verified 0 missing / 0 extra against the brief's list. Each type the brief names
  already existed in its source file, so no source file needed a type added.
- **Quality:** the barrel is a pure re-export surface — one block per source file, exactly as the
  brief dictates. No helpers, no re-exports the brief does not list (notably the `Logger`
  interface from `logging.ts` is *not* re-exported, because the brief does not list it).
- **Discipline:** the only change outside `index.ts` and the two test files is the one-line
  `name` assignment in `errors.ts`, which the brief's integration assertion requires and which
  the brief's own commit list anticipates. No new files beyond the two the brief names, no
  dependencies, no abstractions.
- **Testing:** the tests assert real behavior (parsing, JSON round-trip, typed error identity,
  cross-package resolution), not merely that imports resolve. A missing or misspelled export
  fails loudly at module load *and* in the per-name assertion loop.
- **Fixed before reporting:** confirmed the "as a function" assertion had to be restated for Zod
  4 (documented above) and confirmed the `error.name` gap before writing the integration test.

## Issues or concerns

1. **Brief vs. Zod 4 (minor, resolved):** "exposes `durableEventSchema` as a function" is not
   literally true in Zod 4 (a schema is an object). The test asserts the schema API instead.
   Flagging in case the plan text should be corrected for later plans.
2. **`ContractValidationError.name` (resolved here):** the brief's assertion needed the class to
   set `name`; one line added to `errors.ts`. This also closes the deferred Task 5 finding.
3. **`Logger` type is not re-exported** from the barrel because the brief's list does not include
   it. A consumer that wants to type a logger variable will not find `Logger` in
   `@codehaven/contracts`. Not changed here — the brief is explicit that nothing outside the list
   is exported — but worth a decision in the next plan (CP1.3) if the bridge/extension need it.
4. **`dist/` remains unconsumed** (pre-existing, already logged in `progress.md`): the package
   `exports`/`types` still point at `src/index.ts` while `pnpm build` emits `dist/`. The build
   output is correct and consumable; wiring the export map to `dist/` is a later plan's job.

---

# Fix round 1/1 — final whole-branch review findings

**Commit:** `0e0b6bf` — `fix(contracts): harden contract validation, redaction coverage, and CI hygiene`
**Branch:** `feature/cp1-foundation`

All 11 findings implemented. The plan-mandated behaviour that the review found wrong (items 3
and 4) was changed, as decided by the review.

## Item-by-item

### 1. `logging.ts` — Map entry keys bypass the allow list

**Changed:** the `Map` branch of `redactValueInternal` now applies the allow list to the
stringified entry key, exactly as the object branch does: a key that is not allowed gets the
`REDACTED` constant, an allowed key recurses into the value with the same value rules. The
`toJSON` skip and the `Object.create(null)` accumulator are kept; the `toJSON` skip is applied to
Map entries as well, so a Map keyed `"toJSON"` is dropped rather than emitted (the object branch
already drops it, and the two branches should not disagree).

**Before:** `redactValue({ result: new Map([["prompt", "secret"]]) })` → `{"result":{"prompt":"secret"}}`.
**After:** → `{"result":{"prompt":"[redacted]"}}`.

**Tests:** `packages/contracts/test/logging.test.ts` — "redactValue applies the allow list to Map
entry keys" and "redactValue drops a toJSON Map entry".

### 2. `logging.ts` — home-directory mask misses prefixed paths

**Changed:** the mask is unanchored — `/\/home\/[^/\s]+/g` and `/\/Users\/[^/\s]+/g` — instead of
`(^|[^/\w])\/home\/…`, so `file:///home/<user>/…` and `cwd=/home/<user>/repo` are both masked.
Over-masking is the safe direction, as the finding states.

**Tests:** "redactText masks a home directory inside a file URL" and "redactText masks a home
directory after an equals sign" (plus the pre-existing "masks a home directory after a non-path
character", which already covered the `cwd=` form).

### 3. `events.ts` — the byte-cap refine throws an untyped error  *(plan-mandated behaviour changed)*

**Changed:** the byte measurement moved into a `payloadBytes(payload)` helper that returns
`Number.POSITIVE_INFINITY` when `JSON.stringify` throws, and the refine now reads
`payloadBytes(event.payload) <= EVENT_PAYLOAD_MAX_BYTES`. The accepted set is unchanged; a
cyclic or BigInt payload is now rejected with a `ContractValidationError` instead of letting a
raw `TypeError` escape `safeParse`.

**Tests:** `packages/contracts/test/events.test.ts` — "durableEventSchema rejects a cyclic payload
with a typed error" and "durableEventSchema rejects a BigInt payload with a typed error" (both
assert `error instanceof ContractValidationError`).

### 4. `schemas.ts` — `isoTimestampSchema` accepts impossible instants  *(plan-mandated behaviour changed)*

**Changed:** the UTC-`Z` regex is unchanged; a refine now requires the value to parse to a finite
time **and** to round-trip on its date part
(`new Date(parsed).toISOString().slice(0, 10) === value.slice(0, 10)`). The `Number.isNaN` guard
runs first, so `toISOString()` is never called on an invalid date. `"2026-13-45T99:99:99Z"`
(NaN), `"2026-02-30T10:00:00Z"` (rolls over to March 2) and `"2026-10-19T24:00:00Z"` (rolls over
to the next day) are rejected; a real instant is accepted.

**Tests:** `packages/contracts/test/schemas.test.ts` — "isoTimestampSchema rejects impossible
instants" and "isoTimestampSchema accepts a real instant" (including the leap day
`2024-02-29T00:00:00Z`).

### 5. `errors.ts` — `errorEnvelopeSchema.details` is uncapped

**Changed:** `details` is now capped at 32 keys and 4096 serialized bytes by a refine
(`detailsWithinLimits`). A `details` value that cannot be serialized (cyclic, BigInt) fails
closed: it is rejected, and the schema never throws. The file gained the same file-scoped
`/// <reference types="node" />` as `events.ts`, because the byte cap uses `Buffer.byteLength`;
the emitted `dist/errors.d.ts` carries no Node type requirement (verified).

**Tests:** `packages/contracts/test/errors.test.ts` — "errorEnvelopeSchema accepts a small
details object", "rejects details with too many keys", "rejects details over the byte cap", and
"rejects details that cannot be serialized".

### 6. `index.ts` — export the `Logger` type

**Changed:** `export type { Logger } from "./logging.ts";` added to the barrel's type-only
re-exports. This is the only change to the public export list, and it matches the review
instruction.

### 7. New `packages/contracts/test/strict.test.ts` — pin unknown-key rejection

**Created:** one table-driven test ("every strict object schema rejects an undeclared key") over
11 cases: `workspaceIdentitySchema`, `indexHitSchema`, `contextManifestSchema`,
`contextManifestSchema.entries[]` (the nested entry object), `snapshotMetadataSchema`,
`durableEventSchema`, `eventCursorSchema`, `errorEnvelopeSchema`, `agentCapabilitiesSchema`,
`agentCapabilityManifestSchema`, `agentEventSchema`. Each case carries a valid fixture and the
same fixture with one undeclared key; the test asserts the valid fixture is accepted **and** the
mutated one is rejected, so a failure cannot be blamed on a malformed fixture.

### 8. `packages/contracts/test/index.test.ts` — detect EXTRA exports too

**Changed:** the barrel test now imports the namespace (`import * as contracts`) and compares
`Object.keys(contracts).sort()` against one expected list of the 36 public names, so a missing
*and* an extra export fail. The type-only exports are covered by a separate compile-time
witness: a `PublicTypes` tuple alias naming all 23 type exports (including `Logger`).

### 9. Tooling — the `organizeImports` assist never runs

**Changed:** the root `lint` script is now `biome check --formatter-enabled=false .`. Biome
2.5.15 **accepts** `--formatter-enabled=false` (verified: the flag runs and reports), so the
fallback to plain `biome check .` was not needed. The import-organization fix pass ran once
(`biome check --write --formatter-enabled=false .`, "Fixed 5 files"), so no assist violation
remains; the formatter is still a separate step (`pnpm format` / `pnpm format:check`).

Note: the fix pass re-ordered the barrel's export blocks into Biome's canonical order and
sorted the specifiers inside each block. The exported **set** is unchanged — 36 value names plus
23 type names — and `index.test.ts` pins that set.

### 10. `.github/workflows/ci.yml` — least-privilege permissions

**Changed:** `permissions: read-all` added at the workflow level.

### 11. `AGENTS.md` — dependency/update policy and versioning rules

**Changed:** a new "### Dependency and update policy" section (exact-version pinning, committed
lockfile + `--frozen-lockfile`, one-commit-per-bump with the full check set, ADR required for a
new `packages/contracts` runtime dependency, `0.1.x` versioning with a `schemaVersion` bump for a
breaking wire-shape change) plus a new "### Open CP1.1 items (need a human decision)" section
recording the two items that need a human and must not be invented: the `CODEOWNERS` file (needs
the real GitHub org/team handle) and the `SECURITY.md` security-reporting contact. The
"Architecture constraints" section was not touched.

## Covering tests — RED (pre-fix code) and GREEN

### RED — the new tests fail against the pre-fix sources

The four changed source files were restored from `HEAD` (`git checkout HEAD -- …`) with the new
tests in place, and the suites were run:

```
$ node --test packages/contracts/test/logging.test.ts packages/contracts/test/events.test.ts \
    packages/contracts/test/schemas.test.ts packages/contracts/test/errors.test.ts
✖ errorEnvelopeSchema rejects details with too many keys (0.913032ms)
✖ errorEnvelopeSchema rejects details over the byte cap (0.238189ms)
✖ errorEnvelopeSchema rejects details that cannot be serialized (0.222363ms)
✖ durableEventSchema rejects a cyclic payload with a typed error (16.228501ms)
✖ durableEventSchema rejects a BigInt payload with a typed error (0.507716ms)
✖ redactText masks a home directory inside a file URL (1.135187ms)
✖ redactValue applies the allow list to Map entry keys (0.335368ms)
✖ redactValue drops a toJSON Map entry (0.165072ms)
✖ isoTimestampSchema rejects impossible instants (0.76848ms)
```

Nine of the ten new behaviour tests fail on the old code; the tenth ("masks a home directory
after an equals sign") is a pin for the `cwd=` form the old mask already handled. The two new
guard tests were checked the same way:

```
$ # indexHitSchema temporarily changed from z.strictObject to z.object
✖ AssertionError [ERR_ASSERTION]: indexHitSchema accepts an undeclared key

$ # a stray `export const strayExport = 1;` appended to the barrel
✖ AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal
```

so the strict table and the extra-export check both fail when the property they guard is
removed.

### GREEN — the full check set on the fixed code

```
$ pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e && pnpm lint && pnpm format:check && pnpm build
$ tsc --build && tsc -p tsconfig.test.json
ℹ pass 104
ℹ fail 0
ℹ pass 4
ℹ fail 0
ℹ fail 0
$ biome check --formatter-enabled=false .
Checked 26 files in 9ms. No fixes applied.
$ biome format .
Checked 26 files in 5ms. No fixes applied.
$ tsc --build
=== chain exit: 0 ===
```

`pnpm test` 104 pass / 0 fail (81 before this round, +23 new), `pnpm test:integration` 4 pass /
0 fail, `pnpm test:e2e` 0 tests / exit 0, `pnpm lint` and `pnpm format:check` clean, `pnpm build`
emits `packages/contracts/dist/index.js` and `packages/contracts/dist/index.d.ts`.

## Files changed in this round

| File | Change |
|---|---|
| `packages/contracts/src/logging.ts` | allow list applied to Map entry keys; unanchored home-directory mask |
| `packages/contracts/src/events.ts` | `payloadBytes` helper; byte-cap refine no longer throws |
| `packages/contracts/src/schemas.ts` | `isoTimestampSchema` real-instant refine |
| `packages/contracts/src/errors.ts` | `details` key and byte caps; node type reference |
| `packages/contracts/src/index.ts` | `export type { Logger }` added; export blocks re-ordered by the Biome assist |
| `packages/contracts/test/logging.test.ts` | Map allow-list, toJSON Map entry, file-URL and `cwd=` mask tests |
| `packages/contracts/test/events.test.ts` | cyclic and BigInt payload typed-error tests |
| `packages/contracts/test/schemas.test.ts` | impossible-instant and real-instant tests |
| `packages/contracts/test/errors.test.ts` | `details` cap tests (small, too many keys, too many bytes, unserializable) |
| `packages/contracts/test/index.test.ts` | rewritten: exact export set + compile-time type witness |
| `packages/contracts/test/strict.test.ts` | **created** — table-driven unknown-key rejection for 11 strict shapes |
| `package.json` | `lint` script now `biome check --formatter-enabled=false .` |
| `.github/workflows/ci.yml` | `permissions: read-all` |
| `AGENTS.md` | dependency/update policy section; two open CP1.1 items recorded |

No dependency was added. `tests/integration/smoke.test.ts` needed no change and was not touched.

## Self-review findings (this round)

- **The new tests are not vacuous:** every new behaviour test was run against the pre-fix
  sources and failed there (RED evidence above).
- **The accepted sets did not widen:** the byte-cap refine, the `details` cap, the timestamp
  refine, and the Map allow list all only *reject* more; the pre-existing "accepts a payload
  exactly at the byte cap" and "accepts a small details object" tests still pass.
- **The public export list** is 36 value names + 23 type names (the 22 from Task 8 plus
  `Logger`), pinned by `index.test.ts`; the Biome assist only re-ordered the blocks.
- **Scope:** only the files the review listed were changed; the "Architecture constraints"
  section of `AGENTS.md` is untouched.

## Concerns (this round)

1. **`biome check` is now the lint gate, so the assist is enforced.** Any future import-order
   drift fails `pnpm lint` (and CI). The fix was applied in one pass, so the tree is clean.
2. **The barrel's block order changed** (Biome's canonical order, not the Task 8 brief's
   order). The export set is identical; the brief's ordering is a formatting preference that the
   now-enforced assist overrides.
3. **ISO timestamps are now stricter:** a timestamp whose date part rolls over is rejected. If
   any producer emits a rolled-over instant today, it will start failing validation — that is
   the point of the finding, but it is a behaviour change for existing producers.
4. **CODEOWNERS and the SECURITY.md contact remain OPEN** — both need a human decision and were
   deliberately not invented; they are recorded in `AGENTS.md`.
