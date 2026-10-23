# Task 5 Report: Error envelope and contract validation error (`packages/contracts/src/errors.ts`)

**Status:** DONE
**Branch:** `feature/cp1-foundation`
**Commits:** `0dd9c5c` feat(contracts): add error envelope and typed validation error

---

## What I implemented

`packages/contracts/src/errors.ts` — the error contract, with exactly one responsibility (the error envelope + the typed validation failure it raises) and no extra helpers:

| Export | Kind | Notes |
| --- | --- | --- |
| `errorCodeSchema` | schema | `z.enum([...])` over the 8 codes the brief lists |
| `errorEnvelopeSchema` | schema | `z.strictObject({ code, message, correlationId?, details? })` |
| `ContractValidationError` | class | `extends Error`, message fixed at `"contract validation failed"`, carries `readonly issues` |
| `parseContract` | function | `parseContract<T>(schema: z.ZodType<T>, value: unknown): T` — returns `result.data` or throws |
| `ErrorCode` | type | `z.infer<typeof errorCodeSchema>` |
| `ErrorEnvelope` | type | `z.infer<typeof errorEnvelopeSchema>` |

Schemas are verbatim from the brief: `message` is `z.string().min(1).max(500)`, `correlationId` is `uuidSchema.optional()`, `details` is `z.record(z.string(), z.unknown()).optional()`.

### The redaction property

This is the property the task exists for: **a rejected value is never echoed back.**

- `ContractValidationError`'s `super()` message is the constant `"contract validation failed"` — it carries no value, no path, no issue count.
- `parseContract` maps zod issues to exactly `{ path: issue.path.join("."), message: issue.message }` — the path is the *location* of the failure, the message is the schema's own static string. The offending `issue.input` (zod keeps the rejected value on the issue) is deliberately dropped and never copied into our issue objects.
- The brief's premise that "zod's default messages never embed the received value" holds for zod 4.6.7. I verified it directly against the installed version before writing code, rather than assuming:

```
$ node --input-type=module -e '...errorEnvelopeSchema.safeParse({ code: "nope", message: "token sk-..." })'
message: "Invalid option: expected one of \"unauthorized\"|\"forbidden\"|...|\"internal\""
```

zod 4 replaced zod 3's `Invalid enum value. Expected 'a' | 'b', received 'c'` with `Invalid option: expected one of ...` — the received value is no longer interpolated. The other message shapes are equally static (`Too big: expected string to have <=500 characters`, `Invalid input: expected string, received undefined`, `Unrecognized key: "extra"`).

### Deviations from the brief

None. The brief's "Consumes: `uuidSchema` from `../src/ids.ts`" path is relative to the test directory; from inside `src/` the import is `./ids.ts`, matching `schemas.ts` and `events.ts`. No other delta.

## What I tested and the results

`packages/contracts/test/errors.test.ts` — 8 tests, all passing. Coverage against the brief's list:

| Brief assertion | Test |
| --- | --- |
| `parse({ code: "forbidden", message, correlationId })` succeeds | accepts a forbidden envelope with a correlation id |
| `safeParse({ code: "not_a_code", message })` → `false` | rejects codes outside the enum |
| `safeParse({ code: "forbidden" })` → `false` (message required) | requires a message |
| `safeParse({ code: "forbidden", message: "x".repeat(501) })` → `false` | caps the message at 500 characters |
| `safeParse({ code: "forbidden", message: "x", extra: 1 })` → `false` (strict) | rejects undeclared keys |
| `parseContract(schema, valid)` returns the parsed value | returns the parsed value |
| throws `ContractValidationError` with non-empty `{ path, message }` issues | throws ContractValidationError with path and message issues |
| issues do not contain the rejected value (`sk-...` or `nope`) | does not echo the rejected value |
| `error instanceof ContractValidationError` (not a raw `ZodError`) | asserted in both throwing tests |

Additional coverage beyond the brief's list (each verifies a documented behavior of an exported name):

- `errorCodeSchema` itself accepts `"forbidden"` and rejects `"not_a_code"` — the brief lists `errorCodeSchema` as a produced export but only asserts it through the envelope.
- The message cap is **inclusive**: exactly 500 characters is accepted, 501 is rejected. The brief only tests the over-cap case, so an off-by-one `max(499)` would silently shrink the contract with no test failing.
- The thrown error's `message` is exactly `"contract validation failed"`.

Both cap-boundary assertions are meaningful: I verified them by mutation (changing `.max(500)` to `.max(499)` fails the 500-char assertion).

### Package checks

```
pnpm typecheck    → exit 0
pnpm test         → exit 0  (41 tests, 41 pass, 0 fail)
pnpm lint         → exit 0  (1 pre-existing biome config deprecation info, unrelated to this task)
pnpm format:check → exit 0
```

The lint output's single `info` is a pre-existing `biome.json` deprecation notice about the `recommended` field (`biome.json:20:13`), present before my change and not caused by it. Linting and formatting my two files alone reports no diagnostics and no fixes.

## TDD Evidence

### RED

```
$ node --test packages/contracts/test/errors.test.ts
node:internal/modules/esm/resolve:272
    throw new ERR_MODULE_NOT_FOUND;
          ^
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  '/home/stanley/Projects/CodeHaven/packages/contracts/src/errors.ts'
  imported from /home/stanley/Projects/CodeHaven/packages/contracts/test/errors.test.ts
    at finalizeResolution (node:internal/modules/esm/resolve:272:11)
    ...
    code: 'ERR_MODULE_NOT_FOUND',
    url: 'file:///home/stanley/Projects/CodeHaven/packages/contracts/src/errors.ts'
✖ packages/contracts/test/errors.test.ts (53.383153ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Expected: the brief names `../src/errors.ts` as the module under test and it does not exist yet, so `ERR_MODULE_NOT_FOUND` is the correct and only failure.

### GREEN

```
$ node --test packages/contracts/test/errors.test.ts
✔ errorEnvelopeSchema accepts a forbidden envelope with a correlation id (1.898325ms)
✔ errorCodeSchema rejects codes outside the enum (0.214342ms)
✔ errorEnvelopeSchema requires a message (0.11815ms)
✔ errorEnvelopeSchema caps the message at 500 characters (0.201611ms)
✔ errorEnvelopeSchema rejects undeclared keys (0.103593ms)
✔ parseContract returns the parsed value (0.511496ms)
✔ parseContract throws ContractValidationError with path and message issues (0.683623ms)
✔ parseContract does not echo the rejected value (0.219646ms)
ℹ tests 8
ℹ suites 0
ℹ pass 8
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 108.921823
```

Output is pristine — no warnings, no skipped tests.

### Full suite

```
$ pnpm test
ℹ tests 41
ℹ pass 41
ℹ fail 0
```

## Files changed

- `packages/contracts/src/errors.ts` (new, 53 lines) — the error contract.
- `packages/contracts/test/errors.test.ts` (new, 89 lines) — 8 tests.

No other files were modified. No dependencies added. No barrel file. `packages/contracts/src/index.ts` is untouched — Task 8 owns the root re-export.

## Self-review findings

- **Completeness** — every export the brief names is present and behaves as specified: `errorCodeSchema`, `errorEnvelopeSchema`, `ContractValidationError`, `parseContract`, `ErrorCode`, `ErrorEnvelope`. All nine of the brief's test assertions are covered by named tests.
- **Quality** — smallest correct implementation: one file, one class, one function, no helper wrappers, no speculative error codes, no extra envelope fields. The exported names match the brief's spelling exactly so Task 8's root re-export can rely on them.
- **Discipline** — touched only the two files the brief names. No `enum`, no `namespace`, no parameter properties (the class declares `readonly issues` explicitly and assigns in the constructor body — erasable under `erasableSyntaxOnly`). No dependency added.
- **Testing** — tests assert real behavior (parse outcomes, thrown type, issue shape, and the absence of a secret in the serialized issues) rather than restating the implementation. The cap-boundary test was mutation-verified. Output is pristine.

Two things I considered and deliberately did **not** do, since the brief does not specify them:

- `ContractValidationError.name` is left as the inherited `"Error"` — setting `this.name = "ContractValidationError"` would be a friendlier debugging experience, but it is an unspecified addition. Consumers should use `instanceof`, which the brief's own test does.
- `issue.path.join(".")` yields `""` for a root-level issue (e.g. the strict-object unrecognized-key case). This follows the brief's expression verbatim; a root-level failure is reported as path `""`, which still identifies the envelope as the failing location.

## Issues and concerns

1. **The brief's redaction premise depends on zod's message wording, and it holds — but only in zod 4.** zod 3's default enum message was `Invalid enum value. Expected 'a' | 'b', received 'c'`, which *did* interpolate the received value. zod 4.6.7 (the pinned version) does not. If this package is ever downgraded to zod 3, the redaction test would fail loudly — which is the desired behavior, and the test is the guard that makes the dependency safe. No code change needed today.

2. **Unrecognized *keys* are echoed by zod** (`Unrecognized key: "extra"`). That is the key name, not the value, and it comes from zod's own message rather than our issue mapping — so the brief's redaction rule ("never echo the rejected value") holds. Flagging it because a caller could learn the *name* of an undeclared field from an error, and if field names are ever considered sensitive, that would need a schema-level override. Nothing to do for this task.

3. **`details` is `z.record(z.string(), z.unknown())` and untyped on the value side** — exactly as the brief specifies. A consumer that needs to validate `details` must do so with its own schema; `parseContract` on the envelope only guarantees `details` is a string-keyed object. Expected, not a defect.
