# CP4 Preview — Execution Plan (P3/P4, checkpoint-based)

> **For agentic workers:** REQUIRED SUB-SKILL: `subagent-driven-development` or `executing-plans`.
> Steps use checkbox (`- [ ]`) syntax. Tasks 1 and 2 are **disjoint and parallelizable**; Task 3 needs
> both; Task 4 needs 3; Task 5 closes the gate.

**Goal:** Fill the context preview with real data — the agent-start package merged with this machine's
index hits — and let a person take an item out before offering it.

**Architecture:** The backend owns memory (projection, policy, approved items) and has no checkout; the
client has a checkout and none of the memory. The flow is therefore a **merge**: read the memory list,
resolve freshness against the local checkout, ask the server for the agent-start package, search the
local index with the person's prompt, and attach the hits to the manifest — never into the prompt
(ADR-0006). The preview model (P1) and screen (P2) already exist; this plan fills them.

**Tech Stack:** TypeScript 6 / ESM (`nodenext`, `.ts` extensions), `node --test`, `node:sqlite` via
`@codehaven/index-core`, Biome, VS Code extension host behind the `ShellHost` seam.

**Spec:** `docs/superpowers/plans/2026-10-25-cp4-context-preview.md` (decisions 1–5) and ADR-0006.

## Global Constraints

- Dependencies pinned exactly; a workspace dependency is added to `package.json`, then
  `pnpm install --lockfile-only`, then a junction from PowerShell (`New-Item -ItemType Junction`).
  pnpm's shim is broken here — invoke `node "<pnpm store>/…/node_modules/pnpm/bin/pnpm.mjs" install`.
- `node --test` is the only runner; Biome is the only linter/formatter; no ESLint/Prettier.
- Relative imports carry `.ts`. Every wire body is parsed **strictly**; nothing is spread.
- **The excerpt never enters `renderedInstructions` or the manifest** — it reaches the preview only.
- The credential travels in the `Authorization` header only; a failure is a `kind` + a fixed sentence.
- Windows: 37 bridge/`psql` failures and 11 extension `EACCES` failures are expected; never weaken them.
- Verify with `node node_modules/typescript/bin/tsc --build` and
  `node node_modules/typescript/bin/tsc -p tsconfig.test.json` (both), plus
  `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .`.

## File Structure

| File | Responsibility |
|---|---|
| `apps/desktop-extension/src/session/api-client.ts` *(modify)* | + `agentStart` — one POST, strictly parsed into the package |
| `apps/desktop-extension/test/api-client.test.ts` *(modify)* | the new method against the recording server |
| `apps/desktop-extension/src/session/local-index.ts` *(create)* | open → reindex → `hitsFor(prompt)`; the cache, never a store |
| `apps/desktop-extension/test/local-index.test.ts` *(create)* | a real temp checkout, a real SQLite index |
| `apps/desktop-extension/src/session/agent-start.ts` *(create)* | the flow: memory list → freshness → agentStart → index → merge → preview |
| `apps/desktop-extension/test/agent-start.test.ts` *(create)* | the flow with injected client/index/resolver |
| `apps/desktop-extension/src/shell/activate.ts` *(modify)* | the prompt, the flow call, the paint, the failure states |
| `apps/desktop-extension/src/shell/host.ts` *(modify)* | + `storagePath` (index file, exclusion state) |
| `apps/desktop-extension/src/shell/vscode-host.ts` *(modify)* | `storagePath` from `context.globalStorageUri` |
| `apps/desktop-extension/test/activate.test.ts` *(modify)* | the flow's paint and its three failures |
| `docs/evidence/2026-10-25-cp4-preview.md` *(create)* | the gate: commands, results, what it does not prove |

---

### Task 1: `ApiClient.agentStart` (independent — parallel with Task 2) — **DONE 2026-10-25**

**Files:**
- Modify: `apps/desktop-extension/src/session/api-client.ts`
- Test: `apps/desktop-extension/test/api-client.test.ts`

**Interfaces:**
- Consumes: the client's private `request`/`requestParsed`; `memoryManifestEntrySchema`,
  `contextManifestSchema`, `excludedContextEntrySchema` from `@codehaven/contracts`;
  `AgentStartMemoryPackage` from `@codehaven/context-core`.
- Produces: `ApiClient["agentStart"]: (accessToken: string, workspaceId: string, body: AgentStartRequest) => Promise<ApiResult<AgentStartMemoryPackage>>`
  where `AgentStartRequest = { sessionId: string; laneId: string; userPrompt: string; sessionGoal?: string; freshness: readonly unknown[] }`.

- [ ] **Step 1: Write the failing test** — a body that echoes back and a body that is refused:

```ts
test("agent-start posts the prompt and the freshness, and parses the package", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 200,
    body: {
      promptVersion: "memory-v1",
      renderedInstructions: "…memory only…",
      approvedMemory: [],
      contextManifest: { entries: [], approxBytes: 0 },
      promptHash: "a".repeat(64),
      excluded: [],
    },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.agentStart(SESSION.accessToken, WORKSPACE, {
    sessionId: SESSION_ID,
    laneId: LANE_ID,
    userPrompt: "where is the reindex loop",
    freshness: [],
  });

  assert.equal(result.ok, true);
  assert.equal(requests[0]?.url, `/v1/workspaces/${WORKSPACE}/memory/agent-start`);
  assert.equal(requests[0]?.method, "POST");
  assert.equal(requests[0]?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  assert.equal(requests[0]?.url.includes(SESSION.accessToken), false);
});

test("a package this build cannot read is malformed, not a half-filled one", async (t) => {
  const { baseUrl } = await serve(t, () => ({
    status: 200,
    body: { promptVersion: "memory-v1", renderedInstructions: "x", approvedMemory: [{ memoryId: 1 }], contextManifest: { entries: [] }, promptHash: "h", excluded: [] },
  }));
  const client = createApiClient({ baseUrl });
  const result = await client.agentStart(SESSION.accessToken, WORKSPACE, { sessionId: SESSION_ID, laneId: LANE_ID, userPrompt: "q", freshness: [] });
  assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
});
```

- [ ] **Step 2: Run it and watch it fail** — `cd apps/desktop-extension && node --test test/api-client.test.ts`
  → `client.agentStart is not a function`.
- [ ] **Step 3: Implement** — add to `ApiClient`:

```ts
readonly agentStart: (
  accessToken: string,
  workspaceId: string,
  body: AgentStartRequest,
) => Promise<ApiResult<AgentStartMemoryPackage>>;
```

and the parse (strict, schema-driven, nothing spread):

```ts
const parseAgentStart = (value: unknown): AgentStartMemoryPackage | undefined => {
  if (!isObject(value)) return undefined;
  const promptVersion = asString(value.promptVersion);
  const promptHash = asString(value.promptHash);
  const renderedInstructions =
    typeof value.renderedInstructions === "string" ? value.renderedInstructions : undefined;
  const approved = memoryManifestEntrySchema.array().safeParse(value.approvedMemory);
  const manifest = contextManifestSchema.safeParse(value.contextManifest);
  const excluded = excludedContextEntrySchema.array().safeParse(value.excluded);
  if (promptVersion === undefined || promptHash === undefined || renderedInstructions === undefined) return undefined;
  if (!approved.success || !manifest.success || !excluded.success) return undefined;
  return { promptVersion, renderedInstructions, approvedMemory: approved.data, contextManifest: manifest.data, promptHash, excluded: excluded.data };
};
```

- [ ] **Step 4: Run it and watch it pass.**
- [ ] **Step 5: Commit** — `feat(extension): read the agent-start package over the real route`.

---

### Task 2: `session/local-index.ts` (independent — parallel with Task 1) — **DONE 2026-10-25**

**Files:**
- Create: `apps/desktop-extension/src/session/local-index.ts`
- Create: `apps/desktop-extension/test/local-index.test.ts`
- Modify: `apps/desktop-extension/package.json` (+ `"@codehaven/index-core": "workspace:*"`)
- Modify: `pnpm-lock.yaml` (lockfile-only install)

**Interfaces:**
- Consumes: `openIndexStore({path})`, `reindex({root, store, git, force?})`, `createGitPort()`,
  `localContextHits({store, userPrompt, limit?, maxBytes?})`, `IndexStore`, `ReindexResult`,
  `LocalContextResult` from `@codehaven/index-core`.
- Produces: `openLocalIndex(options: { root: string; indexPath: string; force?: boolean }) => Promise<{ index: LocalIndex; result: ReindexResult }>`
  with `LocalIndex = { hitsFor(prompt: string): LocalContextResult; close(): void }`.

- [ ] **Step 1: Write the failing test** — a temp checkout with two files, no git (head is `undefined`,
  so the scan runs), then a search:

```ts
test("the index finds a chunk by its text, and reports where it is", async (t) => {
  const root = await makeTempTree(t, { "src/reindex.ts": "export const reindexLoop = () => 1;\n" });
  const indexPath = path.join(root, ".codehaven", "index.sqlite");
  const { index } = await openLocalIndex({ root, indexPath });

  const { hits, dropped } = index.hitsFor("reindex loop");

  assert.equal(hits[0]?.path, "src/reindex.ts");
  assert.deepEqual([hits[0]?.startLine, hits[0]?.endLine], [1, 1]);
  assert.equal(dropped, 0);
  index.close();
});

test("a chunk that looks like a credential is withheld, not redacted", async (t) => {
  const root = await makeTempTree(t, { "src/secret.ts": 'const KEY = "sk-live-abcdef0123456789abcdef0123456789";\n' });
  const { index, result } = await openLocalIndex({ root, indexPath: path.join(root, "i.sqlite") });
  assert.equal(result.status, "scanned");
  assert.equal(result.status === "scanned" ? result.searchable.withheldChunks : 0, 1);
  assert.deepEqual(index.hitsFor("sk-live").hits, []);
  index.close();
});
```

- [ ] **Step 2: Run it and watch it fail** — module not found.
- [ ] **Step 3: Implement** — the adapter is deliberately thin; the pipeline is `index-core`'s:

```ts
export const openLocalIndex = async (options: LocalIndexOptions): Promise<OpenLocalIndex> => {
  const store = openIndexStore({ path: options.indexPath });
  const result = await reindex({
    root: options.root,
    store,
    git: createGitPort(),
    ...(options.force === undefined ? {} : { force: options.force }),
  });
  return {
    result,
    index: {
      hitsFor: (prompt) => localContextHits({ store, userPrompt: prompt }),
      close: () => store.close(),
    },
  };
};
```

- [ ] **Step 4: Link the dependency** — `package.json`, lockfile-only install through the store's
  `pnpm.mjs`, then `New-Item -ItemType Junction` into `apps/desktop-extension/node_modules/@codehaven/index-core`.
- [ ] **Step 5: Run it and watch it pass**, then `tsc --build` to prove the package resolves.
- [ ] **Step 6: Commit** — `feat(extension): open the local index for the preview`.

---

### Task 3: `session/agent-start.ts` — the flow (needs 1 and 2) — **DONE 2026-10-25**

**Files:**
- Create: `apps/desktop-extension/src/session/agent-start.ts`
- Create: `apps/desktop-extension/test/agent-start.test.ts`

**Interfaces:**
- Consumes: `ApiClient.agentStart`, `ApiClient.get` (memory list), `LocalIndex.hitsFor`,
  `attachLocalContext`, `buildContextPreview`, `ContextPreview`, `createAnchorResolver`,
  `LocalWorkspaceState`, `MemoryItem`, `FreshnessResult`.
- Produces:

```ts
export type AgentStartFlowOptions = {
  readonly client: ApiClient;
  readonly accessToken: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly laneId: string;
  readonly userPrompt: string;
  readonly sessionGoal?: string;
  readonly workspace: LocalWorkspaceState;
  readonly index: { readonly hitsFor: (prompt: string) => { readonly hits: readonly IndexHit[] } };
  readonly removedHitIds?: readonly string[];
  readonly removedMemoryIds?: readonly string[];
};
export type AgentStartFlowResult =
  | { readonly ok: true; readonly preview: ContextPreview; readonly package: AgentStartMemoryPackage; readonly droppedHits: number }
  | { readonly ok: false; readonly kind: "no-memory" | "unavailable" | "refused" | "malformed"; readonly message: string };
export const runAgentStart = (options: AgentStartFlowOptions) => Promise<AgentStartFlowResult>;
```

- [ ] **Step 1: Write the failing test** — the merge keeps the excerpt out of the prompt and the
  manifest, and the preview carries it:

```ts
test("the hits reach the manifest as where, and the preview as what", async () => {
  const result = await runAgentStart(flowOptions({ index: fakeIndex([HIT]) }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.package.renderedInstructions.includes(HIT.excerpt), false);
  assert.deepEqual(
    result.package.contextManifest.entries.map((entry) => [entry.path, entry.startLine, entry.endLine]),
    [[HIT.path, HIT.startLine, HIT.endLine]],
  );
  assert.equal(result.preview.indexHits[0]?.excerpt, HIT.excerpt);
});

test("a refused credential is a kind, not a package", async () => {
  const result = await runAgentStart(flowOptions({ agentStart: { ok: false, failure: { kind: "unauthorized", message: "refused" } } }));
  assert.deepEqual(result.ok ? undefined : result.kind, "refused");
});
```

- [ ] **Step 2: Run it and watch it fail.**
- [ ] **Step 3: Implement** — read the memory list (`GET /v1/workspaces/:id/memory`), resolve freshness
  (`createAnchorResolver().resolveMany(items, options.workspace)`), call `agentStart`, `hitsFor`, then
  `attachLocalContext({ memoryPackage, localIndexHits, removedHitIds })` → `previewFromPackage(...)`.

  **Correction to this plan's first draft.** `buildContextPreview` re-runs *selection* from raw
  `memoryItems` with a `memoryPolicy` — and the client has no policy and must not invent one: the
  server already decided, and a client that re-selected could show a preview that disagrees with the
  package the agent is actually given. So the preview is derived from the **package**:
  `context-core` gains `previewFromPackage({ memoryPackage, localIndexHits, removedMemoryIds?, removedHitIds? })`
  — the package's `approvedMemory` (already `MemoryManifestEntry`, which carries scope/kind/status/
  confidence/statement/reason/sourceKind/anchors/approxBytes) becomes the memory entries, its
  `excluded` becomes the excluded section, the local hits become the index section, memory bytes are
  the byte length of `renderedInstructions`, and `applyPreviewRemovals` is applied last. It lives in
  `context-preview.ts` with a **type-only** import of `AgentStartMemoryPackage` (no runtime cycle:
  `session-start.ts` already imports `context-preview.ts`). Tests: the preview's memory section equals
  the package's approved memory, the server's exclusions are shown as the server's, and a removed hit
  is absent from the manifest after `attachLocalContext` but still marked in the preview.
- [ ] **Step 4: Run it and watch it pass.**
- [ ] **Step 5: Commit** — `feat(extension): the agent-start flow, merged locally`.

---

### Task 4: the shell wiring and the exclusions (needs 3) — **DONE 2026-10-25**

**Files:**
- Modify: `apps/desktop-extension/src/shell/host.ts` (+ `storagePath(name: string): string`, + `exclusions: ExclusionStore`, `registerCommand` handlers take one argument)
- Modify: `apps/desktop-extension/src/shell/vscode-host.ts` (`context.globalStorageUri`, `context.workspaceState`, row commands carry `arguments: [row.id]`)
- Modify: `apps/desktop-extension/src/shell/activate.ts` (prompt → flow → paint; three failure paints)
- Modify: `apps/desktop-extension/src/session/context-preview.ts` (rows gain `commandId` for `hit:` and
  `memory:` ids; a `removedIds` echo for the store)
- Modify: `apps/desktop-extension/test/activate.test.ts`, `test/context-preview.test.ts`
- Create: `apps/desktop-extension/src/shell/exclusions.ts` (workspace-state store behind the host seam)
- Create: `apps/desktop-extension/test/exclusions.test.ts`
- Create: `packages/memory-core/src/workspace-state.ts` (the canonical producer, moved from the
  bridge — **ADR-0007**, the architectural call this task forced)
- Modify: `apps/desktop-extension/src/shell/account.ts` (+ `currentSession`, so the flow's token goes
  through the account's refresh discipline)
- Modify: `apps/desktop-extension/package.json` (+ the contributed toggle command)

**Interfaces:**
- Produces: `Exclusions = { read(): readonly string[]; toggle(id: string): readonly string[] }` persisted
  in **workspace state** (decision: exclusions belong to the checkout, not to the machine).
- The command `codehaven.openContextPreview` becomes: prompt → `runAgentStart` → paint; failures paint
  `no-memory` / `unavailable` / `refused` as their own notices.

- [x] **Step 1: failing tests** — a prompt is asked; a hit row carries a toggle command; a removed hit
  disappears from the manifest and stays in the preview marked; two workspaces do not share exclusions.
- [x] **Step 2: run, fail.**
- [x] **Step 3: implement.**
- [x] **Step 4: run, pass.**
- [x] **Step 5: Commit** — `feat(extension): fill and trim the context preview`.

---

### Task 5: close CP4's gate

**Files:**
- Create: `docs/evidence/2026-10-25-cp4-preview.md`

- [ ] **Step 1:** run the full protocol (`tsc` ×2, unit, integration, extension, adapters, biome) and
  record the numbers, including which failures are the documented Windows ones.
- [ ] **Step 2:** record what the gate does **not** prove: the editor's painting needs a display; the
  live two-client path needs `DATABASE_URL`; the agent is still given paths, not excerpts (ADR-0006).
- [ ] **Step 3:** update `progress.md` (§6.33 + §7.1 + §9) and the plan's status.
- [ ] **Step 4: Commit** — `docs: the CP4 preview gate`.

## Parallelism

| Wave | Tasks | Why safe |
|---|---|---|
| 1 | Task 1 ∥ Task 2 | disjoint files; Task 1 touches `api-client.ts` + its test, Task 2 creates `local-index.ts` + its test and touches only `package.json`/lockfile |
| 2 | Task 3 | needs both interfaces above; pinned by this plan |
| 3 | Task 4 | needs the flow; touches `activate.ts` and the preview model |
| 4 | Task 5 | the gate bundle |

**Subagent rules for wave 1:** each agent owns only its listed files; run only its own test file
(`node --test test/<file>.test.ts`) — do **not** run `tsc --build` (concurrent `.tsbuildinfo` writes)
and do not run the full suite; the integrator runs both after the wave. Report the exact test output
and every file touched.
