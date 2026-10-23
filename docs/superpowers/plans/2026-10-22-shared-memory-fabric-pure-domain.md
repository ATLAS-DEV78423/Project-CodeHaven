# Shared Memory Fabric — Pure Domain Wave Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the executable core of the Shared Memory Fabric — strict memory contracts, a
deterministic local memory projection, anchor freshness, the agent-start memory prompt package, and
MemPalace import/export — as pure, dependency-light TypeScript packages.

**Architecture:** `packages/contracts` owns every wire shape (memory items, claims, anchors,
proposals, durable memory events) behind strict zod schemas. `packages/memory-core` is a pure domain
package: deterministic IDs, scope policy, claim conflict detection, an event-sourced projection that
rebuilds identically from the same event stream, anchor freshness, and MemPalace import/export.
`packages/context-core` assembles the versioned agent-start memory prompt package from approved and
fresh memory only. No I/O, no network, no backend: every behaviour is a pure function over typed
values and is verified with `node --test`.

**Tech Stack:** TypeScript 6 (ESM, `nodenext`, `.ts` import extensions), zod 4.6.7 (contracts
only), Node 26 built-in test runner, Biome 2.5.15, pnpm 12.14.0 workspaces with TypeScript project
references.

**Spec:** `docs/superpowers/plans/2026-10-22-shared-memory-fabric.md` (the Shared Memory Fabric
design; this plan implements its Tasks 1, 2, 3, 4, and 10).

## Scope of this wave

The fabric design lists eleven tasks. This wave implements the five that do **not** depend on
checkpoints that do not exist in this repository yet.

| Fabric task | Plan task | Status here |
|---|---|---|
| T1 strict memory contracts | Task 1 | implemented |
| T2 local vault + replayable projection | Task 2 | implemented (projection side; local SQLite vault is CP4) |
| T3 anchor freshness | Task 3 | implemented |
| T4 agent-start prompt + session-start package | Task 4 | implemented |
| T10 MemPalace import/export | Task 5 | implemented |
| T5 bridge/extension memory commands | — | **deferred** — needs the CP4 context seam wired into the bridge |
| T6 adapter delivery | — | **deferred** — needs CP5 `packages/agent-core` and a provider adapter |
| T7 backend persistence + authorization | — | **deferred** — needs CP2 identity/workspaces/roles and CP3 durable events |
| T8 two-user/two-agent synchronization | — | **deferred** — needs Task 7 |
| T9 memory review-queue UI | — | **deferred** — needs Task 5's bridge commands |
| T11 security/ops evidence | Task 6 (partial) | threat model + prompt contract docs only; the rest needs T7 |

Deferred tasks are recorded here so the next session does not re-derive the dependency analysis.
Their blocking dependencies are: CP2 (`packages/db`, `apps/api`, identity, roles, revocation), CP3
(durable event store + authenticated realtime), CP4 (local index/Git seam in the bridge), CP5
(`packages/agent-core` adapter contract).

## Global Constraints

- Every dependency is pinned to an exact version; no `^` or `~` ranges. `pnpm-lock.yaml` is
  committed and CI installs with `pnpm install --frozen-lockfile`.
- `packages/contracts` gains no runtime dependency other than the existing `zod` dependency.
- `packages/memory-core` and `packages/context-core` depend on workspace packages only
  (`@codehaven/contracts`, `@codehaven/memory-core`). No network, database, or filesystem access
  outside `node:crypto` hashing.
- Source is ESM with `nodenext`; relative imports carry the explicit `.ts` extension.
- `node --test` is the only test runner. No test framework dependency is added.
- Biome is the only linter and formatter. `pnpm lint` and `pnpm format:check` must pass.
- Type-only imports use `import type` (`verbatimModuleSyntax`); no enums, namespaces, or parameter
  properties (`erasableSyntaxOnly`).
- Strict zod objects everywhere: unknown keys are rejected. This is the mechanism that keeps
  prompts, transcripts, shell output, credentials, and raw source out of memory payloads.
- Repository source, prompts, transcripts, shell output, environment values, and provider
  credentials never enter a memory statement, claim, event payload, manifest entry, or export.
- No shared memory is ever approved by an agent: the approval path is a human or system actor only.
- Graph edges are a rebuildable projection of typed claims. The projection is never the authority.
- Stale, rejected, archived, superseded, out-of-scope, and over-budget memory is excluded from
  default agent context and stays inspectable with a reason code.
- **Do not commit or push.** The fabric design forbids committing implementation changes without
  explicit user authorization. Leave every change in the working tree and report the diff.
- Stable commands: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`,
  `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`.

## Review Focus

Five input classes or failure modes the fabric design implies but does not spell out as tests.
Each is pinned to a task below.

1. **A statement that carries a credential.** A token, private key, AWS key id, or bearer header
   pasted into a memory statement must be rejected by the contract, not merely discouraged.
   → Task 1.
2. **A path that escapes the repository.** `../../etc/passwd`, `/abs/path`, `a\b.ts`, a NUL byte,
   or an empty segment in an anchor must be rejected. → Task 1.
3. **Two agents approving the same decision at once.** Both proposals must survive as a conflict
   set; neither may overwrite the other, and no active edge may exist for both. → Task 2.
4. **A memory anchored to a file the user just edited.** The next session-start package must omit
   it and record an exclusion reason; it must not be silently refreshed. → Task 3 and Task 4.
5. **A prompt package larger than the provider budget.** Over-budget entries are dropped
   lowest-ranked-first and reported as excluded with reason `over_budget` — never silently
   truncated mid-statement. → Task 4.

---

## Wave map and file ownership

| Wave | Task | Owner | Files owned (exclusive) |
|---|---|---|---|
| 0 | Task 0 scaffolding | orchestrator | `packages/memory-core/package.json`, `packages/memory-core/tsconfig.json`, `packages/context-core/package.json`, `packages/context-core/tsconfig.json`, root `tsconfig.json`, `pnpm-lock.yaml` |
| 1 | Task 1 contracts | agent `contracts` | `packages/contracts/src/{memory,memory-events,capabilities,ids,index}.ts`, `packages/contracts/test/{memory,memory-events,capabilities,index}.test.ts` |
| 2 | Task 2 memory core | agent `memory-core` | `packages/memory-core/src/{ids,policy,claims,conflicts,replay,graph-projector}.ts`, `packages/memory-core/test/{policy,claims,conflicts,replay,graph-projector}.test.ts` |
| 2 | Task 3 freshness | agent `freshness` | `packages/memory-core/src/freshness.ts`, `packages/memory-core/test/freshness.test.ts` |
| 3 | Task 4 context core | agent `context-core` | `packages/context-core/src/*.ts`, `packages/context-core/test/*.test.ts` |
| 3 | Task 5 mempalace | agent `mempalace` | `packages/memory-core/src/{import-mempalace,export}.ts`, `packages/memory-core/test/{import-mempalace,export}.test.ts` |
| 4 | Task 6 integration | orchestrator | `packages/memory-core/src/index.ts`, `packages/context-core/src/index.ts`, `docs/architecture/*.md` |

Waves 2 and 3 run their agents in parallel. An agent never edits a file outside its ownership row,
never runs `pnpm install`, and never runs `tsc --build` (build output races). Each agent verifies
with `node --test <its own test files>`; the orchestrator runs the full repository check set at the
end of each wave.

---

### Task 0: Workspace scaffolding for the two new packages

**Files:**
- Create: `packages/memory-core/package.json`
- Create: `packages/memory-core/tsconfig.json`
- Create: `packages/context-core/package.json`
- Create: `packages/context-core/tsconfig.json`
- Modify: root `tsconfig.json`
- Modify: `pnpm-lock.yaml` (generated)

**Interfaces:**
- Consumes: nothing.
- Produces: two workspace packages, `@codehaven/memory-core` and `@codehaven/context-core`, that
  later tasks fill. `@codehaven/memory-core` depends on `@codehaven/contracts`;
  `@codehaven/context-core` depends on `@codehaven/contracts` and `@codehaven/memory-core`.

- [ ] **Step 1: Create `packages/memory-core/package.json`**

```json
{
  "name": "@codehaven/memory-core",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "types": "./src/index.ts",
  "dependencies": { "@codehaven/contracts": "workspace:*" }
}
```

- [ ] **Step 2: Create `packages/memory-core/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "tsBuildInfoFile": "dist/.tsbuildinfo"
  },
  "references": [{ "path": "../contracts" }],
  "include": ["src/**/*.ts"]
}
```

- [ ] **Step 3: Create `packages/context-core/package.json`**

```json
{
  "name": "@codehaven/context-core",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "types": "./src/index.ts",
  "dependencies": {
    "@codehaven/contracts": "workspace:*",
    "@codehaven/memory-core": "workspace:*"
  }
}
```

- [ ] **Step 4: Create `packages/context-core/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "tsBuildInfoFile": "dist/.tsbuildinfo"
  },
  "references": [{ "path": "../contracts" }, { "path": "../memory-core" }],
  "include": ["src/**/*.ts"]
}
```

- [ ] **Step 5: Add both packages to the root `tsconfig.json` references**

The `references` array becomes, in this order: `packages/contracts`, `packages/collaboration-domain`,
`packages/memory-core`, `packages/context-core`, `apps/local-agent-bridge`,
`apps/desktop-extension`.

- [ ] **Step 6: Install so the workspace links and the lockfile are current**

Run: `pnpm install`
Expected: the two new importers appear in `pnpm-lock.yaml`; `packages/memory-core/node_modules/@codehaven/contracts`
and `packages/context-core/node_modules/@codehaven/{contracts,memory-core}` exist as symlinks; the
command exits 0.

- [ ] **Step 7: Verify the repository is still green**

Run: `pnpm typecheck && pnpm test`
Expected: PASS. The two new packages have no source files yet, so `tsc --build` must not fail on
their empty `include`.

---

### Task 1: Strict memory contracts

**Files:**
- Create: `packages/contracts/src/memory.ts`
- Create: `packages/contracts/src/memory-events.ts`
- Modify: `packages/contracts/src/capabilities.ts`
- Modify: `packages/contracts/src/ids.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/contracts/test/memory.test.ts`
- Create: `packages/contracts/test/memory-events.test.ts`
- Modify: `packages/contracts/test/capabilities.test.ts`
- Modify: `packages/contracts/test/index.test.ts`

**Interfaces:**
- Consumes: `uuidSchema`, `userIdSchema`, `workspaceIdSchema`, `sessionIdSchema`,
  `repoRelativePathSchema`, `isoTimestampSchema` from the existing contracts modules.
- Produces (all from `@codehaven/contracts`):

```ts
// packages/contracts/src/ids.ts (additions)
export const agentIdSchema;        // z.infer → AgentId
export const systemActorIdSchema;  // z.infer → SystemActorId

// packages/contracts/src/memory.ts
export const MEMORY_SCHEMA_VERSION: 1;
export const MEMORY_STATEMENT_MAX_LENGTH: 2000;
export const MEMORY_MAX_CLAIMS: 32;
export const MEMORY_MAX_SOURCE_REFS: 16;
export const MEMORY_MAX_ANCHORS: 32;
export const MEMORY_ENTITY_NAME_MAX_LENGTH: 256;
export const MEMORY_SECRET_PATTERN: RegExp;
export const memoryScopeSchema;       // "agent_private" | "user_private" | "session_shared"
                                      // | "workspace_shared" | "portable_user"
export const memoryKindSchema;        // "fact" | "decision" | "constraint" | "preference"
                                      // | "handoff" | "lesson" | "episode"
export const memoryStatusSchema;      // "proposed" | "approved" | "possibly_stale" | "stale"
                                      // | "refreshed" | "superseded" | "rejected" | "archived"
export const memoryActorKindSchema;   // "user" | "agent" | "agent_instance" | "system"
export const memorySourceKindSchema;  // "user_confirmed" | "agent_proposal" | "session_event"
                                      // | "commit" | "test_result" | "handoff" | "explicit_share"
                                      // | "mempalace_import"
export const memoryEntityKindSchema;  // "user" | "agent" | "agent_run" | "device" | "lane"
                                      // | "workspace" | "session" | "task" | "file" | "directory"
                                      // | "symbol" | "commit" | "decision" | "memory" | "evidence"
                                      // | "provider" | "test" | "handoff" | "resource"
export const memoryRelationSchema;    // "owns" | "runs" | "participates_in" | "works_on"
                                      // | "proposed" | "approved_by" | "derived_from"
                                      // | "anchored_to" | "mentions" | "modified" | "depends_on"
                                      // | "blocked_by" | "supersedes" | "validated_by"
                                      // | "stale_when" | "concerns" | "conflicts_with"
export const memoryIdSchema;          // z.infer → MemoryId
export const memoryClaimIdSchema;     // z.infer → MemoryClaimId
export const memoryEntityIdSchema;    // z.infer → MemoryEntityId
export const conflictSetIdSchema;     // z.infer → ConflictSetId
export const memoryActorRefSchema;
export const memorySourceRefSchema;
export const memoryAnchorKindSchema; // "file" | "symbol" | "commit" | "test" | "session"
export const memoryAnchorSchema;
export const memoryEntityRefSchema;
export const memoryClaimSchema;
export const memoryItemSchema;
export const memoryProposalSchema;
export const memoryManifestEntrySchema;
export const excludedContextEntrySchema;
// The barrel also exports the inferred types: MemoryScope, MemoryKind, MemoryStatus,
// MemoryActorKind, MemorySourceKind, MemoryEntityKind, MemoryRelation, MemoryActorRef,
// MemorySourceRef, MemoryAnchor, MemoryEntityRef, MemoryClaim, MemoryItem, MemoryProposal,
// MemoryManifestEntry, ExcludedContextEntry, MemoryId, MemoryClaimId, MemoryEntityId,
// ConflictSetId, AgentId, SystemActorId.

// packages/contracts/src/memory-events.ts
export const MEMORY_EVENT_SCHEMA_VERSION: 1;
export const memoryEventTypeSchema;   // "memory.proposed" | "memory.approved" | "memory.rejected"
                                      // | "memory.edited" | "memory.superseded"
                                      // | "memory.possibly_stale" | "memory.stale_confirmed"
                                      // | "memory.refreshed" | "memory.archived"
                                      // | "memory.conflict_opened" | "memory.conflict_resolved"
                                      // | "memory.cursor_acknowledged"
export const memoryEventSchema;
export type MemoryEventPayload;

// packages/contracts/src/capabilities.ts (additions to agentCapabilitiesSchema)
memoryContext: boolean (defaults to false)
structuredMemoryProposals: boolean (defaults to false)
```

**Required behavior:**

- `memoryScopeSchema`, `memoryKindSchema`, `memoryStatusSchema`, `memoryActorKindSchema`,
  `memorySourceKindSchema`, `memoryEntityKindSchema`, and `memoryRelationSchema` are exactly the
  enumerations listed above. Relation names outside the vocabulary are rejected — prose is never
  normalized into a predicate.
- `memoryIdSchema`, `memoryClaimIdSchema`, `memoryEntityIdSchema`, and `conflictSetIdSchema` are
  branded lowercase canonical UUIDs, following the existing `ids.ts` convention.
- `memoryActorRefSchema` is a strict object: `actorId` (user | agent | system), `kind`
  (`memoryActorKindSchema`), and optional `ownerUserId`, `deviceId`, `laneId`, `providerId`.
  `kind: "user"` requires `ownerUserId`; `kind: "agent"` or `"agent_instance"` requires `ownerUserId`
  and `laneId`; `kind: "system"` requires neither.
- `memorySourceRefSchema` is a strict object: `kind` (`memorySourceKindSchema`), `refId`
  (1–128 chars), optional `contentHash` (64 lowercase hex), `capturedAt` (ISO timestamp).
- `memoryAnchorSchema` is a discriminated union on `kind`:
  - `file`: `path` (`repoRelativePathSchema`), `contentHash` (64 lowercase hex)
  - `symbol`: `path`, `symbol` (1–256 chars, no control characters), `contentHash`
  - `commit`: `commit` (40 lowercase hex)
  - `test`: `testId` (1–128 chars), `resultCode` (`"passed" | "failed" | "skipped"`)
  - `session`: `sessionId`
- `memoryEntityRefSchema` is a strict object: `kind` (`memoryEntityKindSchema`), `name` (1–256
  chars matching `/^[a-z0-9][a-z0-9._:-]*$/` — a code, never prose), optional `entityId`.
- `memoryClaimSchema` is a strict object: `id` (`MemoryClaimId`), `memoryId` (`MemoryId`), `subject`
  (`memoryEntityRefSchema`), `predicate` (`memoryRelationSchema`), `object`
  (`memoryEntityRefSchema` or an entity-name code string), `confidence` (0–1), optional `validFrom`
  / `validTo`, `status` (`"active" | "possibly_stale" | "stale" | "superseded"`), `sourceRefs`
  (array of `memorySourceRefSchema`, max 16).
- `memoryItemSchema` is a strict object with the fabric §5.2 fields: `id` (`MemoryId`),
  `schemaVersion` (literal 1), optional `workspaceId` / `sessionId`, `scope`, `kind`, `statement`,
  `status`, `confidence`, `author` (`memoryActorRefSchema`), optional `proposedBy`, `sourceRefs`,
  `anchors`, `basedOnCommit` (40 lowercase hex), optional `validFrom` / `validTo`, optional
  `conflictSetId`, optional `supersedesMemoryId`, `createdAt`, `updatedAt`.
  Refinements:
  - `statement` is 1–2000 chars and must not match `MEMORY_SECRET_PATTERN`.
  - `scope: "workspace_shared"` requires `workspaceId`; `scope: "session_shared"` requires both
    `workspaceId` and `sessionId`; `scope: "user_private"` and `"agent_private"` must not carry a
    `workspaceId`.
  - `validTo`, when present, must be strictly after `validFrom`.
  - `status` of `"approved"`, `"superseded"`, or `"refreshed"` requires at least one `sourceRef`.
  - `sourceRefs` max 16, `anchors` max 32.
- `memoryProposalSchema` is a strict object: `schemaVersion` (literal 1), optional `workspaceId` /
  `sessionId`, `scope`, `kind`, `statement`, `claims` (array of
  `{ subject: memoryEntityRefSchema, predicate: memoryRelationSchema, object: memoryEntityRefSchema | string }`,
  max 32), `anchors` (max 32), `sourceRefs` (max 16), `confidence` (0–1), `idempotencyKey`
  (1–128 chars), optional `expectedWorkspaceRevision` (non-negative integer). It applies the same
  statement, scope, and temporal refinements as `memoryItemSchema`.
- `memoryManifestEntrySchema` is a strict object: `memoryId` (string 1–64), `scope`, `kind`,
  `status`, `confidence`, `statement` (1–2000, secret-screened), `reason` (1–200 chars,
  secret-screened), `sourceKind` (`memorySourceKindSchema`), `anchors` (array of
  `{ kind: memoryAnchorKindSchema, path?, symbol?, contentHash? }`, max 32), `approxBytes`
  (non-negative integer). It carries no source text beyond the statement.
- `excludedContextEntrySchema` is a strict object: `memoryId` (string 1–64), `reason` (one of
  `"not_approved" | "stale" | "scope_denied" | "rejected" | "archived" | "superseded" |
  "over_budget" | "redaction_required"`), `detail` (optional, 1–200 chars).
- `memoryEventSchema` is a discriminated union on `type` over the twelve event types. The envelope
  is strict: `eventId` (`eventIdSchema`), `workspaceId`, optional `sessionId`, `sequence`
  (non-negative integer), `schemaVersion` (literal 1), `type`, `actorId` (user | agent | system),
  `idempotencyKey` (1–128 chars), `occurredAt` (ISO timestamp), `payload`.
  Payload shapes:
  - content payload (`memory.proposed`, `memory.approved`, `memory.edited`, `memory.refreshed`):
    `memoryId`, `scope`, `status`, `kind`, `statement`, `claims` (max 32), `anchors` (max 32),
    `sourceRefs` (max 16), `confidence`, `revision` (positive integer), `actor`
    (`memoryActorRefSchema`), `reasonCode` (1–128 chars).
  - transition payload (`memory.rejected`, `memory.superseded`, `memory.possibly_stale`,
    `memory.stale_confirmed`, `memory.archived`, `memory.conflict_opened`,
    `memory.conflict_resolved`): `memoryId`, `scope`, `status`, `revision`, `actor`, `reasonCode`,
    optional `supersedesMemoryId`, optional `conflictSetId`, optional `acceptedMemoryId`.
  - `memory.cursor_acknowledged` payload: `sequence` (non-negative integer) only.
  Event refinements:
  - The payload `scope` must never be `agent_private` or `user_private`.
  - `memory.approved`, `memory.refreshed`, and `memory.superseded` require at least one `sourceRef`.
  - `memory.approved`, `memory.rejected`, `memory.superseded`, `memory.stale_confirmed`,
    `memory.archived`, and `memory.conflict_resolved` require `payload.actor.kind` to be `"user"` or
    `"system"` — an agent actor is rejected. This is the wire-level enforcement of "agents cannot
    approve".
  - `payload.actor.actorId` must equal the envelope `actorId`.
  - `memory.refreshed` requires `supersedesMemoryId` to be present.
  - `memory.superseded` requires `supersedesMemoryId` to be present.
  - `memory.conflict_resolved` requires `conflictSetId` and `acceptedMemoryId`.
- `MEMORY_SECRET_PATTERN` matches, case-insensitively: a `-----BEGIN ... PRIVATE KEY-----` header,
  an `sk-`/`pk-`/`ghp_`/`gho_`/`github_pat_`/`xoxb-`/`xoxp-`/`xoxr-`/`xoxs-`/`xoxa-`/`xoxe-`
  prefixed token of 16 or more following characters, an `AKIA` followed by 16 uppercase
  alphanumerics, or `Bearer` followed by 20 or more token characters.
- Every free-text field that can reach a shared event payload or a manifest entry is screened
  against `MEMORY_SECRET_PATTERN`: the item and proposal `statement`, the manifest `statement` and
  `reason`, the event `reasonCode`, the source reference `refId`, and the anchor `symbol`. A
  credential-shaped value in any of them is a validation error, not a warning.
- An item whose `status` is `"approved"` must have an `author` whose `kind` is `"user"` or
  `"system"`; an agent-authored item can never be persisted as approved.
- `agentCapabilitiesSchema` gains `memoryContext: z.boolean().default(false)` and
  `structuredMemoryProposals: z.boolean().default(false)`. A manifest that omits them parses with
  both set to `false`.

**TDD steps:**

- [ ] **Step 1: Write the failing contract tests in `packages/contracts/test/memory.test.ts`**

Pin these test names and assertions:

```ts
test("a memory item parses with every optional field present");
test("a workspace-scoped item requires a workspace id");
test("a session-scoped item requires a workspace id and a session id");
test("a private item must not carry a workspace id");
test("an item rejects an unknown key");
test("an item rejects a statement carrying a credential");
test("an item rejects an absolute anchor path");
test("an item rejects a traversing anchor path");
test("an item rejects a backslash anchor path");
test("an item rejects an invalid content hash");
test("an item rejects an invalid commit hash");
test("an item rejects a control character in an anchor symbol");
test("an item rejects an invalid temporal range");
test("an approved item requires a source reference");
test("a rejected item needs no source reference");
test("a proposal rejects more than the maximum number of claims");
test("an item rejects more than the maximum number of anchors");
test("a claim rejects a predicate outside the relation vocabulary");
test("a claim rejects an entity name that is prose");
test("a proposal parses with a bounded statement and claims");
test("a proposal rejects an unknown key");
test("a manifest entry parses with its reason and anchors");
test("an excluded context entry accepts only the known reason codes");
```

- [ ] **Step 2: Write the failing event tests in `packages/contracts/test/memory-events.test.ts`**

```ts
test("a proposed memory event parses");
test("an approved memory event parses with a human actor");
test("an approved memory event rejects an agent actor");
test("an archived memory event rejects an agent actor");
test("a conflict resolution event rejects an agent actor");
test("an approved memory event requires a source reference");
test("an event rejects a private scope payload");
test("an event rejects a payload actor that differs from the envelope actor");
test("a refreshed event requires the memory it refreshes");
test("a superseded event requires the memory it supersedes");
test("a conflict resolved event requires an accepted memory");
test("a cursor acknowledged event carries only a sequence");
test("an event rejects an unknown type");
test("an event rejects an unsupported schema version");
test("an event payload rejects a prompt field");
test("an event payload rejects a transcript field");
test("an event payload rejects a stdout field");
test("an event payload rejects a credential field");
```

- [ ] **Step 3: Run the two test files and verify they fail**

Run: `node --test packages/contracts/test/memory.test.ts packages/contracts/test/memory-events.test.ts`
Expected: FAIL — the module `../src/memory.ts` does not exist.

- [ ] **Step 4: Implement `packages/contracts/src/ids.ts` additions**

Add `agentIdSchema = uuidSchema.brand<"AgentId">()` and
`systemActorIdSchema = uuidSchema.brand<"SystemActorId">()` next to the existing branded IDs, and
export the `AgentId` / `SystemActorId` types.

- [ ] **Step 5: Implement `packages/contracts/src/memory.ts`**

Write the enumerations, the branded IDs, the limits as exported constants, the secret pattern, and
the strict schemas with the refinements listed above. Use `z.strictObject` for every object so an
unknown key is always a rejection. Use `z.discriminatedUnion("kind", [...])` for anchors.

- [ ] **Step 6: Implement `packages/contracts/src/memory-events.ts`**

Write the event type enumeration, the envelope, the content and transition payload schemas, the
cursor payload, and the discriminated union with the per-type refinements. Compare the payload
actor id to the envelope actor id in a `superRefine`.

- [ ] **Step 7: Add the two capability fields in `packages/contracts/src/capabilities.ts`**

Append `memoryContext: z.boolean().default(false)` and
`structuredMemoryProposals: z.boolean().default(false)` to `agentCapabilitiesSchema`.

- [ ] **Step 8: Update `packages/contracts/test/capabilities.test.ts`**

The existing test `agentCapabilitiesSchema accepts a capability set` asserts a deep equality
between the parsed value and its input. Change it to assert that the parsed value deep-equals
`{ ...capabilities, memoryContext: false, structuredMemoryProposals: false }`, and add:

```ts
test("a capability set without the memory fields parses with both disabled");
test("a capability set can enable structured memory proposals");
```

- [ ] **Step 9: Export the new surface from `packages/contracts/src/index.ts`**

Export every new schema, constant, and type from `./memory.ts` and `./memory-events.ts`, and the two
new id schemas and types from `./ids.ts`. Keep the export style of the existing barrel: a
`export type { ... }` block and a `export { ... }` block per module.

- [ ] **Step 10: Update `packages/contracts/test/index.test.ts`**

Add every new public value name to `PUBLIC_NAMES` and every new public type to `PublicTypes`. The
barrel test asserts the exported name set exactly, so a missing or extra export fails here.

- [ ] **Step 11: Run the contracts test suite**

Run: `node --test packages/contracts/test/*.test.ts`
Expected: PASS — every test file, including the pre-existing ones.

- [ ] **Step 12: Verify formatting and lint for the touched files**

Run: `pnpm exec biome check --formatter-enabled=false packages/contracts && pnpm exec biome format packages/contracts`
Expected: no diagnostics; the formatter reports files unchanged or writes them in place.

---

### Task 2: Memory domain core — deterministic IDs, policy, claims, conflicts, replay, projection

**Files:**
- Create: `packages/memory-core/src/ids.ts`
- Create: `packages/memory-core/src/policy.ts`
- Create: `packages/memory-core/src/claims.ts`
- Create: `packages/memory-core/src/conflicts.ts`
- Create: `packages/memory-core/src/replay.ts`
- Create: `packages/memory-core/src/graph-projector.ts`
- Create: `packages/memory-core/test/policy.test.ts`
- Create: `packages/memory-core/test/claims.test.ts`
- Create: `packages/memory-core/test/conflicts.test.ts`
- Create: `packages/memory-core/test/replay.test.ts`
- Create: `packages/memory-core/test/graph-projector.test.ts`

**Interfaces:**
- Consumes: from `@codehaven/contracts` — `MemoryId`, `MemoryClaimId`, `MemoryEntityId`,
  `ConflictSetId`, `MemoryScope`, `MemoryKind`, `MemoryStatus`, `MemoryActorRef`, `MemoryClaim`,
  `MemoryItem`, `MemoryEvent`, `MemoryEntityKind`, `MemoryRelation`, `UserId`, `LaneId`,
  `WorkspaceId`.
- Produces (from `@codehaven/memory-core`):

```ts
// src/ids.ts
export const deriveDeterministicId = (canonical: string): string;   // 32 hex → dashed uuid
export const deriveEntityId = (entity: { kind: MemoryEntityKind; name: string }): MemoryEntityId;
export const deriveClaimId = (memoryId: MemoryId, tupleKey: string): MemoryClaimId;
export const deriveEdgeId = (tupleKey: string): string;

// src/claims.ts
export type CanonicalClaimTuple = { subject: string; predicate: string; object: string };
export const claimTuple = (claim: MemoryClaim): CanonicalClaimTuple;
export const claimTupleKey = (tuple: CanonicalClaimTuple): string;   // "subject|predicate|object"
export const claimsConflict = (left: MemoryClaim, right: MemoryClaim): boolean;

// src/conflicts.ts
export interface MemoryConflictSet {
  conflictSetId: ConflictSetId;
  workspaceId: WorkspaceId;
  subject: string;
  predicate: string;
  memoryIds: readonly MemoryId[];
  status: "open" | "resolved";
  openedAt: string;
  acceptedMemoryId?: MemoryId;
}
export const detectConflicts = (
  claims: readonly MemoryClaim[],
  context: { workspaceId: WorkspaceId; openedAt: string },
): readonly MemoryConflictSet[];

// src/policy.ts
export interface MemoryPolicy {
  canRead(actor: MemoryActorRef, item: MemoryItem): boolean;
  canPropose(actor: MemoryActorRef, scope: MemoryScope): boolean;
  canApprove(actor: MemoryActorRef, item: MemoryItem): boolean;
  canArchive(actor: MemoryActorRef, item: MemoryItem): boolean;
}
export const createDefaultMemoryPolicy = (options?: { ownerUserId?: UserId }): MemoryPolicy;

// src/graph-projector.ts
export interface MemoryEntity {
  id: MemoryEntityId;
  kind: MemoryEntityKind;
  name: string;
  label?: string;
}
export interface MemoryGraphEdge {
  id: string;
  from: MemoryEntityId;
  relation: MemoryRelation;
  to: MemoryEntityId;
  claimIds: readonly MemoryClaimId[];
  memoryIds: readonly MemoryId[];
  confidence: number;
  provenance: "confirmed" | "inferred";
  current: boolean;
  validFrom?: string;
  validTo?: string;
}
export const projectGraph = (
  claims: readonly MemoryClaim[],
  items: readonly MemoryItem[],
): { entities: readonly MemoryEntity[]; edges: readonly MemoryGraphEdge[] };

// src/replay.ts
export type ProjectionRejectionCode =
  | "event_id_reuse" | "sequence_gap" | "out_of_order" | "private_scope";
export type ProjectionResult =
  | { status: "ok"; value: MemorySnapshot; applied: number }
  | { status: "rejected"; code: ProjectionRejectionCode; message: string };
export interface MemorySnapshot {
  items: readonly MemoryItem[];
  claims: readonly MemoryClaim[];
  entities: readonly MemoryEntity[];
  edges: readonly MemoryGraphEdge[];
  conflicts: readonly MemoryConflictSet[];
  lastEventSequence: number;
}
export interface MemoryProjection {
  apply(event: MemoryEvent): ProjectionResult;
  applyBatch(events: readonly MemoryEvent[]): ProjectionResult;
  snapshot(): MemorySnapshot;
  eventsAfter(sequence: number): readonly MemoryEvent[];
  rebuild(events: readonly MemoryEvent[]): MemorySnapshot;
}
export const createMemoryProjection = (options?: { workspaceId?: WorkspaceId }): MemoryProjection;
```

**Required behavior:**

- `deriveDeterministicId` hashes its input with SHA-256 (`node:crypto`) and formats the first 32
  hex characters as a dashed lowercase UUID. It is a pure function: the same canonical string
  always yields the same id, on every machine and in every rebuild.
- `deriveEntityId` hashes `"entity|{kind}|{name}"`; `deriveClaimId` hashes
  `"claim|{memoryId}|{tupleKey}"`; `deriveEdgeId` hashes `"edge|{tupleKey}"`. The edge id therefore
  converges two memories that assert the same tuple onto one edge, while the claim id stays
  memory-scoped.
- `claimTuple` normalizes a claim into `{ subject, predicate, object }` where subject and object
  are the entity names and the object may be a bare code string. `claimTupleKey` joins them with
  `|`. Names are codes, so the key never contains a delimiter ambiguity.
- `claimsConflict` is true when two claims share subject and predicate, hold different objects, and
  both have status `"active"`.
- `detectConflicts` groups active claims by subject and predicate, finds the groups that hold more
  than one distinct object, and returns one `MemoryConflictSet` per group. The conflict set id is
  derived from `"conflict|{workspaceId}|{subject}|{predicate}"`, so opening a second conflicting
  memory does not change the id. `memoryIds` are sorted. The workspace id and the open time are
  required inputs — a conflict set never carries a placeholder workspace or a sentinel timestamp.
  An empty input returns an empty array.
- `createDefaultMemoryPolicy` implements the fabric §1.2 matrix:
  - `canRead`: `workspace_shared` and `session_shared` are readable by any actor in the workspace
    (workspace membership is CP2's authorization concern, not this package's); `user_private` and
    `portable_user` are readable only by an actor whose `ownerUserId` equals the item author's
    `ownerUserId`; `agent_private` is readable only by an agent actor whose `laneId` equals the
    item author's `laneId`.
  - `canPropose`: true for every scope and every actor kind — an agent may propose.
  - `canApprove`: false for `"agent"` and `"agent_instance"`; true for `"user"` and `"system"`.
  - `canArchive`: false for `"agent"` and `"agent_instance"`; true for `"user"` and `"system"`.
  - `options.ownerUserId`, when given, restricts `user_private` and `portable_user` reads to that
    owner.
- The projection keeps `items`, `claims`, `conflicts`, and the applied event log in memory.
  `apply` handles one event:
  - An event whose `eventId` was already applied is compared by canonical JSON: identical payload
    and envelope → ignored, result `status: "ok"` with `applied: 0`; different content → result
    `status: "rejected"` with code `"event_id_reuse"`.
  - An event whose `sequence` is not exactly `lastEventSequence + 1` is rejected with
    `"sequence_gap"` when it is ahead and `"out_of_order"` when it is at or below the last applied
    sequence. The first applied event of a stream may carry sequence 0 or 1; from the second event
    on, the sequence must be exactly one greater than the last applied one. A rejected event never
    mutates the projection.
  - An event whose payload scope is `agent_private` or `user_private` is rejected with
    `"private_scope"`.
  - `memory.proposed` creates a `MemoryItem` with status `"proposed"` and stores its claims with
    status `"active"` but excludes them from the current edge set.
  - `memory.approved` sets the item status to `"approved"` and makes its claims current.
  - `memory.rejected` sets the item status to `"rejected"`.
  - `memory.edited` replaces the item content (statement, claims, anchors, source refs, confidence)
    and keeps the current status.
  - `memory.superseded` sets the item status to `"superseded"` and marks its claims
    `"superseded"`; the historical claims stay queryable and their edges stay in the snapshot with
    `current: false`.
  - `memory.possibly_stale` sets the item status to `"possibly_stale"` and its claims to
    `"possibly_stale"`.
  - `memory.stale_confirmed` sets the item status to `"stale"` and its claims to `"stale"`.
  - `memory.refreshed` creates a new item with status `"refreshed"` whose `supersedesMemoryId` is
    the refreshed memory; the refreshed predecessor's item status becomes `"stale"` and its claims
    become `"stale"`, so the predecessor leaves the default agent context.
  - `memory.archived` sets the item status to `"archived"`; its edges leave the current set but
    stay in the snapshot.
  - `memory.conflict_opened` and `memory.conflict_resolved` update the conflict set for the
    affected tuple; a resolved set records `acceptedMemoryId` and status `"resolved"`.
  - `memory.cursor_acknowledged` only advances the acknowledged sequence.
  - A proposal for a memory that already exists updates it instead of duplicating it.
- `applyBatch` is atomic: it applies the events to a copy and commits only when every event
  succeeds. A failure returns `status: "rejected"` and leaves the projection exactly as it was.
- `rebuild(events)` replays a whole event stream into a fresh projection and returns its snapshot.
  The same stream always yields the same snapshot, byte for byte after JSON serialization.
- `eventsAfter(sequence)` returns the applied events whose sequence is strictly greater.
- `projectGraph` derives entities and edges from the claims and their items:
  - An entity is created for every subject and object of every claim. Its id comes from
    `deriveEntityId`, its name is the entity name, and its kind is the entity kind. Entities are
    sorted by `(kind, name, id)`.
  - Claims with the same tuple converge on one edge whose `claimIds` and `memoryIds` list every
    backing claim and memory, sorted. `confidence` is the maximum backing confidence.
    `provenance` is `"confirmed"` when every backing claim comes from an approved or refreshed
    memory and `"inferred"` otherwise.
  - An edge is `current: true` when at least one backing claim has status `"active"` and its memory
    is approved or refreshed. Edges are sorted by `(relation, from, to, id)`.
  - A proposed, rejected, archived, superseded, or stale memory never contributes a current edge.

**TDD steps:**

- [ ] **Step 1: Write the failing policy tests in `packages/memory-core/test/policy.test.ts`**

```ts
test("an agent may propose workspace memory");
test("an agent may not approve shared memory");
test("an agent may not archive shared memory");
test("a user may approve shared memory");
test("a system actor may approve shared memory");
test("a user reads their own private memory");
test("a user does not read another user's private memory");
test("an agent reads only the private memory of its own lane");
test("a workspace member reads shared memory");
```

- [ ] **Step 2: Write the failing claims and conflicts tests**

`packages/memory-core/test/claims.test.ts`:

```ts
test("a claim tuple normalizes subject, predicate, and object");
test("two claims with different objects conflict");
test("two claims with the same object do not conflict");
test("a stale claim does not conflict");
```

`packages/memory-core/test/conflicts.test.ts`:

```ts
test("competing active claims produce one conflict set");
test("a conflict set id is stable when a second claim joins");
test("a conflict set lists the competing memory ids sorted");
test("claims with distinct predicates do not conflict");
```

- [ ] **Step 3: Write the failing replay tests in `packages/memory-core/test/replay.test.ts`**

```ts
test("a proposed event creates a proposed item");
test("an approved event makes its claims current");
test("a duplicate event with an identical payload is ignored");
test("an event id reused with a different payload is rejected");
test("a sequence gap is rejected without mutating the projection");
test("an out-of-order event is rejected without mutating the projection");
test("a batch that fails applies nothing");
test("a replayed stream rebuilds an identical snapshot");
test("a superseded claim stays queryable as history");
test("an archived memory leaves the current edge set but stays in the snapshot");
test("a private scope event is rejected");
test("events after a sequence returns the later events only");
test("a refreshed event creates a successor item and stales its predecessor");
test("a conflict resolution records the accepted memory");
```

- [ ] **Step 4: Write the failing projector tests in `packages/memory-core/test/graph-projector.test.ts`**

```ts
test("two memories asserting the same tuple converge on one edge");
test("a proposed claim produces no current edge");
test("a stale claim produces no current edge");
test("entities are sorted by kind, name, and id");
test("edges are sorted by relation, from, to, and id");
test("a user-confirmed edge outranks an inferred edge in provenance");
```

- [ ] **Step 5: Run the package tests and verify they fail**

Run: `node --test packages/memory-core/test/*.test.ts`
Expected: FAIL — `../src/policy.ts` and the other modules do not exist.

- [ ] **Step 6: Implement `packages/memory-core/src/ids.ts`**

Use `createHash` from `node:crypto`. `deriveDeterministicId` returns
`[0-8]`, `[9-13]`, `[14-18]`, `[19-23]`, `[24-32]` slices of the 32 hex characters joined by `-`.

- [ ] **Step 7: Implement `packages/memory-core/src/policy.ts`**

Implement the four predicates against the fabric §1.2 matrix.

- [ ] **Step 8: Implement `packages/memory-core/src/claims.ts` and `src/conflicts.ts`**

`claimTuple` reads `claim.subject.name`, `claim.predicate`, and `claim.object` — the object's name
when it is an entity reference, otherwise the raw code string. `detectConflicts` groups by tuple
key, keeps the groups with more than one distinct object, and derives each conflict set id from
`"conflict|{workspaceId}|{subject}|{predicate}"`.

- [ ] **Step 9: Implement `packages/memory-core/src/graph-projector.ts`**

Build the entity map and the edge map from the claims, resolve each claim's backing item by
`memoryId`, and compute `current` from the claim status and the item status.

- [ ] **Step 10: Implement `packages/memory-core/src/replay.ts`**

Keep the applied events in an array for `eventsAfter`. Compare a re-delivered event with the stored
one by canonical JSON (`JSON.stringify` of a stable key order). Implement `applyBatch` by cloning
the mutable state, applying to the clone, and swapping it in on success.

- [ ] **Step 11: Run the package tests**

Run: `node --test packages/memory-core/test/*.test.ts`
Expected: PASS.

- [ ] **Step 12: Verify formatting and lint**

Run: `pnpm exec biome check --formatter-enabled=false packages/memory-core && pnpm exec biome format packages/memory-core`
Expected: no diagnostics.

---

### Task 3: Anchor freshness resolution

**Files:**
- Create: `packages/memory-core/src/freshness.ts`
- Create: `packages/memory-core/test/freshness.test.ts`

**Interfaces:**
- Consumes: from `@codehaven/contracts` — `MemoryItem`, `MemoryAnchor`, `MemoryId`.
- Produces (from `@codehaven/memory-core`):

```ts
export type FreshnessState = "fresh" | "possibly_stale" | "stale" | "unresolvable";
export type FreshnessReason =
  | "file_hash_changed" | "file_missing" | "symbol_changed" | "symbol_missing"
  | "commit_mismatch" | "changed_path_overlap" | "index_unavailable" | "no_anchors";
export interface FreshnessResult {
  memoryId: MemoryId;
  state: FreshnessState;
  reasons: readonly FreshnessReason[];
  checkedAt: string;
  observedCommit?: string;
}
export interface LocalWorkspaceState {
  headCommit: string;
  baseCommit?: string;
  fileHashes: ReadonlyMap<string, string>;
  symbolHashes?: ReadonlyMap<string, string>;
  changedPaths: readonly string[];
}
export interface AnchorResolver {
  resolve(item: MemoryItem, workspace: LocalWorkspaceState): FreshnessResult;
  resolveMany(items: readonly MemoryItem[], workspace: LocalWorkspaceState): readonly FreshnessResult[];
}
export const createAnchorResolver = (options?: { now?: () => string }): AnchorResolver;
```

**Required behavior:**

- A `file` anchor: the path is absent from `fileHashes` → `unresolvable` with reason
  `file_missing`; the hash differs → `stale` with reason `file_hash_changed`; the hash matches →
  `fresh`. When the path is listed in `changedPaths` and the hash cannot be compared, the state is at
  least `possibly_stale` with reason `changed_path_overlap`. A path that is both missing from the
  index and listed in `changedPaths` resolves to `possibly_stale` and reports both
  `file_missing` and `changed_path_overlap` — the file may have moved or been deleted, and either
  way the memory is not current.
- A `symbol` anchor: a symbol anchor carries a single `contentHash`, which is compared against the
  file hash first and against the symbol hash when the file hash matches. The file is missing →
  `unresolvable` (`file_missing`); the file hash differs → `possibly_stale` (`file_hash_changed`)
  because the symbol's own state is unknown; the file hash matches and `symbolHashes` has no entry
  for `"{path}#{symbol}"` → `unresolvable` (`symbol_missing`); the symbol hash differs → `stale`
  (`symbol_changed`); it matches → `fresh`.
- A `commit` anchor: equal to `headCommit` → `fresh`; equal to `baseCommit` but not `headCommit` →
  `possibly_stale` (`commit_mismatch`); otherwise → `stale` (`commit_mismatch`).
- A `test` anchor: without a known latest result code → `unresolvable` (`index_unavailable`).
  The resolver does not run tests.
- A `session` anchor → `fresh`.
- An item with no anchors → `fresh` with reason `no_anchors`.
- The worst state across all anchors wins: `stale` beats `possibly_stale` beats `unresolvable` beats
  `fresh` for the *downgrade* direction — a single stale anchor makes the item stale, and any
  non-fresh anchor makes the item non-fresh.
- The result carries only ids, machine reason codes, the check time, and the observed commit. It
  never carries file contents, excerpts, or symbols beyond the anchor's own symbol name.
- `resolveMany` returns one result per item, in the input order.
- The resolver never mutates shared canonical state: it has no write path at all.

**TDD steps:**

- [ ] **Step 1: Write the failing freshness tests in `packages/memory-core/test/freshness.test.ts`**

```ts
test("an item with no anchors is fresh");
test("a matching file anchor is fresh");
test("a changed file hash is stale");
test("a deleted file is unresolvable");
test("a changed symbol hash is stale");
test("a missing symbol is unresolvable");
test("a changed file makes a symbol anchor possibly stale");
test("a matching commit anchor is fresh");
test("a commit behind head is possibly stale");
test("a commit that is neither head nor base is stale");
test("a test anchor without a known result is unresolvable");
test("a session anchor is fresh");
test("a changed path without a comparable hash is possibly stale");
test("the worst anchor state decides the item state");
test("a result carries no source contents");
test("resolveMany returns one result per item in order");
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `node --test packages/memory-core/test/freshness.test.ts`
Expected: FAIL — `../src/freshness.ts` does not exist.

- [ ] **Step 3: Implement `packages/memory-core/src/freshness.ts`**

Use a fixed `now` provider defaulting to `() => new Date().toISOString()`. Rank the states with
`fresh` < `unresolvable` < `possibly_stale` < `stale` for the downgrade direction and take the
maximum.

- [ ] **Step 4: Run the test**

Run: `node --test packages/memory-core/test/freshness.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify formatting and lint**

Run: `pnpm exec biome check --formatter-enabled=false packages/memory-core && pnpm exec biome format packages/memory-core`
Expected: no diagnostics.

---

### Task 4: Agent-start memory prompt package

**Files:**
- Create: `packages/context-core/src/memory-context.ts`
- Create: `packages/context-core/src/session-start.ts`
- Create: `packages/context-core/src/context-preview.ts`
- Create: `packages/context-core/src/manifest.ts`
- Create: `packages/context-core/test/memory-context.test.ts`
- Create: `packages/context-core/test/session-start.test.ts`

**Interfaces:**
- Consumes: from `@codehaven/contracts` — `MemoryItem`, `MemoryScope`, `MemoryKind`,
  `MemoryStatus`, `MemoryActorRef`, `MemoryManifestEntry`, `ExcludedContextEntry`, `ContextManifest`,
  `IndexHit`, `MemoryAnchorKind`, `MemorySourceKind`, `WorkspaceId`, `SessionId`, `LaneId`. From
  `@codehaven/memory-core` — `FreshnessResult`, `FreshnessState`, `MemoryPolicy`.
- Produces (from `@codehaven/context-core`):

```ts
// src/memory-context.ts
export const MEMORY_PROMPT_VERSION = "memory-operating-v1";
export const MEMORY_PROMPT_MAX_ITEMS = 50;
export const MEMORY_PROMPT_MAX_BYTES = 32_000;
export type MemoryContextPolicy = {
  includeUserPrivate?: boolean;
  includeAgentPrivate?: boolean;
  includeSessionShared?: boolean;
  maxItems?: number;
  maxBytes?: number;
  scopePolicy?: MemoryPolicy;
};
export type RecoveryInstruction = { label: string; instruction: string };
export type MemoryContextOptions = {
  actor: MemoryActorRef;
  workspaceId: WorkspaceId;
  sessionId: SessionId;
  laneId: LaneId;
  userPrompt: string;
  sessionGoal?: string;
  planSummary?: string;
  recoveryInstructions?: readonly RecoveryInstruction[];
  memoryPolicy: MemoryContextPolicy;
  memoryItems: readonly MemoryItem[];
  freshness: readonly FreshnessResult[];
  localIndexHits: readonly IndexHit[];
};
export type RankedMemoryEntry = { item: MemoryItem; score: number; reason: string };
export const rankMemory = (
  items: readonly MemoryItem[],
  options: { freshness: readonly FreshnessResult[]; userPrompt: string },
): readonly RankedMemoryEntry[];
export const selectMemoryForContext = (
  options: MemoryContextOptions,
): { included: readonly RankedMemoryEntry[]; excluded: readonly ExcludedContextEntry[] };
export const renderMemoryPrompt = (input: {
  instructions: readonly RankedMemoryEntry[];
  manifest: readonly MemoryManifestEntry[];
  sessionGoal?: string;
  planSummary?: string;
  recoveryInstructions?: readonly RecoveryInstruction[];
}): string;

// src/manifest.ts
export const buildMemoryManifest = (entries: readonly RankedMemoryEntry[]): readonly MemoryManifestEntry[];
export const buildContextManifest = (options: {
  localIndexHits: readonly IndexHit[];
  memoryIdsByPath: ReadonlyMap<string, readonly string[]>;
}): ContextManifest;

// src/context-preview.ts
export type ContextPreviewEntry = {
  memoryId: string;
  scope: MemoryScope;
  kind: MemoryKind;
  status: MemoryStatus;
  confidence: number;
  statement: string;
  reason: string;
  anchors: readonly { kind: MemoryAnchorKind; path?: string; symbol?: string; contentHash?: string }[];
  sourceKind: MemorySourceKind;
  approxBytes: number;
  removed: boolean;
};
export type ContextPreview = {
  promptVersion: string;
  entries: readonly ContextPreviewEntry[];
  excluded: readonly ExcludedContextEntry[];
  approxBytes: number;
};
export const buildContextPreview = (
  options: MemoryContextOptions,
): ContextPreview;
export const applyPreviewRemovals = (
  preview: ContextPreview,
  removedMemoryIds: readonly string[],
): ContextPreview;

// src/session-start.ts
export type AgentStartMemoryPackage = {
  promptVersion: typeof MEMORY_PROMPT_VERSION;
  renderedInstructions: string;
  approvedMemory: readonly MemoryManifestEntry[];
  contextManifest: ContextManifest;
  promptHash: string;
  excluded: readonly ExcludedContextEntry[];
};
export const buildAgentStartMemoryPackage = (
  options: MemoryContextOptions & { removedMemoryIds?: readonly string[] },
): AgentStartMemoryPackage;
```

**Required behavior:**

- The rendered prompt contains exactly these section headings, in this order:
  `CODEHAVEN MEMORY OPERATING INSTRUCTIONS`, `MEMORY SCOPE AND AUTHORITY`,
  `APPROVED MEMORY MANIFEST`, `CURRENT SESSION AND RECOVERY CONTEXT`,
  `MEMORY PROPOSAL FORMAT`, `PRIVACY AND NON-DISCLOSURE RULES`.
- The `CODEHAVEN MEMORY OPERATING INSTRUCTIONS` section states, in substance: memory is evidence and
  coordination context rather than unquestionable authority; only approved and non-stale memory is
  used by default; file, symbol, and commit anchors are verified against the current checkout before
  being relied on; a conflict with current evidence is reported and proposed as superseding or
  competing memory rather than erased or silently rewritten; a bounded proposal may be made for a
  durable decision, constraint, lesson, handoff, or preference and never for routine activity;
  credentials, tokens, environment values, private transcript text, raw shell output, and
  unapproved source contents never appear in a proposal; a proposal is not shared truth until an
  authorized human or workspace policy approves it; the memory ids and anchors relied on are cited
  at the end of the work.
- The `MEMORY SCOPE AND AUTHORITY` section names the five scopes and states that the agent may
  propose but may not approve, reject, confirm staleness, supersede, or archive shared memory.
- The `APPROVED MEMORY MANIFEST` section lists each included memory as
  `- {memoryId} [{scope}/{kind}] {statement} (anchors: {anchor summary}; confidence: {value})`.
  The anchor summary lists the anchor kind and path or symbol only — never file contents.
- The `CURRENT SESSION AND RECOVERY CONTEXT` section carries the session goal, the plan summary,
  and the recovery instructions, each bounded to 1000 characters, and never a private transcript.
- The `MEMORY PROPOSAL FORMAT` section documents the fallback envelope
  `<codehaven-memory-proposal version="1">` with the fields `scope`, `kind`, `statement`, `claims`,
  `anchors`, `confidence`, `futureValue`.
- The `PRIVACY AND NON-DISCLOSURE RULES` section restates the non-disclosure rules and says that
  raw prompts, transcripts, shell output, credentials, and unapproved source never travel into
  memory.
- `rankMemory` orders entries deterministically: scope rank (`workspace_shared` 0, `session_shared`
  1, `user_private` 2, `agent_private` 3, `portable_user` 4), then kind rank (`constraint` 0,
  `decision` 1, `fact` 2, `handoff` 3, `lesson` 4, `preference` 5, `episode` 6), then the number of
  anchors the item shares with the user prompt's words (descending), then confidence (descending),
  then `createdAt` (descending), then `memoryId` (ascending). Equal inputs always produce the same
  order.
- `selectMemoryForContext` includes an item only when all of these hold: its status is `"approved"`
  or `"refreshed"`; its freshness state is `"fresh"`; the scope is eligible for this actor —
  `MemoryContextPolicy.scopePolicy` (defaulting to `createDefaultMemoryPolicy()`) must allow the
  read, and the `includeUserPrivate` / `includeAgentPrivate` / `includeSessionShared` flags must not
  switch the scope off; and it has no rejected statement. It excludes an item with reason `"not_approved"`, `"stale"`,
  `"scope_denied"`, `"rejected"`, `"archived"`, or `"superseded"` respectively. The result is capped
  at `maxItems` (default `MEMORY_PROMPT_MAX_ITEMS`) and `maxBytes` (default
  `MEMORY_PROMPT_MAX_BYTES`); entries that do not fit are excluded with reason `"over_budget"`,
  lowest-ranked first.
- `buildMemoryManifest` turns ranked entries into `MemoryManifestEntry` values: the memory id,
  scope, kind, status, confidence, the bounded statement, the reason it was included
  (`"approved_shared_memory"` / `"approved_private_memory"` / `"approved_session_memory"`), the
  source kind of its first source reference, its anchors, and the approximate byte size of the
  statement plus anchors.
- `buildContextManifest` builds the contracts `ContextManifest` from the local index hits: one entry
  per hit with its path, start and end line, content hash, category `"index_hit"`, reason
  `"local_index_hit"`, and the memory ids anchored at that path; `approxBytes` is the sum of the
  hit excerpt lengths.
- `buildContextPreview` returns one preview entry per included memory with its scope, kind, status,
  confidence, statement, reason, anchors, source kind, approximate bytes, and `removed: false`, plus
  the excluded entries.
- `applyPreviewRemovals` marks the listed memory ids `removed: true` and returns a new preview.
  Removing an entry never changes another entry.
- `buildAgentStartMemoryPackage` composes the selection, the manifest, the preview (with the
  removals applied), and the rendered prompt. It returns `promptHash`, the SHA-256 hex digest of the
  rendered instructions, computed locally. The prompt text is never written to a log by this
  package. `promptVersion` is `MEMORY_PROMPT_VERSION`.
- The package never throws for an empty memory set: it still renders the six sections.

**TDD steps:**

- [ ] **Step 1: Write the failing context tests in `packages/context-core/test/memory-context.test.ts`**

```ts
test("an empty memory set still yields the six prompt sections");
test("the prompt names its version and the required behavioral rules");
test("the prompt does not instruct the agent to treat memory as authority");
test("the prompt forbids credentials, transcripts, and shell output in proposals");
test("approved fresh memory is included with a manifest id and reason");
test("proposed memory is excluded with reason not_approved");
test("rejected memory is excluded with reason rejected");
test("archived memory is excluded with reason archived");
test("superseded memory is excluded with reason superseded");
test("stale memory is excluded with reason stale");
test("memory outside the actor scope is excluded with reason scope_denied");
test("user private memory is excluded when the policy disallows it");
test("ranking is deterministic for equal inputs");
test("the item cap excludes the lowest ranked entry with reason over_budget");
test("the byte cap excludes the lowest ranked entry with reason over_budget");
test("a manifest entry carries no source contents beyond the statement");
test("the rendered prompt lists anchors without file contents");
```

- [ ] **Step 2: Write the failing session-start tests in `packages/context-core/test/session-start.test.ts`**

```ts
test("the session start package renders a prompt and a hash");
test("the prompt hash changes when the approved memory changes");
test("the prompt hash is stable for the same input");
test("the package reports the excluded entries with reasons");
test("removing a preview entry removes it from the final package");
test("removing a preview entry does not change the other entries");
test("the context manifest lists the local index hits");
test("the session goal and recovery instructions reach the prompt");
test("the prompt never contains a private transcript");
```

- [ ] **Step 3: Run the tests and verify they fail**

Run: `node --test packages/context-core/test/*.test.ts`
Expected: FAIL — the modules do not exist.

- [ ] **Step 4: Implement `packages/context-core/src/memory-context.ts`**

Implement the ranking comparator chain, the selection with its exclusions, and the six-section
renderer. Keep the section prose in one exported constant so the wording is testable as a contract.

- [ ] **Step 5: Implement `packages/context-core/src/manifest.ts`**

Build the memory manifest entries and the contracts `ContextManifest` from the index hits.

- [ ] **Step 6: Implement `packages/context-core/src/context-preview.ts`**

Build the preview entries from the selection and apply the removals by copying the entry list.

- [ ] **Step 7: Implement `packages/context-core/src/session-start.ts`**

Compose the package, hash the rendered instructions with `node:crypto` `createHash("sha256")`, and
return the excluded entries.

- [ ] **Step 8: Run the tests**

Run: `node --test packages/context-core/test/*.test.ts`
Expected: PASS.

- [ ] **Step 9: Verify formatting and lint**

Run: `pnpm exec biome check --formatter-enabled=false packages/context-core && pnpm exec biome format packages/context-core`
Expected: no diagnostics.

---

### Task 5: MemPalace import and export

**Files:**
- Create: `packages/memory-core/src/import-mempalace.ts`
- Create: `packages/memory-core/src/export.ts`
- Create: `packages/memory-core/test/import-mempalace.test.ts`
- Create: `packages/memory-core/test/export.test.ts`

**Interfaces:**
- Consumes: from `@codehaven/contracts` — `MemoryProposal`, `MemoryScope`, `MemoryItem`,
  `MemoryClaim`, `MemoryId`. From `@codehaven/memory-core` — `MemorySnapshot`, `MemoryEntity`.
- Produces (from `@codehaven/memory-core`):

```ts
// src/import-mempalace.ts
export interface MemPalaceEntity { id: string; name: string; type?: string }
export interface MemPalaceTriple {
  subject: string;
  predicate: string;
  object: string;
  confidence?: number;
  validFrom?: string;
  validTo?: string;
  source?: string;
}
export interface MemPalaceDrawer { id: string; triples: readonly MemPalaceTriple[] }
export interface MemPalaceImportExclusion { refId: string; reason: string }
export interface MemPalaceImportResult {
  proposals: readonly MemoryProposal[];
  excluded: readonly MemPalaceImportExclusion[];
}
export const importMemPalace = (
  input: { entities?: readonly MemPalaceEntity[]; triples: readonly MemPalaceTriple[]; drawers?: readonly MemPalaceDrawer[] },
  options?: { scope?: MemoryScope; now?: () => string },
): MemPalaceImportResult;

// src/export.ts
export interface MemoryExport {
  schemaVersion: 1;
  exportedAt: string;
  workspaceId?: string;
  items: readonly MemoryItem[];
  claims: readonly MemoryClaim[];
  entities: readonly MemoryEntity[];
  excluded: readonly { memoryId: string; reason: string }[];
}
export const exportApprovedMemory = (
  snapshot: MemorySnapshot,
  options?: { now?: () => string; workspaceId?: string },
): MemoryExport;
```

**Required behavior:**

- `importMemPalace` accepts entities, triples, and drawers. Drawer triples are read first, then the
  top-level triples.
- Every imported triple becomes one `MemoryProposal` with `scope` defaulting to `"agent_private"`
  (override with `options.scope`), `kind` `"fact"`, a statement of the form
  `{subject} {predicate} {object}` bounded to 2000 characters, one claim whose subject is an entity
  reference of the subject's kind and whose predicate and object come from the triple, a
  `confidence` defaulting to 0.5, and one source reference of kind `"mempalace_import"` whose
  `refId` is the original drawer or entity id and whose `capturedAt` is the import time.
- The original source id, the confidence, and the temporal window are preserved: a triple with
  `validFrom` / `validTo` produces a proposal whose `validFrom` / `validTo` match, and a triple
  whose `validTo` is not after its `validFrom` is excluded with reason `"invalid_temporal_range"`.
- A triple whose predicate is outside the relation vocabulary is excluded with reason
  `"unsupported_predicate"`.
- A triple whose subject or object is not a bounded lowercase code is excluded with reason
  `"non_code_entity"`.
- A triple whose confidence is outside 0–1 is excluded with reason `"invalid_confidence"`.
- The import never produces a workspace-shared proposal unless the caller explicitly asks for that
  scope, and it never marks anything approved.
- `exportApprovedMemory` exports only items whose status is `"approved"` or `"refreshed"`, the
  claims belonging to those items, and the entities those claims mention. Items that are proposed,
  rejected, archived, superseded, stale, or possibly stale are listed in `excluded` with their
  status as the reason. The export carries no private transcript, credential, environment value, or
  unapproved source: it contains only the typed memory records.
- The export is deterministic: the same snapshot always yields the same JSON, with the items, claims,
  and entities sorted by id.

**TDD steps:**

- [ ] **Step 1: Write the failing import tests in `packages/memory-core/test/import-mempalace.test.ts`**

```ts
test("a triple becomes a private proposal with preserved provenance");
test("drawer triples are imported before top-level triples");
test("the default import scope is agent private");
test("an unsupported predicate is excluded");
test("a non-code entity is excluded");
test("an invalid temporal range is excluded");
test("an invalid confidence is excluded");
test("the import never approves anything");
test("the import never produces a workspace scope by default");
```

- [ ] **Step 2: Write the failing export tests in `packages/memory-core/test/export.test.ts`**

```ts
test("only approved and refreshed items are exported");
test("a proposed item is exported as excluded with its status");
test("the export carries the claims of the exported items");
test("the export lists the entities the exported claims mention");
test("the export is deterministic for the same snapshot");
test("the export carries no private transcript or credential");
```

- [ ] **Step 3: Run the tests and verify they fail**

Run: `node --test packages/memory-core/test/import-mempalace.test.ts packages/memory-core/test/export.test.ts`
Expected: FAIL — the modules do not exist.

- [ ] **Step 4: Implement `packages/memory-core/src/import-mempalace.ts`**

Map each triple onto a proposal. The entity kind is taken from the matching `MemPalaceEntity.type`
when present, otherwise `"memory"`. The entity name must match
`/^[a-z0-9][a-z0-9._:-]*$/` and be at most 256 characters.

- [ ] **Step 5: Implement `packages/memory-core/src/export.ts`**

Filter the snapshot, sort by id, and build the exclusion list from the status of every item that did
not make the export.

- [ ] **Step 6: Run the tests**

Run: `node --test packages/memory-core/test/import-mempalace.test.ts packages/memory-core/test/export.test.ts`
Expected: PASS.

- [ ] **Step 7: Verify formatting and lint**

Run: `pnpm exec biome check --formatter-enabled=false packages/memory-core && pnpm exec biome format packages/memory-core`
Expected: no diagnostics.

---

### Task 6: Integration, documentation, and full verification

**Files:**
- Create: `packages/memory-core/src/index.ts`
- Create: `packages/context-core/src/index.ts`
- Create: `docs/architecture/shared-memory-fabric.md`
- Create: `docs/architecture/agent-memory-prompt.md`
- Create: `docs/architecture/memory-threat-model.md`

**Interfaces:**
- Consumes: every module from Tasks 1–5.
- Produces: the two package barrels and the three architecture documents.

**Required behavior:**

- `packages/memory-core/src/index.ts` re-exports the types and values of `ids.ts`, `policy.ts`,
  `claims.ts`, `conflicts.ts`, `replay.ts`, `graph-projector.ts`, `freshness.ts`,
  `import-mempalace.ts`, and `export.ts`, using the export style of
  `packages/collaboration-domain/src/index.ts` (a named `export { ... }` block per module).
- `packages/context-core/src/index.ts` re-exports the types and values of `memory-context.ts`,
  `manifest.ts`, `context-preview.ts`, and `session-start.ts`.
- `docs/architecture/shared-memory-fabric.md` describes the implemented contracts, the projection
  model, the freshness rules, the conflict model, and the deferred tasks with their blocking
  checkpoints. It describes what the code does, not what the code was planned to do.
- `docs/architecture/agent-memory-prompt.md` carries the rendered prompt template verbatim, its
  version, the six sections, and the capability rules for `memoryContext` and
  `structuredMemoryProposals`.
- `docs/architecture/memory-threat-model.md` covers the threats the fabric design lists, each with
  the control that implements it in this wave and the test that proves the control.

**TDD steps:**

- [ ] **Step 1: Write the two barrels**

Export every public type and value from the nine memory-core modules and the four context-core
modules.

- [ ] **Step 2: Verify the barrels resolve**

Run: `node --test packages/memory-core/test/*.test.ts packages/context-core/test/*.test.ts`
Expected: PASS.

- [ ] **Step 3: Write the three architecture documents**

Keep each document under 200 lines. Each names the file and test that implements each claim.

- [ ] **Step 4: Run the full repository check set**

Run:

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
```

Expected: every command exits 0. `pnpm typecheck` compiles the two new project references and the
test program; `pnpm test` picks up the new package test files through its
`packages/*/test/**/*.test.ts` glob.

- [ ] **Step 5: Confirm the working tree holds the change and nothing was committed**

Run: `git status --short`
Expected: the new and modified files are listed as untracked or modified, and `git log --oneline -1`
still shows the pre-existing HEAD commit. Nothing is staged and nothing is committed.

---

## Self-review

**Spec coverage.** Fabric §4–§5 (scopes, lifecycle, kinds, actors, item, claim, entities,
relations, sources, anchors) → Task 1. Fabric §5.4 relation vocabulary → Task 1 and Task 2. Fabric
§6.1–§6.2 (event types, envelope, sequencing) → Task 1. Fabric §6.4 (conflict sets) → Task 2. Fabric
§6.5 (idempotency, replay, gaps, rollback) → Task 2. Fabric §7.1–§7.3 (session-start sequence,
canonical sections, prompt template) → Task 4. Fabric §7.4 (capability fields) → Task 1. Fabric
§8.1 (freshness resolver) → Task 3. Fabric §9.1–§9.2 (projection tables and rules) → Task 2
(in-memory form; the SQLite tables land with the CP4 vault). Fabric §10 (MemPalace import/export) →
Task 5. Fabric §11 Tasks 5–9 and §13's API/database and synchronization rows → deferred, listed in
the scope table with their blocking checkpoints. Fabric §14 AC-003 and AC-007 → Task 2 (projection
and replay are what make them pass once Task 7 exists). AC-001 → Task 4 (the package and the
capability fields). AC-002 → Task 4. AC-004 → Task 1 (agent actors cannot approve) and Task 2.
AC-005 → Task 2. AC-006 → Task 3 and Task 4. AC-008 → Task 1 (secret pattern, strict objects).
AC-009 → Task 2. AC-010 → Task 5.

**Step scan.** Every step names one action with a checkable result. Test steps give the test name
and the assertion. Code steps give the exact signature, file, and pinned values; bodies appear only
for the algorithms the signature and tests do not determine (the deterministic id formatting, the
ranking comparator chain, and the prompt prose, which is pinned by the required rules list).

**Type consistency.** `MemoryActorRef`, `MemoryItem`, `MemoryClaim`, `MemoryScope`, `MemoryKind`,
`MemoryStatus`, `MemoryEntityKind`, `MemoryRelation`, `MemoryId`, `MemoryClaimId`,
`MemoryEntityId`, `ConflictSetId` are all produced by Task 1 and consumed unchanged by Tasks 2–5.
`FreshnessResult` is produced by Task 3 and consumed by Task 4. `MemorySnapshot` is produced by Task
2 and consumed by Task 5. `MemoryManifestEntry` and `ExcludedContextEntry` are produced by Task 1
and consumed by Task 4. `RankedMemoryEntry` is produced by `memory-context.ts` and consumed by
`manifest.ts` and `context-preview.ts` in the same package.

**Review Focus.** Each of the five lines is pinned to a test in the task that owns the code:
credential in a statement → Task 1 (`an item rejects a statement carrying a credential`); escaping
anchor path → Task 1 (`an item rejects a traversing anchor path`); two agents approving at once →
Task 2 (`competing active claims produce one conflict set`) and Task 1 (`an approved memory event
rejects an agent actor`); an anchored file the user edited → Task 3 (`a changed file hash is stale`)
and Task 4 (`stale memory is excluded with reason stale`); an oversized prompt → Task 4 (`the byte
cap excludes the lowest ranked entry with reason over_budget`).

**Proportion.** The plan is roughly a third the length of the design document it implements, and it
adds no code beyond the interfaces, the required rules, and the pinned test names.
