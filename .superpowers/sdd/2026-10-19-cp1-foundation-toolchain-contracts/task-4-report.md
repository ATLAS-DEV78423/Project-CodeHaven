# Task 4 Report: Durable event envelope (`packages/contracts/src/events.ts`)

**Status:** DONE
**Branch:** `feature/cp1-foundation`
**Commits:** `b002bd0` feat(contracts): add durable event envelope and cursor schemas, `7d40437` test(contracts): cover payload cap boundaries

---

## What I implemented

`packages/contracts/src/events.ts` — the durable event contract, with exactly one responsibility (the event envelope) and no extra helpers:

| Export | Kind | Notes |
| --- | --- | --- |
| `EVENT_PAYLOAD_MAX_BYTES` | const | `65_536` (64 KiB) |
| `EVENT_PAYLOAD_MAX_KEYS` | const | `64` |
| `eventSchemaVersionSchema` | schema | `z.literal(1)` — the only supported version |
| `eventTypeSchema` | schema | `z.string().min(1).max(64).regex(/^[a-z]+(?:\.[a-z_]+)+$/)` |
| `durableEventSchema` | schema | `z.strictObject({...})` + two `.refine()` guards (key cap, byte cap) |
| `eventCursorSchema` | schema | `z.strictObject({ workspaceId, lastSequence })` |
| `DurableEvent` | type | `z.infer<typeof durableEventSchema>` |
| `EventCursor` | type | `z.infer<typeof eventCursorSchema>` |

All names and limits match the brief verbatim, so Task 8's root re-export can rely on them.

### Deviations from the brief (1, deliberate)

**The brief's `Buffer.byteLength` line does not compile as written.** The brief states: *"If `Buffer` typing is unavailable in the package's tsconfig, use `new TextEncoder().encode(...)` — but `@types/node` is a dev dependency of the package, so `Buffer` is available."* That last premise is false in this repo.

Root cause: **TypeScript 6 dropped automatic `@types` package inclusion.** In TS 6, `getAutomaticTypeDirectiveNames` returns `options.types ?? []` unless `"types": ["*"]` is explicit — so `packages/contracts/tsconfig.json`, which sets no `types` field, resolves **no** Node globals at all. The root `tsconfig.test.json` works only because it explicitly sets `"types": ["node"]`.

Verified: `process`, `TextEncoder`, `Buffer`, and even `import "node:buffer"` all fail with `TS2591` in the package build, and `Buffer` is absent from the emitted `.d.ts`/`.js`. `TextEncoder` is no escape hatch either — it is declared in `lib.dom.d.ts`, and the package's `lib` is `["ES2023"]` with no DOM.

**Fix (scoped to the file the brief names):** a file-level `/// <reference types="node" />` at the top of `events.ts`, with a comment explaining why. This keeps `Buffer.byteLength` exactly as the brief specifies while not touching `packages/contracts/tsconfig.json` (a file the brief does not name). It also keeps the reference local — the emitted `.d.ts` has no Node dependency, so downstream consumers of `packages/contracts` are unaffected.

Note the package's own `tsconfig.json` remains without a `types` field. If a later task needs Node globals in another package source file, the cleaner systemic fix is `"types": ["node"]` in `packages/contracts/tsconfig.json` — but that is a repo-wide decision outside this task's file scope, so I left it alone and flagged it here instead.

## What I tested and the results

`packages/contracts/test/events.test.ts` — 16 tests, all passing. Coverage against the brief's list:

| Brief assertion | Test |
| --- | --- |
| Canonical envelope parses | accepts a durable event envelope |
| `sessionId` optional | accepts an event without a session scope |
| `schemaVersion: 2` rejected | rejects unknown schema versions |
| `schemaVersion: "1"` rejected | rejects unknown schema versions |
| `type: "Snapshot.Published"` rejected | rejects event types that are not lowercase dotted |
| `type: "notdotted"` rejected | rejects event types that are not lowercase dotted |
| `sequence: -1` rejected | rejects non-integer or negative sequences |
| `sequence: 1.5` rejected | rejects non-integer or negative sequences |
| `extra: true` rejected (strict) | rejects undeclared envelope keys |
| Payload byte cap exceeded | rejects payloads over the byte cap |
| Payload key cap exceeded | rejects payloads over the key cap |
| Non-UTC timestamp rejected | rejects timestamps that are not UTC |
| Cursor parses / `lastSequence: -1` rejected | eventCursorSchema accepts a cursor and rejects a negative sequence |

Additional coverage beyond the brief's list (each verifies a documented behavior of an exported name):

- `payload` defaults to `{}` when absent (the brief's Step 3 requirement, `z.record(...).default({})`).
- `eventSchemaVersionSchema` accepts only `1`.
- `eventTypeSchema` accepts lowercase dotted types.
- `EVENT_PAYLOAD_MAX_BYTES` / `EVENT_PAYLOAD_MAX_KEYS` are the documented limits.
- **Cap boundaries are inclusive** — a payload of exactly `EVENT_PAYLOAD_MAX_BYTES` serialized bytes and exactly `EVENT_PAYLOAD_MAX_KEYS` keys is accepted.

That last pair is a deliberate addition: the brief only tests over-cap rejection, so an off-by-one `<` instead of `<=` would silently shrink the contract to 65535 bytes / 63 keys without any test failing. I verified these two tests are meaningful by mutation: flipping both `<=` to `<` in the source makes exactly those two tests fail, and restoring `<=` makes them pass again.

I also confirmed the inferred types at the type level (via a temporary compile-only file, since removed): `DurableEvent["sessionId"]` is `SessionId | undefined`, `DurableEvent["payload"]` is `Record<string, unknown>`, `DurableEvent["schemaVersion"]` is the literal `1`, and `EventCursor["lastSequence"]` is `number`.

### Package checks

```
pnpm typecheck    → exit 0
pnpm test         → exit 0  (33 tests, 33 pass, 0 fail)
pnpm lint         → exit 0  (1 pre-existing biome config deprecation info, unrelated to this task)
pnpm format:check → exit 0
```

The lint output's single `info` is a pre-existing `biome.json` deprecation notice about the `recommended` field (`biome.json:20:13`), present before my change and not caused by it.

## TDD Evidence

### RED

```
$ node --test packages/contracts/test/events.test.ts
node:internal/modules/esm/resolve:272
    throw new ERR_MODULE_NOT_FOUND;
          ^
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  '/home/stanley/Projects/CodeHaven/packages/contracts/src/events.ts'
  imported from /home/stanley/Projects/CodeHaven/packages/contracts/test/events.test.ts
    at finalizeResolution (node:internal/modules/esm/resolve:272:19)
    ...
    code: 'ERR_MODULE_NOT_FOUND',
✖ packages/contracts/test/events.test.ts (58.313437ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Expected: the brief names `../src/events.ts` as the module under test, and it does not exist yet — so `ERR_MODULE_NOT_FOUND` is the correct and only failure.

### GREEN

```
$ node --test packages/contracts/test/events.test.ts
✔ durableEventSchema accepts a durable event envelope
✔ durableEventSchema accepts an event without a session scope
✔ durableEventSchema defaults an absent payload to an empty object
✔ durableEventSchema rejects unknown schema versions
✔ durableEventSchema rejects event types that are not lowercase dotted
✔ durableEventSchema rejects non-integer or negative sequences
✔ durableEventSchema rejects undeclared envelope keys
✔ durableEventSchema rejects payloads over the byte cap
✔ durableEventSchema accepts a payload exactly at the byte cap
✔ durableEventSchema rejects payloads over the key cap
✔ durableEventSchema accepts a payload exactly at the key cap
✔ durableEventSchema rejects timestamps that are not UTC
✔ eventSchemaVersionSchema accepts only version 1
✔ eventTypeSchema accepts lowercase dotted types
✔ eventCursorSchema accepts a cursor and rejects a negative sequence
✔ payload caps are the documented limits
ℹ tests 16
ℹ pass 16
ℹ fail 0
```

Output is pristine — no warnings, no skipped tests.

An intermediate RED was also observed and resolved during implementation: with `events.ts` written as the brief specifies, `pnpm typecheck` failed with `packages/contracts/src/events.ts(34,16): error TS2591: Cannot find name 'Buffer'`, which is what led to the `/// <reference types="node" />` fix documented above.

## Files changed

- `packages/contracts/src/events.ts` (new, 50 lines) — the event contract.
- `packages/contracts/test/events.test.ts` (new, 118 lines) — 16 tests.

No other files were modified. No dependencies added. No barrel file. `packages/contracts/src/index.ts` is untouched — Task 8 owns the root re-export.

## Self-review findings

- **Completeness** — every schema, constant, type export, and test assertion the brief names is present and behaves as specified. Verified the runtime export list is exactly `EVENT_PAYLOAD_MAX_BYTES, EVENT_PAYLOAD_MAX_KEYS, durableEventSchema, eventCursorSchema, eventSchemaVersionSchema, eventTypeSchema`, and the two inferred types via type-level assertions.
- **Quality** — smallest correct implementation: one file, no helper functions, no speculative fields, no barrel. `durableEventSchema` uses the exact schema and refine chain the brief specifies; the only delta is the type-reference line required to compile it.
- **Discipline** — touched only the two files the brief names. Did not modify `packages/contracts/tsconfig.json`, `packages/contracts/src/index.ts`, or any other package.
- **Testing** — tests assert real behavior, not restatements of implementation. The two cap-boundary tests were mutation-verified to fail on an off-by-one. Output is pristine.

## Issues and concerns

1. **`Buffer` typing required a `/// <reference types="node" />` (deviation, documented above).** The brief's stated premise that `@types/node` being a devDependency makes `Buffer` available is incorrect under TypeScript 6's no-auto-`@types` behavior. The reference directive is scoped to `events.ts` and does not leak into the emitted `.d.ts`. A reviewer may prefer the systemic fix (`"types": ["node"]` in `packages/contracts/tsconfig.json`); that touches a file outside this brief's scope, so I flagged rather than made it.

2. **Cyclic payloads throw instead of returning a validation error.** `JSON.stringify` on a self-referencing payload raises `TypeError: Converting circular structure to JSON` out of `safeParse`, rather than yielding `{ success: false }`. I confirmed this behavior with a direct probe. In practice the envelope arrives over the wire as JSON (already acyclic) and payloads are built from JSON-serializable values, so this is unlikely to be reachable. I did **not** add a guard, because the brief specifies the refine expression exactly and adding a try/catch or a replacer would be unrequested scope. Flagging it as a known edge for the API/bridge layers that construct events.

3. **`Buffer` at runtime.** The contracts package is consumed by the extension, bridge, and API processes. All three are Node/Bun-based per the roadmap (browser clients are explicitly out of MVP), so `Buffer` is available at runtime everywhere. If a future browser target consumes this package, the byte-cap refine would need `TextEncoder` instead — a one-line swap, deliberately not pre-empted here.
