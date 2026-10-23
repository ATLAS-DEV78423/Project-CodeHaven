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
  `status`, `confidence`, `statement` (1–2000), `reason` (1–200 chars), `sourceKind`
  (`memorySourceKindSchema`), `anchors` (array of `{ kind, path?, symbol?, contentHash? }`, max 32),
  `approxBytes` (non-negative integer). It carries no source text beyond the statement.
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
test("an item rejects more than the maximum number of claims");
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

