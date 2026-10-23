# Task 6 Report — Agent capability manifest and normalized events

**Status:** DONE
**Commit:** `5202a77` — feat(contracts): add agent capability manifest and normalized events
**Branch:** `feature/cp1-foundation`

## What I implemented

### `packages/contracts/src/capabilities.ts` (new)

The provider/capability/event contract, exactly as the brief specifies:

- `providerIdSchema` — `z.enum(["opencode", "codex", "claude-code", "generic"])`.
- `agentCapabilitiesSchema` — strict object with eight booleans: `structuredEvents`, `approvals`,
  `cancellation`, `resume`, `hooks`, `modelSelection`, `transcriptExport`, plus
  `localOnly: z.literal(true)`. The literal is the product rule encoded in code: a cloud agent is not
  in the MVP contract, and an unsupported capability must be *visible as unavailable* rather than
  simulated as a no-op success.
- `agentCapabilityManifestSchema` — strict object: `providerId`, `providerVersion`
  (`z.string().min(1).max(64)`), `capabilities`, `detectedAt` (reuses `isoTimestampSchema`).
- `agentStateSchema` — `z.enum(["queued", "running", "waiting-approval", "blocked", "completed",
  "failed"])`. Hyphenated spelling per the roadmap.
- `agentEventSchema` — strict object: `type` (seven normalized event types), `agentState`,
  `occurredAt`, optional `detail` (`z.string().max(500)`), optional `changedPaths`
  (`z.array(repoRelativePathSchema).max(200)`). `detail` carries a short status line only —
  a provider's native transcript text never travels in it.
- Inferred types exported: `ProviderId`, `AgentCapabilities`, `AgentCapabilityManifest`,
  `AgentState`, `AgentEvent`.

Consumed `isoTimestampSchema` from `./schemas.ts` and `repoRelativePathSchema` from `./ids.ts`;
both already existed. No new dependencies, no barrel file, no `enum`/`namespace`/parameter
properties.

### `packages/contracts/test/capabilities.test.ts` (new)

12 tests, one per brief assertion group.

## What I tested and the results

| Brief assertion | Test | Result |
| --- | --- | --- |
| 4 provider ids parse, `"chatgpt"` rejected | 2 tests | pass |
| capability set parses | 1 test | pass |
| `localOnly: false` rejected | 1 test | pass |
| manifest parses | 1 test | pass |
| `providerVersion: ""` rejected | 1 test | pass |
| `"waiting-approval"` parses; `"waiting_approval"` / `"waiting approval"` rejected | 2 tests | pass |
| `queued`/`running`/`blocked`/`completed`/`failed` parse | (covered above) | pass |
| `approval_waiting` event parses | 1 test | pass |
| `files_changed` with `["src/index.ts"]` parses, `["../escape.ts"]` rejected | 2 tests | pass |
| unknown event type rejected | 1 test | pass |

Package checks: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check` — all exit 0.
Full suite: 53 tests, 53 pass, 0 fail. Output pristine (no warnings).

## TDD Evidence

### RED

Command:

```bash
node --test packages/contracts/test/capabilities.test.ts
```

Failing output (before `src/capabilities.ts` existed):

```
    code: 'ERR_MODULE_NOT_FOUND',
    url: 'file:///home/stanley/Projects/CodeHaven/packages/contracts/src/capabilities.ts'
✖ packages/contracts/test/capabilities.test.ts (48.588623ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Expected: the test file imports `../src/capabilities.ts`, which does not exist yet, so the ESM
loader fails to resolve it. The failure is a module-resolution failure, not a logic failure —
exactly the intended RED.

### GREEN

Command:

```bash
node --test packages/contracts/test/capabilities.test.ts
```

Passing output:

```
✔ providerIdSchema accepts the supported providers (0.679245ms)
✔ providerIdSchema rejects unknown providers (0.145037ms)
✔ agentCapabilitiesSchema accepts a capability set (1.498667ms)
✔ agentCapabilitiesSchema rejects a non-local agent (0.121626ms)
✔ agentCapabilityManifestSchema accepts a capability manifest (0.68428ms)
✔ agentCapabilityManifestSchema rejects an empty provider version (0.189696ms)
✔ agentStateSchema accepts the normalized agent states (0.117353ms)
✔ agentStateSchema rejects non-hyphenated spellings (0.092791ms)
✔ agentEventSchema accepts an approval event (0.533552ms)
✔ agentEventSchema accepts a files-changed event with repository-relative paths (0.380150ms)
✔ agentEventSchema rejects escaping changed paths (0.234118ms)
✔ agentEventSchema rejects unknown event types (0.101991ms)
ℹ tests 12
ℹ pass 12
ℹ fail 0
```

Full package checks after implementation:

```bash
$ pnpm typecheck && pnpm test && pnpm lint && pnpm format:check
$ biome lint .
Checked 22 files in 5ms. No fixes applied.
$ biome format .
Checked 22 files in 2ms. No fixes applied.
ALL_CHECKS_PASS
```

## Files changed

- `packages/contracts/src/capabilities.ts` (new, 55 lines)
- `packages/contracts/test/capabilities.test.ts` (new, 117 lines)

No other file was touched. `packages/contracts/src/index.ts` was deliberately left alone — the brief
assigns package-root re-exports to Task 8.

## Self-review findings

- **Completeness:** every schema, type export, and test assertion named in the brief is present and
  behaves as specified. Verified exported names character-for-character against the brief, since
  Task 8 re-exports them from the package root.
- **Quality:** smallest correct implementation — the schemas are the brief's definitions verbatim,
  reformatted to the repo's 100-column Biome style. No extra helpers, no speculative fields, no
  defensive wrappers.
- **Discipline:** YAGNI held — no `generic` provider capability table, no version negotiation
  helpers, no barrel file. `pnpm format` was run once because Biome flagged one over-long line in
  the new test file; it rewrote only that file (`git status` confirmed no other file changed).
- **Testing:** the tests assert real parse/reject behavior, not implementation details. One note:
  the `localOnly: z.literal(true)` rejection is a genuine schema-level rejection, not a
  `safeParse` artifact.

## Issues or concerns

None blocking. Two observations for the reviewer/controller:

1. `agentEventSchema` accepts `detail` and `changedPaths` independently of `type` — a
   `session_started` event may carry `changedPaths`. The brief does not specify per-type field
   discrimination, so I did not add it (that would be a discriminated union, more than the brief
   asks for). Flagging in case a later phase wants it.
2. `agentCapabilitiesSchema` is `strictObject`, so an unexpected capability key from a future
   provider is a hard error rather than being ignored. That is the intended "visible as
   unavailable" behavior, but it means adding a capability later is a contract version bump.
