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

