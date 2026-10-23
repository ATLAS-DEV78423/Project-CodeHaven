# Task 7 Report — Redaction and structured logging (`packages/contracts/src/logging.ts`)

**Status:** DONE
**Commit:** `e61e57e` — `feat(contracts): add redaction rules and structured logger`
**Branch:** `feature/cp1-foundation`

## What I implemented

`packages/contracts/src/logging.ts` — redaction rules plus the structured logger. No zod, no new
dependencies; plain TypeScript.

- `export const REDACTED = "[redacted]";`
- `const SECRET_VALUE_PATTERNS: RegExp[]` — the five literals from the brief, verbatim.
- `const DENIED_KEYS` — the 28-entry set from the brief, verbatim; matched with `key.toLowerCase()`.
  `code`, `result`, `status`, `count`, `durationMs`, `id`, `event`, `level`, `ts` are absent from the
  set and therefore not denied.
- `export function redactText(text: string): string` — applies every secret pattern with
  `"[redacted]"`, then masks home-directory prefixes with `"[home]"` using the brief's
  `/(^|\s)\/home\/[^/\s]+/g` → `"$1[home]"` and `/(^|\s)\/Users\/[^/\s]+/g` → `"$1[home]"`.
- `export function redactValue(value: unknown): unknown` — recursive: strings go through
  `redactText`, arrays map over `redactValue`, plain objects redact denied keys wholesale and
  recurse into the rest, and numbers/booleans/`null` pass through. The input is never mutated
  (new objects and arrays are built).
- `export interface Logger` — `debug`/`info`/`warn`/`error`, each `(event, fields?) => void`.
- `export function createLogger(sink: (line: string) => void): Logger` — one JSON line per call:
  `JSON.stringify({ ts: new Date().toISOString(), level, event, ...redactValue(fields ?? {}) })`,
  with `event` capped at 64 characters and `redactValue` applied to the fields before merging.

Exported names are exactly `REDACTED`, `redactText`, `redactValue`, `Logger`, `createLogger` —
matching the brief, so Task 8 can re-export them from the package root unchanged.

## One deliberate deviation (behavioral, not structural)

The brief's `SECRET_VALUE_PATTERNS` literals carry no `g` flag. A direct `.replace()` with a
non-global regex replaces only the **first** match, so a line carrying two secrets would leak the
second one — a real hole in a module whose whole job is "a secret must never reach a log line".

I kept the constant byte-identical to the brief and compiled a global copy of each pattern at
replacement time:

```ts
redacted = redacted.replace(new RegExp(pattern.source, `${pattern.flags}g`), REDACTED);
```

The specified regexes, their order, their flags, and the denial semantics are unchanged; only the
number of occurrences redacted is stricter (all of them instead of one). This is pinned by the test
`redactText removes every occurrence of a secret`. Flagging it here because the brief said
"Exactly".

## What I tested and the results

`packages/contracts/test/logging.test.ts` — 18 tests, all green. It covers every assertion the
brief lists (sk- key, AWS key id, GitHub token, PEM private key, bearer token, `/home/...`,
`/Users/...`, denied `prompt` key, value-based redaction under `note`, recursive `nested.secret`,
`keep` untouched, `code` not denied, the single-JSON-line logger output, and the `ts` field shape)
plus three assertions for requirements the brief states but did not list as test cases: the
no-mutation guarantee, the 64-character event cap, and multi-occurrence secret redaction.

```
ℹ tests 18
ℹ pass 18
ℹ fail 0
```

## TDD Evidence

### RED

Command: `node --test packages/contracts/test/logging.test.ts`

```
node:internal/modules/esm/resolve:272
  throw new ERR_MODULE_NOT_FOUND;
        ^
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/stanley/Projects/CodeHaven/packages/contracts/src/logging.ts' imported from /home/stanley/Projects/CodeHaven/packages/contracts/test/logging.test.ts
    code: 'ERR_MODULE_NOT_FOUND',
✖ packages/contracts/test/logging.test.ts (57.676204ms)
ℹ tests 1
ℹ fail 1
```

Expected: the test file imported `../src/logging.ts`, which did not exist yet.

### GREEN

Command: `node --test packages/contracts/test/logging.test.ts`

```
✔ REDACTED is the redaction placeholder (0.572886ms)
✔ redactText removes a secret key (0.428389ms)
✔ redactText removes an AWS access key id (0.078336ms)
✔ redactText removes a GitHub token (0.070784ms)
✔ redactText removes a PEM private key block (0.071545ms)
✔ redactText removes a bearer token (0.072623ms)
✔ redactText masks a Linux home directory (0.077214ms)
✔ redactText masks a macOS home directory (0.112757ms)
✔ redactText removes every occurrence of a secret (0.084871ms)
✔ redactValue replaces a denied key wholesale (0.150852ms)
✔ redactValue redacts a secret-shaped value under an innocent key (0.088787ms)
✔ redactValue redacts nested objects recursively (0.077285ms)
✔ redactValue keeps ordinary values (0.051492ms)
✔ redactValue keeps result codes (0.052881ms)
✔ redactValue does not mutate its input (0.437907ms)
✔ createLogger emits one JSON line with redacted fields (0.335011ms)
✔ createLogger stamps an ISO timestamp (0.179626ms)
✔ createLogger caps the event name at 64 characters (0.082865ms)
ℹ tests 18
ℹ pass 18
ℹ fail 0
```

### Package checks

Command: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check` → exit 0 for every stage.

```
$ tsc --build && tsc -p tsconfig.test.json
$ node --test "packages/*/test/**/*.test.ts"
ℹ tests 71
ℹ pass 71
ℹ fail 0
$ biome lint .
Checked 24 files in 5ms. No fixes applied.
$ biome format .
Checked 24 files in 2ms. No fixes applied.
ALL_CHECKS_EXIT_0
```

No formatting changes were needed; `pnpm format` was never run.

## Files changed

- `packages/contracts/src/logging.ts` (new)
- `packages/contracts/test/logging.test.ts` (new)

No other file was touched. `packages/contracts/dist/` is gitignored, so the build output is not part
of the commit.

## Self-review findings

- **Completeness** — every export, constant, and assertion the brief names is present and behaves as
  specified. I verified the deny-list programmatically against the brief: `deny list equal: true`,
  no missing and no extra entries.
- **Exports** — `Object.keys(module)` is exactly `REDACTED, createLogger, redactText, redactValue`
  (`Logger` is a type-only export, so it has no runtime key). Names match the brief's spelling.
- **Case-insensitivity** — spot-checked that `Prompt`, `API_KEY`, and `apiKey` are all denied.
- **Discipline** — no zod, no barrel file, no extra helpers beyond the two internal constants
  (`MAX_EVENT_LENGTH`, `LogLevel`) and no speculative rules. Only the two named files exist.
- **Testing** — the tests assert real behavior on the public API; output is pristine, no warnings,
  no skipped or todo tests.
- **Behavior spot-checks** — arrays recurse, numbers/booleans/`null` pass through, and a redacted
  input object is unchanged after the call.

Fixed during self-review: none outstanding. The global-replacement issue described above was
identified and resolved before the commit.

## Issues or concerns

1. **Global replacement deviates from the brief's literal regex list** (the patterns lack `g`). The
   constants are verbatim; only the replacement loop is stricter so that a second secret in the same
   line cannot survive. If the reviewer prefers strict literal fidelity, the one-line change is
   `redacted.replace(pattern, REDACTED)` — but that reintroduces the leak.
2. **`redactValue` treats any non-null object as a plain object.** A `Date` or `Map` in a log field
   would serialize as `{}`. I chose the loose check on purpose: a strict prototype check
   (`Object.getPrototypeOf(v) === Object.prototype`) would silently skip redaction for objects from
   another realm, which leaks denied keys. The brief specifies only numbers, booleans, and `null` as
   pass-through values, so the loose check matches the spec.

---

# Fix Report — review findings

**Status:** DONE
**Commit:** `67a8a62` — `fix(contracts): harden redaction patterns and logger metadata`
**Files changed:** `packages/contracts/src/logging.ts`, `packages/contracts/test/logging.test.ts`
(nothing else; tree clean after the commit).

## Finding 1 — a PEM private key's material survived redaction

**What changed.** The header-only pattern `/-----BEGIN [A-Z ]*PRIVATE KEY-----/` was replaced by
two patterns, in this order inside `SECRET_VALUE_PATTERNS`:

```ts
/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/,
/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*$/,
```

The complete-block pattern runs first and swallows header, base64 body, and footer. The truncated
fallback then matches a block whose END line is missing and swallows everything from the header to
the end of the string. Because the complete-block pattern runs first, the header it consumes is
already gone when the fallback runs, so a complete block is never partially re-redacted (verified:
the output contains no `[redacted][redacted]`). The old header-only pattern was removed — both new
patterns subsume it, and leaving it in place ahead of them would have re-introduced the leak.

**Covering tests.**

- `redactText removes a whole PEM private key block` — header + body + footer plus surrounding
  text; asserts the base64 body and both PEM markers are absent and `[redacted]` is present.
- `redactText removes a truncated PEM private key block` — header + body, no END line; asserts the
  body and the header are absent and `[redacted]` is present.

## Finding 2 — missing credential formats

**What changed.** Two patterns were added to `SECRET_VALUE_PATTERNS`:

```ts
/\bgithub_pat_[A-Za-z0-9_]{20,}\b/,   // GitHub fine-grained personal access token
/\bxox[abprs]-[A-Za-z0-9-]{10,}/,     // Slack token (xoxa/xoxb/xoxp/xoxr/xoxs)
```

No generic 40-character base64 pattern was added, so 40-hex git object IDs still pass through
untouched (verified: `redactText("commit " + "a".repeat(40))` is unchanged).

The required comment sits directly above the pattern list:

> `// Value-level redaction is best-effort: it catches known credential shapes, not every secret. The key deny list below is the primary defense. AWS secret access keys have no distinctive shape and are covered only by the deny list.`

**Covering tests.**

- `redactText removes a GitHub fine-grained token`
- `redactText removes a Slack token`

## Finding 3 — a field could overwrite the logger's own metadata

**What changed.** The emitted object now puts the reserved keys last, so the logger's own values
always win:

```ts
JSON.stringify({
  ...redacted,
  ts: new Date().toISOString(),
  level,
  event: event.slice(0, MAX_EVENT_LENGTH),
})
```

The event name is still the value the caller passed, still capped at 64 characters, and a field
named `event`, `level`, or `ts` can no longer displace it. This reverses the key order the brief
showed (`{ ts, level, event, ...fields }`) — the review finding required it, and JSON key order
carries no meaning. The only visible effect is that `ts`, `level`, and `event` appear after the
fields in the serialized line.

**Covering tests.**

- `createLogger keeps its own metadata when a field shadows it` — fields `{ event, level, ts }`;
  asserts the parsed line still has the caller's event, the logger's level, and an ISO timestamp.
- `createLogger keeps the caller's event when a field shadows it` — a 100-character event with an
  `event` field of its own; asserts the emitted event is the caller's value truncated to 64
  characters.

## Finding 4 — an own `toJSON` key bypassed redaction

**What changed.** `redactValue` skips a key named `toJSON` when copying object entries:

```ts
if (key === "toJSON") {
  continue;
}
```

The skip is in the recursive object branch, so it applies at every level — including objects
nested in arrays. `JSON.stringify` only invokes the exact own property `toJSON`, so the
case-sensitive name is the one that matters.

**Covering tests.**

- `redactValue drops a toJSON key` — asserts the key is absent from the result and that
  serializing the result does not emit the payload.
- `createLogger does not let a toJSON field leak its payload` — end-to-end: a `toJSON` field that
  would return `{ prompt: "secret prompt" }` produces a line with no `secret prompt` in it.

## TDD Evidence

### RED — the new tests against the previous implementation

The new tests were run against the pre-fix `logging.ts` (stashed only the source file, keeping the
new tests) to prove each one covers a real gap:

```
$ git stash push -- packages/contracts/src/logging.ts
$ node --test packages/contracts/test/logging.test.ts

✖ redactText removes a whole PEM private key block
✖ redactText removes a truncated PEM private key block
✖ redactText removes a GitHub fine-grained token
✖ redactText removes a Slack token
✖ createLogger keeps its own metadata when a field shadows it
✖ createLogger keeps the caller's event when a field shadows it
✖ redactValue drops a toJSON key
✖ createLogger does not let a toJSON field leak its payload
ℹ tests 26
ℹ pass 18
ℹ fail 8
```

Two tests failed per finding, and all 18 pre-existing tests still passed — the failures are caused
by the gaps, not by the new assertions.

### GREEN — after the fixes

```
$ node --test packages/contracts/test/logging.test.ts

✔ redactText removes a whole PEM private key block
✔ redactText removes a truncated PEM private key block
✔ redactText removes a GitHub fine-grained token
✔ redactText removes a Slack token
✔ createLogger keeps its own metadata when a field shadows it
✔ createLogger keeps the caller's event when a field shadows it
✔ redactValue drops a toJSON key
✔ createLogger does not let a toJSON field leak its payload
ℹ tests 26
ℹ pass 26
ℹ fail 0
```

### Package checks

```
$ pnpm typecheck && pnpm test && pnpm lint && pnpm format:check

$ tsc --build && tsc -p tsconfig.test.json
$ node --test "packages/*/test/**/*.test.ts"
ℹ tests 79
ℹ pass 79
ℹ fail 0
$ biome lint .
Checked 24 files in 5ms. No fixes applied.
$ biome format .
Checked 24 files in 3ms. No fixes applied.
ALL_CHECKS_EXIT_0
```

`pnpm format:check` initially reported the new test file as unformatted (the multi-line PEM block
array). `pnpm format` was run once, fixed that one file, and `pnpm format:check` then passed.
`git status` confirmed that only the two task files were modified.

### Behavior spot-checks

```
40-hex git sha preserved: true
complete pem -> "[redacted]"
truncated pem -> "[redacted]"
pem not double redacted: true
openssh pem -> "[redacted]"
github_pat -> "[redacted]"
xoxp -> "[redacted]"
xoxb -> "[redacted]"
nested toJSON -> {"a":{}}
array toJSON -> [{}]
```

## Self-review findings after the fixes

- **Completeness** — all four findings are addressed, each with at least one test that failed
  before the fix and passes after.
- **Discipline** — only `logging.ts` and `logging.test.ts` changed; no new exports, no new
  dependencies, no barrel file, no extra helpers.
- **Ordering** — the complete-block PEM pattern precedes the truncated fallback, so no
  double-redaction and no half-redacted block.
- **Residual risk (accepted, matches the spec)** — a `toJSON` key that is not an own enumerable
  property of a plain object cannot reach the result anyway: `redactValue` copies own enumerable
  entries into a fresh plain object, so prototype methods are never carried over.
- **No regressions** — all 18 original tests still pass unchanged, and the full suite is 79/79.

## Concerns

1. The reserved-key ordering now differs from the brief's literal example (`{ ts, level, event,
   ...fields }` → `{ ...fields, ts, level, event }`). This is exactly what the review finding
   required, and JSON key order is not semantic, but the serialized line now lists `ts`, `level`,
   and `event` after the fields.
2. The truncated PEM fallback swallows the remainder of the string after a BEGIN header, so a
   truncated block causes over-redaction of the trailing text. That is the safe direction for a
   privacy control, and it is what the finding specified.

---

# Fix Report — final whole-branch review: allow-list redaction policy

**Status:** DONE
**Commit:** `1c6f163` — `fix(contracts): switch logging to an allow-list redaction policy`
**Files changed:** `packages/contracts/src/logging.ts`, `packages/contracts/test/logging.test.ts`
(nothing else; tree clean after the commit).

**Why the policy changed.** AGENTS.md and the roadmap require that logs carry "IDs, timings,
counts, state transitions, and result codes only", and the plan's Exit Criterion forbids any
source excerpt, prompt, or token reaching a log line. A deny list can never satisfy that: a
password under the key `foo` is undetectable. The policy is now an allow list, so a field is
emitted only when its key is provably one of the permitted shapes.

## 1. The key policy is now an allow list

`DENIED_KEYS` is deleted. `ALLOWED_KEYS` (the 26 exact keys) plus `ALLOWED_KEY_SUFFIXES`
(`Id`, `Count`, `Version`) drive `isAllowedKey`, which is applied at **every** nesting level.
Any other key's value is replaced with `REDACTED` without inspecting the value:

```ts
entries[key] = isAllowedKey(key) ? redactValueInternal(entry, seen) : REDACTED;
```

The logger's own `ts`, `level`, and `event` are written after the fields, so they are not subject
to the allow list.

The module's leading comment now states the policy, because later packages copy this module:

> `Policy: logs carry identifiers, timings, counts, state transitions, and result codes only. A field is emitted only when its key is on the allow list; every other key's value is replaced wholesale, without inspecting the value, so a secret hidden under an innocent key cannot reach a log line. Value-level pattern matching is a second line of defence for a secret that reaches an allowed key.`

## 2. Value handling for allowed keys

`redactValue` now handles every value shape the review listed:

| Input | Output |
|---|---|
| string | `redactText(value)` |
| number / boolean / `null` | unchanged |
| array | mapped element-wise, each element following the same rules |
| `Date` | `value.toISOString()` |
| `Error` | `{ name, message: redactText(message) }` |
| `Map` | plain object of its entries, keys stringified, values by the same rules |
| `Set` | array of its values, each by the same rules |
| any other object | recursed over its own entries, allow list applied at that level |

**Covering tests.** `redactValue keeps an Error name and redacts its message` (an `Error` under
the allowed key `result` keeps `name: "TypeError"` and turns its message into
`"failed with [redacted]"`); `redactValue turns a Date into an ISO string` (a `Date` under
`startedAt` becomes `"2026-10-19T10:00:00.000Z"`).

## 3. Cycle guard

`redactValue` delegates to an internal `redactValueInternal(value, seen)` that carries a
`WeakSet<object>` of the objects on the current path. A revisited object yields the string
`"[circular]"` instead of recursing; the path entry is removed in a `finally` block, so a shared
(non-cyclic) object is still expanded normally. The input is never mutated.

**Covering tests.** `redactValue breaks a cycle` (an object whose `result` points back at itself:
`count` survives, `result` is `"[circular]"`) and `redactValue breaks a cycle through an array` (an
array containing itself yields `["[circular]"]`). Neither throws.

## 4. Prototype safety

Every result object is built with `Object.create(null)`, so a field literally named `__proto__`
becomes an ordinary own key and cannot mutate a prototype. The `Map` result uses the same
construction, for the same reason.

**Covering test.** `redactValue does not let a __proto__ field mutate a prototype` — the input is
parsed with `JSON.parse` (the only way to get an own `__proto__` key), and the test asserts the
result's prototype is `null`, the key is an own property holding `"[redacted]"`, and
`({}).polluted` is still `undefined`.

## 5. The `toJSON` skip is kept

An own key named `toJSON` is still skipped when copying object entries, at every level, so
`JSON.stringify` cannot invoke it after redaction.

**Covering tests.** `redactValue drops a toJSON key` and
`createLogger does not let a toJSON field leak its payload` — both kept unchanged and still green.

## 6. `redactText` hardening

- **JWT:** `/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/` added to the pattern
  list. Covered by `redactText removes a JWT`.
- **Home-directory mask:** the anchor changed from `(^|\s)` to `(^|[^/\w])` — a character that is
  neither `/` nor a word character — so `cwd=/home/stanley/repo` and `path="/Users/stanley/repo"`
  are masked. Covered by `redactText masks a home directory after a non-path character`.
- **Hoisted global patterns:** `GLOBAL_SECRET_VALUE_PATTERNS` is now built once at module scope
  from `SECRET_VALUE_PATTERNS`, instead of recompiling `new RegExp(...)` on every call. `String
  .replace` resets `lastIndex` on a global pattern, so sharing them across calls is safe.

## 7. The event name is redacted

The emitted event is `redactText(event).slice(0, MAX_EVENT_LENGTH)` — the caller's event, with
secrets removed, still capped at 64 characters.

**Covering test.** `createLogger redacts the event name` — `bridge.sk-abcdefghijklmnopqrstuvwxyz012345`
is emitted as `bridge.[redacted]`, and the credential is absent from the line.

## Test updates

Three existing tests encoded deny-list semantics and were updated to the allow-list policy; every
other existing test was kept unchanged and still passes:

- `redactValue replaces a denied key wholesale` → renamed
  `redactValue replaces a key that is not on the allow list wholesale` (same assertion: `prompt`
  is `"[redacted]"`).
- `redactValue redacts nested objects recursively` → renamed
  `redactValue redacts a nested value under a key that is not on the allow list`; the assertion
  changed from `nested.secret === "[redacted]"` to `nested === "[redacted]"`, because `nested` is
  not on the allow list and the whole value is replaced.
- `redactValue keeps ordinary values` → the assertion changed from `keep === "ok"` to
  `keep === "[redacted]"`, because `keep` is not on the allow list.

Kept unchanged (they still express a true requirement): `redactValue keeps result codes`
(`code: "abc"` stays `"abc"` — `code` is allowed), `redactValue redacts a secret-shaped value
under an innocent key`, `redactValue does not mutate its input`, the `createLogger` metadata and
`toJSON` tests, and all `redactText` tests.

New tests added: source-shaped keys redacted; allowed keys kept; JWT redacted; event name
redacted; cycle broken (object and array); `Error` name/message; `Date` to ISO; `__proto__`
safety; home directory after a non-path character.

## TDD Evidence

### RED — the new tests against the previous implementation

The new tests were run against the pre-change `logging.ts` (stashed only the source file, keeping
the new tests):

```
$ git stash push -- packages/contracts/src/logging.ts
$ node --test packages/contracts/test/logging.test.ts

✖ redactText removes a JWT
✖ redactText masks a home directory after a non-path character
✖ redactValue redacts a nested value under a key that is not on the allow list
✖ redactValue redacts source-shaped keys
✖ redactValue breaks a cycle
✖ redactValue breaks a cycle through an array
✖ redactValue keeps an Error name and redacts its message
✖ redactValue turns a Date into an ISO string
✖ redactValue does not let a __proto__ field mutate a prototype
✖ createLogger redacts the event name
ℹ tests 35
ℹ pass 25
ℹ fail 10
```

The cycle test took 17 ms against the old implementation, where it recursed until the stack gave
out; it now returns instantly.

### GREEN — after the change

```
$ node --test packages/contracts/test/logging.test.ts
ℹ tests 35
ℹ pass 35
ℹ fail 0
```

### Package checks

```
$ pnpm typecheck && pnpm test && pnpm lint && pnpm format:check

$ tsc --build && tsc -p tsconfig.test.json
$ node --test "packages/*/test/**/*.test.ts"
ℹ tests 90
ℹ pass 90
ℹ fail 0
$ biome lint .
Checked 25 files in 7ms. No fixes applied.
$ biome format .
Checked 25 files in 3ms. No fixes applied.
```

`pnpm format:check` passed on the first run — `pnpm format` was never needed this round. Biome
lint reported one `noProto` warning and one `useLiteralKeys` hint on the `__proto__` assertion; I
rewrote it with `Object.getOwnPropertyDescriptor(redacted, "__proto__")?.value` so the lint output
is pristine (no warnings, no hints).

### Behavior spot-checks

```
allowed exact: {"id":"i","count":1,"code":"c",...,"errorCode":"ec","errorClass":"ecl"}
suffix allowed: {"workspaceId":"w","hitCount":2,"providerVersion":"1.0","sessionId":"s"}
non-allowed: {"prompt":"[redacted]","stdout":"[redacted]","foo":"[redacted]","ID":"[redacted]","id2":"[redacted]"}
map: {"result":{"workspaceId":"w1","count":2}}
set: {"result":["a",2]}
array of objects: {"result":[{"count":1,"prompt":"[redacted]"}]}
nested allowed: {"result":{"count":1,"prompt":"[redacted]"}}
home after =: cwd=[home]/repo
home quoted: "cwd":"[home]/repo"
log line: {"workspaceId":"w1","count":2,"prompt":"[redacted]","stdout":"[redacted]","ts":"...","level":"info","event":"bridge.handshake"}
event redacted: {"ts":"...","level":"error","event":"bridge.[redacted]"}
```

## Self-review findings after the change

- **Completeness** — all seven requirements are implemented, and each is covered by at least one
  test that failed against the previous implementation.
- **Exports** — unchanged: `REDACTED`, `redactText`, `redactValue`, `Logger`, `createLogger`. Task 8's
  `packages/contracts/src/index.ts` re-exports `REDACTED, createLogger, redactText, redactValue`
  and still builds (`pnpm typecheck` and the 90-test suite pass on top of Task 8's commit).
- **Discipline** — only the two named files changed; no new dependencies, no new exports, no
  barrel file.
- **No regressions** — every test that still expressed a true requirement passes unchanged.
- **Lint/format** — clean, with no warnings.

## Concerns

1. **`Map` keys are not allow-listed.** The requirement says "Map → a plain object of its entries
   (keys stringified), each value following these rules", so a `Map` under an allowed key keeps
   its own key names. A `Map` under `result` holding `[["prompt", "secret prompt"]]` would emit
   `{"prompt": "secret prompt"}`. If the reviewer wants the allow list applied to `Map` keys too,
   it is a one-line change in the `Map` branch.
2. **The home-directory anchor is now stricter.** A home path preceded by `/` (for example
   `file:///home/stanley/x`) is no longer masked, because the anchor must be a character that is
   neither `/` nor a word character. This follows the specified anchor rule.
3. **Allow-list matching is case-sensitive.** `ID`, `durationms`, and `workspaceid` are not
   allowed and are redacted. That is the fail-closed direction, but downstream packages must spell
   their field names exactly (`workspaceId`, `durationMs`, `providerVersion`).
4. **The policy is strict for later packages.** Any field a later package logs that is not on the
   allow list will silently become `"[redacted]"`. The extension, bridge, and API packages must
   name their log fields to match the allow list (or the list must grow deliberately).
5. **Getters are still invoked.** `Object.entries` reads each value, so a throwing getter on a
   non-allowed key still throws. Not part of the requirements, and no field in this platform is
   a getter.

---

# Fix Report — scoped re-review: BigInt, invalid dates, home-mask precision, vacuous assertion

**Status:** DONE
**Commit:** `5ee428f` — `fix(contracts): stop the logger from throwing on BigInt and invalid dates`
**Files changed:** `packages/contracts/src/logging.ts`, `packages/contracts/test/logging.test.ts`,
`packages/contracts/test/index.test.ts` (nothing else).

## Finding 1 — a BigInt under an allowed key crashed the logger

**What changed.** `redactValueInternal` now handles BigInt explicitly, before the
`typeof value !== "object"` early return that used to let it through untouched:

```ts
if (typeof value === "bigint") {
  // JSON.stringify throws on a BigInt, so it never reaches the sink.
  return value.toString();
}
```

The value becomes its decimal string, so `JSON.stringify` inside the logger can no longer throw
`TypeError: Do not know how to serialize a BigInt` and take the caller down with it.

**Covering tests.**

- `createLogger emits a BigInt` — `logger.info("evt", { size: 1n })` emits exactly one line; the
  parsed line has `size === "1"` and `event === "evt"`, and the call does not throw.
- `redactValue turns a BigInt into its decimal string` — a value beyond `Number.MAX_SAFE_INTEGER`
  keeps every digit (`"9007199254740993"`), which a number conversion would have rounded.

## Finding 2 — an invalid `Date` under an allowed key crashed the logger

**What changed.** The Date branch is guarded:

```ts
if (value instanceof Date) {
  return Number.isNaN(value.getTime()) ? INVALID_DATE : value.toISOString();
}
```

with the new module constant `const INVALID_DATE = "[invalid-date]";`. `toISOString()` is only
called on a Date that carries a valid time, so `RangeError: Invalid time value` can no longer
escape the logger.

**Covering tests.**

- `createLogger emits a line for an invalid Date` — `logger.info("evt", { occurredAt: new
  Date("garbage") })` emits one line whose `occurredAt` is `"[invalid-date]"`, and does not throw.
- `redactValue replaces an invalid Date with a marker` — the same value under `startedAt`.

## Finding 3 — the home-directory mask corrupted legitimate paths

**What changed.** The unanchored mask was replaced with one that fires only when the segment
after `/home/` (or `/Users/`) looks like a user name — it holds no dot, and it is not preceded by
a word character:

```ts
return redacted
  .replace(/(?<!\w)\/home\/[^/\s.]+(?![^/\s]*\.)/g, "[home]")
  .replace(/(?<!\w)\/Users\/[^/\s.]+(?![^/\s]*\.)/g, "[home]");
```

- `(?<!\w)` — the path must not be preceded by a word character, so `src/home/main.ts` and
  `https://example.com/home/user` keep their `home` segment, while `file:///home/stanley/x`
  (preceded by `/`) is still masked.
- `[^/\s.]+` plus the negative lookahead `(?![^/\s]*\.)` — the whole segment must be dot-free, so
  a repository segment such as `main.ts` is never mistaken for a user name.

**Covering tests** — one per required case:

| Test | Input | Expected |
|---|---|---|
| `redactText masks an absolute home directory` | `/home/stanley/repo` | masked |
| `redactText masks a home directory after an equals sign` | `cwd=/home/stanley/repo` | masked |
| `redactText masks a home directory after a file URL` | `file:///home/stanley/x` | masked |
| `redactText leaves a repository path with a home segment alone` | `src/home/main.ts` | unchanged |
| `redactText leaves a URL with a home segment alone` | `https://example.com/home/user` | unchanged |

The earlier home-directory tests ("masks a Linux home directory", "masks a macOS home directory",
"masks a home directory after a non-path character") still pass unchanged.

## Finding 4 — a vacuous test assertion in `index.test.ts`

**What changed.** The runtime assertion `assert.equal(witness, undefined)` — always true, because
the witness was `undefined` by construction — is gone. The test now asserts something real: it
builds a logger through the barrel, writes a line, and checks the emitted line.

```ts
const lines: string[] = [];
const logger: PublicType = contracts.createLogger((line) => lines.push(line));
assert.ok("info" in logger);
logger.info("index.test", { count: 1 });
assert.equal(lines.length, 1);
...
assert.equal(parsed.event, "index.test");
assert.equal(parsed.count, 1);
```

**The compile-time check is not weakened.** The `PublicTypes` tuple alias is unchanged — it still
names all 23 type-only exports — and the file still imports each of them by name. The alias now
feeds one added line, `type PublicType = PublicTypes[number];`, which types the value under
assertion as one of the public types; this keeps the alias referenced (Biome's
`noUnusedVariables` rejects an unreferenced type alias) and makes the runtime assertion operate on
a value of a public type. I verified the check still bites: removing `export type { Logger }` from
`packages/contracts/src/index.ts` and running `pnpm typecheck` fails with

```
packages/contracts/test/index.test.ts(17,3): error TS2305: Module '"../src/index.ts"' has no exported member 'Logger'.
```

`index.ts` was restored and is byte-identical to its committed state.

## TDD Evidence

### RED — the new tests against the previous implementation

```
$ git stash push -- packages/contracts/src/logging.ts
$ node --test packages/contracts/test/logging.test.ts

✖ redactText leaves a repository path with a home segment alone
✖ redactText leaves a URL with a home segment alone
✖ redactValue replaces an invalid Date with a marker
✖ redactValue turns a BigInt into its decimal string
✖ createLogger emits a line for an invalid Date
✖ createLogger emits a line for a BigInt
ℹ tests 48
ℹ pass 42
ℹ fail 6
```

Six new tests fail against the previous implementation — two per defect (BigInt, invalid Date,
home mask) — and all 42 pre-existing tests still pass.

### GREEN — after the change

```
$ node --test packages/contracts/test/logging.test.ts
ℹ tests 48
ℹ pass 48
ℹ fail 0

$ node --test packages/contracts/test/index.test.ts
ℹ tests 3
ℹ pass 3
ℹ fail 0
```

### The full check set

```
$ pnpm typecheck && pnpm test && pnpm test:integration && pnpm lint && pnpm format:check && pnpm build

$ tsc --build && tsc -p tsconfig.test.json
$ node --test "packages/*/test/**/*.test.ts"
ℹ tests 113
ℹ pass 113
ℹ fail 0
$ node --test "tests/integration/**/*.test.ts"
ℹ tests 4
ℹ pass 4
ℹ fail 0
$ biome check --formatter-enabled=false .
Checked 26 files in 10ms. No fixes applied.
$ biome format .
Checked 26 files in 4ms. No fixes applied.
$ tsc --build
ALL_CHECKS_EXIT_0
```

`pnpm format:check` passed on the first run — `pnpm format` was not needed. Biome reports no
warnings and no hints.

### Behavior spot-checks

```
"/home/stanley/repo"                   -> "[home]/repo"
"cwd=/home/stanley/repo"               -> "cwd=[home]/repo"
"file:///home/stanley/x"               -> "file://[home]/x"
"src/home/main.ts"                     -> "src/home/main.ts"
"https://example.com/home/user"        -> "https://example.com/home/user"
"see /home/stanley/projects/repo"      -> "see [home]/projects/repo"
```

## Self-review findings after the change

- **Completeness** — all four findings are fixed, each covered by at least one test that failed
  before the fix.
- **Scope** — only the three permitted files changed. The `.graphify/` files that show as modified
  in `git status` were written by a background graphify process, not by me; they are not in the
  commit.
- **Exports** — unchanged: `REDACTED`, `redactText`, `redactValue`, `Logger`, `createLogger`.
- **Discipline** — no new dependencies, no new exports, no barrel file.
- **Regression** — every previously passing test still passes; the suite grew from 107 to 113.

## Concerns

1. **A user name containing a dot is no longer masked.** The rule requires the segment after
   `/home/` or `/Users/` to be dot-free, so `/Users/john.doe/x` is left as is. This follows the
   finding's rule ("a plausible user name, i.e. it contains no dot") and is what keeps
   `src/home/main.ts` intact, but a macOS home directory with a dotted account name leaks that
   name.
2. **A home path preceded by a word character is left alone.** `(?<!\w)` is what protects
   `https://example.com/home/user`; the cost is that an embedded home path such as
   `prefix/home/stanley/x` is not masked. The required cases are all covered.
3. **`assert.ok("info" in logger)` is a narrowing step.** It narrows the public-type union to
   `Logger` so the call type-checks; the meaningful assertions are the ones after it (one line
   emitted, `event` and `count` correct).

