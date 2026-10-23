# SDD ledger — plan: docs/superpowers/plans/2026-10-19-cp1-foundation-toolchain-contracts.md

## Preflight conflict scan (before Task 1)

| Pair / task | Produces | Consumes | Finding | Ruling |
|---|---|---|---|---|
| Task 1 -> Task 8 | `packages/contracts/src/index.ts` = `export {}` placeholder | Task 8 replaces it with the real public surface | Plan conflict? No — Task 8 Step 3 says "Replace the placeholder" | none |
| Task 1 -> Task 8 | `tests/integration/smoke.test.ts` asserts only that the package resolves | Task 8 replaces the body with the round-trip assertion | No — Task 8 Step 1 says "replace the placeholder body" | none |
| Task 1 -> Task 8 | `tsconfig.test.json` includes `tests/**/*.ts`; the integration test imports `@codehaven/contracts` whose `types` point at `src/index.ts` | Task 8 fills that file | No — an empty module still typechecks at Task 1 | none |
| Task 2 -> Task 3 | `ids.ts`: `workspaceIdSchema`, `repoRelativePathSchema`, `uuidSchema` | Task 3 uses them | Consistent names | none |
| Task 2 -> Task 4 | `ids.ts`: `eventIdSchema`, `sessionIdSchema` | Task 4 uses them | Consistent names | none |
| Task 3 -> Task 4 / Task 6 | `schemas.ts`: `isoTimestampSchema` | Tasks 4 and 6 import it from `../src/schemas.ts` | Consistent; Task 3 must precede 4 and 6 | none |
| Task 5 -> Task 8 | `errors.ts` must export types `ErrorCode`, `ErrorEnvelope` | Task 8 re-exports them | Plan gap found in self-review — fixed by adding the two type exports to Task 5 Step 3 | fixed in plan |
| Task 3/4/5/6 -> Task 8 | source files must export inferred types (`WorkspaceRole`, `DurableEvent`, ...) | Task 8 re-exports them | Plan gap found in self-review — fixed by adding an inferred-type export line to each source task | fixed in plan |
| Task 2 -> Task 8 | `repoRelativePathSchema` in `ids.ts` | Task 8's export list omits it? No — it is listed | Consistent | none |
| Every task | `pnpm format:check` must exit 0 | Biome formatting of new files | New files may need `pnpm format` once | not a conflict; implementers run `pnpm format` then re-check |

## Rulings

- Ruling: implement on branch `feature/cp1-foundation` in the existing checkout, not a separate `git worktree` — the repo has no remote, and `vscode/` is a large gitignored checkout that a linked worktree would not carry; isolation gain is zero here. Cost if wrong: work lands on a branch rather than a separate directory.
- Ruling: TypeScript `6.0.3` (AGENTS.md says "TypeScript 6"; 6.0.3 is the newest 6.x stable; 7.x is a different major not requested). Cost if wrong: a one-line version bump.
- Ruling: identifiers are lowercase canonical UUIDs from `crypto.randomUUID()`, not ULIDs — the spec allows either, and UUID needs no dependency or hand-rolled base32 encoder. Cost if wrong: id format changes are confined to `ids.ts`.
- Ruling: CP1.3 (extension shell), CP1.4 (bridge handshake), and CP1.5 (fork seam) are separate plans; the CP1.2 exit assertion "a valid fixture round-trips through extension, bridge, and API contract packages" lands with those consumers. Creating empty `apps/*` packages now to satisfy the sentence would be scaffolding for nothing. Cost if wrong: the assertion moves one plan later.
- Ruling: Biome excludes `pnpm-lock.yaml` — a formatter that rewrites the lockfile would corrupt the install reproducibility CI depends on. Cost if wrong: trivial config change.

Task 1: complete (commits faa5c86..3ffd9ef, review clean)
Task 1: minor (deferred): biome.json `linter.rules.recommended` prints a DEPRECATED notice on every lint/format run (exit 0, still honored by 2.5.15) — plan-mandated; revisit at Biome 3. Do NOT run `biome migrate` (it would set `preset: "none"` and disable recommended rules).
Task 1: minor (deferred): the `assist.organizeImports` action never executes because no script runs `biome check` — plan-mandated; import ordering is unenforced, acceptable for now.
Task 1: minor (deferred): `packages/contracts` `exports`/`types` point at `src/index.ts` while `pnpm build` emits an unconsumed `dist/` — plan-mandated; a later plan wires exports to the built output.
Task 1: minor (deferred): `!.opencode` in Biome's excludes is broader than the single unformatted vendored file; keep — `.opencode/` is regenerated tooling, not platform source.
Task 1: minor (deferred): `node_modules/` appears twice in `.gitignore` — harmless duplicate.

Task 2: complete (commits 3ffd9ef..1628a7b, review clean)
Task 2: minor (deferred): 7 of the 8 branded id schemas (deviceId..snapshotId) have no runtime assertion — later tasks exercise most of them; a mistyped brand string would surface as a later tsc failure.
Task 2: minor (deferred): `workspaceIdentitySchema` strictness (rejects extra keys) is implemented but not pinned by a test.
Task 2: minor (deferred): the eight path-rejection cases share one test block, so the first failing assertion hides the rest.

Task 3: complete (commits 1628a7b..b73bd38, review clean)
Task 3: minor (deferred): `z.strictObject` unknown-key rejection is implemented everywhere but not pinned by any test — a future `z.object` swap would silently strip fields while all tests stay green. Add one unknown-key assertion per schema.
Task 3: minor (deferred): most enum members (reason/category/state) are never parsed by a test — a typo in a member would ship undetected.
Task 3: minor (deferred): acceptance assertions check one field rather than deep-equality against the fixture.
Task 3: minor (deferred): cap boundaries only half-tested (accept-at-max not asserted).
Task 3: minor (deferred, plan-mandated): `isoTimestampSchema` regex accepts impossible dates like 2026-13-45T99:99:99Z.
Task 3: minor (deferred, plan-mandated): `indexHitSchema.id` is a free-form string, not a canonical UUID.

Task 4: review approved with 1 Important finding (two commits for one task)
Task 4: fix round 1/5 (1 addressed, 0 open): squashed b002bd0+7d40437 into one commit "feat(contracts): add durable event envelope and cursor schemas"; tree identical to the reviewed diff, no code change.
Task 4: Ruling: no systemic `"types": ["node"]` for packages/contracts — only `src/events.ts` needs Node globals and the file-scoped `/// <reference types="node" />` keeps the emitted .d.ts free of a Node type requirement. Later source files can add their own reference if they need one.
Task 4: minor (deferred): a cyclic or BigInt payload makes the byte-cap refine throw a raw TypeError from `safeParse` instead of returning `{ success: false }` — plan-mandated expression; wire payloads arrive as JSON (acyclic) and the failure still fails closed.
Task 4: minor (deferred): the exact-byte-cap fixture derives its length by arithmetic from an over-cap fixture instead of naming the JSON overhead directly.

Task 5: complete (commits 320ca42..0dd9c5c, review clean)
Task 5: minor (deferred): zod echoes an unrecognized object KEY name in the issue message; a credential in key position would be echoed. Values are never echoed. Brief-mandated (`issue.message` verbatim).
Task 5: minor (deferred): the redaction guard test covers the enum rejection path only; the length and strict-key paths are not asserted value-free.
Task 5: minor (deferred): root-level issues report an empty `path` string.
Task 5: minor (deferred): `ContractValidationError.name` stays "Error"; `instanceof` works but log triage loses the type name.
Toolchain hygiene (controller, outside any task): biome.json `linter.rules.recommended` -> `linter.rules.preset: "recommended"`. Verified identical lint diagnostics before/after on the repo and on a scratch file with a deliberate violation; removes the per-run DEPRECATED info notice. Commit "chore: use Biome rule preset to drop the deprecation notice".

Task 6: complete (commits 190ea6c..5202a77, review clean)
Task 6: minor (deferred): `agentEventSchema.detail` is a free-form 500-char string — nothing in the schema prevents a producer stuffing transcript text into it; the rule currently rests on a code comment. Producer-side enforcement belongs to the bridge task (Plan 2).
Task 6: minor (deferred): `providerVersion` (64) and `changedPaths` (200) caps untested at this layer.
Task 6: minor (deferred, plan-mandated): `agentEventSchema` is flat, so `changedPaths` is accepted on a `session_started` event.

Task 7: fix round 1/5 dispatched — 3 Important findings + 1 Minor leak bypass
Task 7: Ruling: the plan's literal SECRET_VALUE_PATTERNS list is superseded by the spec ("secrets in OS credential store, never workspace settings or logs"; "no source, prompts, invite tokens, secrets, or full provider output" in logs). The spec is the binding authority, so the pattern list is widened rather than left literal. Cost if wrong: slightly more aggressive redaction than the plan's example.
Task 7: Ruling: reserved logger keys (ts/level/event) win over caller fields, so a field named `event` can neither spoof metadata nor defeat the 64-char event cap. Cost if wrong: a caller field named `event`/`ts`/`level` is dropped from the line.
Task 7: Ruling: no AWS secret-access-key value pattern — a 40-char base64 pattern also matches 40-hex git object IDs, which the spec allows in logs. AWS secret keys remain covered by the key deny list; the ceiling is documented in a code comment.

Task 7: fix round 1/5 (4 addressed, 0 open — PEM block body, github_pat_/xox patterns, reserved-key precedence, toJSON bypass; commit 67a8a62)
Task 7: complete (commits 5202a77..67a8a62, review clean after 1 fix round)
Task 7: minor (deferred): the truncated-PEM fallback swallows the rest of the string after a BEGIN header (over-redaction, safe direction).
Task 7: minor (deferred): BEGIN and END key types are not correlated, so a mismatched pair is swallowed as one span.
Task 7: minor (deferred): a caller field literally named `ts`/`level`/`event` is dropped from the line (required by the reserved-key ruling).
Task 7: minor (deferred): home-dir mask only fires at string start or after whitespace, so `cwd=/home/user/repo` keeps the username.
Task 7: minor (deferred): a cyclic field recurses without a guard and can overflow the stack inside a logging call.
Task 7: minor (deferred): a field named `__proto__` mutates the accumulator prototype instead of becoming an own key.
Task 7: minor (deferred): the global regex copies are rebuilt on every call instead of being hoisted.
Task 7: minor (deferred): the event name itself is not redacted, so a caller that interpolates data into it emits it in the clear.

Task 8: complete (commits 67a8a62..f6aae4a, review clean)
Task 8: minor (deferred): the `Logger` type is not re-exported from the barrel — `createLogger` is exported but consumers cannot name the returned type. One-line fix (`export type { Logger } from "./logging.ts";`). Flagged for the final review to triage: Plan 2 (extension/bridge) will need to name it.
Task 8: minor (deferred): the barrel test asserts each public name is defined but cannot detect an EXTRA export.
Task 8: minor (deferred): the barrel test restates the 36 names a second time in a map, duplicating the import list.
Task 8: minor (deferred): the integration "is a zod schema" check is a shape proxy (object + two callables), not `instanceof z.ZodType`, because zod is not a dependency of tests/integration.
Task 8: minor (deferred): `packages/contracts/package.json` exports/types still point at `src/index.ts` while `pnpm build` emits an unconsumed `dist/` — wiring the export map to the built artifact belongs to the packaging plan.

## Final whole-branch review (base 85a9a7d..f6aae4a)

Verdict: With fixes. 1 Critical, 11 Important, plus a deferred-minor triage list.

Ruling: the plan's key DENY list in logging.ts is a plan defect and is replaced with an ALLOW list. AGENTS.md and the roadmap both specify "Logs carry IDs, timings, counts, state transitions, and result codes only" — that is an allow-list policy, and a deny list can never satisfy the plan's own Exit Criterion that no source excerpt or token can reach a log line. Cost if wrong: log fields outside the allow list are redacted (over-redaction, the safe direction).
Ruling: the byte-cap refine expression mandated by the plan (JSON.stringify inside a refine) is a plan defect; it is wrapped so a non-serialisable payload fails closed with a typed ContractValidationError instead of a raw TypeError. The spec says "rejected with a typed error". Cost if wrong: none — the accepted set is unchanged.
Ruling: `isoTimestampSchema` gains a Date-representability refine. A contract that accepts `2026-13-45T99:99:99Z` breaks `new Date(...).toISOString()` in every consumer. Cost if wrong: a stricter timestamp check.
Ruling: CODEOWNERS and SECURITY.md are NOT added — both need a real GitHub org/team handle and a security contact that only the human can supply. The dependency/update policy and versioning rules go into AGENTS.md instead, and the CODEOWNERS/SECURITY.md gap is recorded as an open CP1.1 item for the human.
Ruling: no README for packages/contracts — the plan does not request it and AGENTS.md plus the ledger carry the policy. Add it with the first real consumer if wanted.

Fix wave dispatched as two workers on disjoint file sets (A: logging.ts policy and robustness; B: contracts correctness, barrel, tooling, CI), then ONE scoped re-review over the whole fix range.

Fix wave A (logging allow-list policy + robustness) — commit 1c6f163
Fix wave B (contract validation, redaction coverage, CI hygiene, AGENTS.md policy) — commit 0e0b6bf
Fix wave re-review 1: all 11 findings + 4 deferred must-fixes addressed; 3 residual defects found (BigInt crash, invalid-Date crash, home mask corrupting legit paths)
Fix wave round 2 (logging crash paths + vacuous test) — commit 5ee428f
Fix wave re-review 2: all 4 findings addressed. Two residual mask-coverage narrowings (a home path preceded by a word character, and a dotted account name) are direct consequences of the required rule and are documented in the implementer's report; one duplicate test name in logging.test.ts remains (Minor, deferred).
Plan amendments recorded in the plan file — commit 491dabd.

FINAL STATE
- Full check set green: pnpm lint, pnpm format:check, pnpm typecheck, pnpm test (113 pass), pnpm test:integration (4 pass), pnpm test:e2e (0 files, exit 0), pnpm build.
- Branch: feature/cp1-foundation. Not merged — the repo has no remote, so merging is the human's call.
- The SDD workspace is KEPT (not deleted) on purpose: it holds the rulings and the deferred-minor list, and the skill requires rulings to reach the human rather than die with the workspace.
