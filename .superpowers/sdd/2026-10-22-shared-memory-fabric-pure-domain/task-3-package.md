# Review package (working tree, no commits)

## Tracked modifications


## Untracked files (full contents)

### NEW FILE: packages/memory-core/src/freshness.ts

diff --git 1/packages/memory-core/src/freshness.ts 2/packages/memory-core/src/freshness.ts
new file mode 100644
index 00000000..e7b53288
--- /dev/null
+++ 2/packages/memory-core/src/freshness.ts
@@ -0,0 +1,215 @@
+import type { MemoryAnchor, MemoryId, MemoryItem } from "@codehaven/contracts";
+
+/**
+ * How much a memory has to be doubted.
+ *
+ * The states are ordered by how far the memory has drifted from the checkout:
+ * `fresh` is proof, `unresolvable` is the absence of proof, and the two stale
+ * states are degrees of doubt.
+ */
+export type FreshnessState = "fresh" | "possibly_stale" | "stale" | "unresolvable";
+
+/**
+ * Machine reason codes.
+ *
+ * A reason is a code and never a sentence: a freshness result is read by
+ * other agents, and prose is where a source excerpt would hide.
+ */
+export type FreshnessReason =
+  | "file_hash_changed"
+  | "file_missing"
+  | "symbol_changed"
+  | "symbol_missing"
+  | "commit_mismatch"
+  | "changed_path_overlap"
+  | "index_unavailable"
+  | "no_anchors";
+
+export interface FreshnessResult {
+  memoryId: MemoryId;
+  state: FreshnessState;
+  reasons: readonly FreshnessReason[];
+  checkedAt: string;
+  observedCommit?: string;
+}
+
+/**
+ * The facts the resolver is allowed to look at.
+ *
+ * Every Git and index fact arrives here already observed. The resolver reads
+ * this state and nothing else: it opens no file, runs no Git command, and
+ * starts no test.
+ */
+export interface LocalWorkspaceState {
+  headCommit: string;
+  baseCommit?: string;
+  fileHashes: ReadonlyMap<string, string>;
+  symbolHashes?: ReadonlyMap<string, string>;
+  changedPaths: readonly string[];
+}
+
+export interface AnchorResolver {
+  resolve(item: MemoryItem, workspace: LocalWorkspaceState): FreshnessResult;
+  resolveMany(
+    items: readonly MemoryItem[],
+    workspace: LocalWorkspaceState,
+  ): readonly FreshnessResult[];
+}
+
+/**
+ * The downgrade order.
+ *
+ * `unresolvable` sits between `fresh` and the stale states on purpose: a
+ * memory whose anchor cannot be checked is not yet known to be wrong, so it
+ * is doubted, but it is not replaced by a stale verdict either.
+ */
+const DOWNGRADE_RANK: Readonly<Record<FreshnessState, number>> = {
+  fresh: 0,
+  unresolvable: 1,
+  possibly_stale: 2,
+  stale: 3,
+};
+
+interface AnchorOutcome {
+  state: FreshnessState;
+  reasons: readonly FreshnessReason[];
+}
+
+const FRESH: AnchorOutcome = { state: "fresh", reasons: [] };
+
+const worse = (left: FreshnessState, right: FreshnessState): FreshnessState =>
+  DOWNGRADE_RANK[left] >= DOWNGRADE_RANK[right] ? left : right;
+
+const symbolKey = (path: string, symbol: string): string => `${path}#${symbol}`;
+
+/**
+ * The verdict on a path whose hash is not in the workspace state.
+ *
+ * A path that changed since the base commit but has no comparable hash is
+ * not missing by accident: something touched it, so the memory is at least
+ * possibly stale even though the hash could not settle it.
+ */
+const missingPathOutcome = (path: string, workspace: LocalWorkspaceState): AnchorOutcome => {
+  const reasons: FreshnessReason[] = ["file_missing"];
+  if (workspace.changedPaths.includes(path)) {
+    reasons.push("changed_path_overlap");
+    return { state: "possibly_stale", reasons };
+  }
+  return { state: "unresolvable", reasons };
+};
+
+const resolveFileAnchor = (
+  anchor: Extract<MemoryAnchor, { kind: "file" }>,
+  workspace: LocalWorkspaceState,
+): AnchorOutcome => {
+  const observed = workspace.fileHashes.get(anchor.path);
+  if (observed === undefined) {
+    return missingPathOutcome(anchor.path, workspace);
+  }
+  if (observed !== anchor.contentHash) {
+    return { state: "stale", reasons: ["file_hash_changed"] };
+  }
+  return FRESH;
+};
+
+const resolveSymbolAnchor = (
+  anchor: Extract<MemoryAnchor, { kind: "symbol" }>,
+  workspace: LocalWorkspaceState,
+): AnchorOutcome => {
+  const observed = workspace.fileHashes.get(anchor.path);
+  if (observed === undefined) {
+    return missingPathOutcome(anchor.path, workspace);
+  }
+  if (observed !== anchor.contentHash) {
+    // The file moved, so the symbol's own state is unknown rather than wrong.
+    return { state: "possibly_stale", reasons: ["file_hash_changed"] };
+  }
+  const symbolHash = workspace.symbolHashes?.get(symbolKey(anchor.path, anchor.symbol));
+  if (symbolHash === undefined) {
+    return { state: "unresolvable", reasons: ["symbol_missing"] };
+  }
+  if (symbolHash !== anchor.contentHash) {
+    return { state: "stale", reasons: ["symbol_changed"] };
+  }
+  return FRESH;
+};
+
+const resolveCommitAnchor = (
+  anchor: Extract<MemoryAnchor, { kind: "commit" }>,
+  workspace: LocalWorkspaceState,
+): AnchorOutcome => {
+  if (anchor.commit === workspace.headCommit) {
+    return FRESH;
+  }
+  if (workspace.baseCommit !== undefined && anchor.commit === workspace.baseCommit) {
+    return { state: "possibly_stale", reasons: ["commit_mismatch"] };
+  }
+  return { state: "stale", reasons: ["commit_mismatch"] };
+};
+
+const resolveAnchor = (anchor: MemoryAnchor, workspace: LocalWorkspaceState): AnchorOutcome => {
+  switch (anchor.kind) {
+    case "file":
+      return resolveFileAnchor(anchor, workspace);
+    case "symbol":
+      return resolveSymbolAnchor(anchor, workspace);
+    case "commit":
+      return resolveCommitAnchor(anchor, workspace);
+    case "test":
+      // The resolver never runs a test, so a test anchor is only ever as
+      // fresh as an index it does not have.
+      return { state: "unresolvable", reasons: ["index_unavailable"] };
+    case "session":
+      return FRESH;
+  }
+};
+
+/**
+ * The anchor freshness resolver.
+ *
+ * It is a pure function over the observed workspace state: no clock except the
+ * one it is given, no filesystem, no Git, and no write path at all.
+ */
+export const createAnchorResolver = (options?: { now?: () => string }): AnchorResolver => {
+  const now = options?.now ?? ((): string => new Date().toISOString());
+
+  const resolve = (item: MemoryItem, workspace: LocalWorkspaceState): FreshnessResult => {
+    const checkedAt = now();
+
+    if (item.anchors.length === 0) {
+      return {
+        memoryId: item.id,
+        state: "fresh",
+        reasons: ["no_anchors"],
+        checkedAt,
+        observedCommit: workspace.headCommit,
+      };
+    }
+
+    let state: FreshnessState = "fresh";
+    const reasons: FreshnessReason[] = [];
+
+    for (const anchor of item.anchors) {
+      const outcome = resolveAnchor(anchor, workspace);
+      state = worse(state, outcome.state);
+      for (const reason of outcome.reasons) {
+        if (!reasons.includes(reason)) {
+          reasons.push(reason);
+        }
+      }
+    }
+
+    return {
+      memoryId: item.id,
+      state,
+      reasons,
+      checkedAt,
+      observedCommit: workspace.headCommit,
+    };
+  };
+
+  return {
+    resolve,
+    resolveMany: (items, workspace) => items.map((item) => resolve(item, workspace)),
+  };
+};

### NEW FILE: packages/memory-core/test/freshness.test.ts

diff --git 1/packages/memory-core/test/freshness.test.ts 2/packages/memory-core/test/freshness.test.ts
new file mode 100644
index 00000000..91f4c8ad
--- /dev/null
+++ 2/packages/memory-core/test/freshness.test.ts
@@ -0,0 +1,251 @@
+import assert from "node:assert/strict";
+import test from "node:test";
+import {
+  MEMORY_SCHEMA_VERSION,
+  type MemoryAnchor,
+  type MemoryId,
+  type MemoryItem,
+  type SessionId,
+  type UserId,
+  type WorkspaceId,
+} from "@codehaven/contracts";
+import { createAnchorResolver, type LocalWorkspaceState } from "../src/freshness.ts";
+
+const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
+const MEMORY_ID = UUID as MemoryId;
+const OTHER_MEMORY_ID = "7a7c6c31-8bd4-4e13-9b2e-1d5f8c0a2e66" as MemoryId;
+const WORKSPACE_ID = UUID as WorkspaceId;
+const USER_ID = UUID as UserId;
+const SESSION_ID = UUID as SessionId;
+const TIMESTAMP = "2026-10-22T09:00:00.000Z";
+const CHECKED_AT = "2026-10-22T12:00:00.000Z";
+
+const HASH_A = "a".repeat(64);
+const HASH_B = "b".repeat(64);
+const HEAD = "c".repeat(40);
+const BASE = "d".repeat(40);
+const OTHER_COMMIT = "e".repeat(40);
+
+const PATH = "packages/memory-core/src/freshness.ts";
+const SYMBOL = "createAnchorResolver";
+
+const resolver = createAnchorResolver({ now: () => CHECKED_AT });
+
+const workspace = (overrides: Partial<LocalWorkspaceState> = {}): LocalWorkspaceState => ({
+  headCommit: HEAD,
+  fileHashes: new Map(),
+  changedPaths: [],
+  ...overrides,
+});
+
+const item = (anchors: MemoryAnchor[], overrides: Partial<MemoryItem> = {}): MemoryItem => ({
+  id: MEMORY_ID,
+  schemaVersion: MEMORY_SCHEMA_VERSION,
+  workspaceId: WORKSPACE_ID,
+  scope: "workspace_shared",
+  kind: "fact",
+  statement: "The freshness resolver compares anchors against the local checkout.",
+  status: "approved",
+  confidence: 1,
+  author: { actorId: USER_ID, kind: "user", ownerUserId: USER_ID },
+  sourceRefs: [{ kind: "user_confirmed", refId: "turn-1", capturedAt: TIMESTAMP }],
+  anchors,
+  createdAt: TIMESTAMP,
+  updatedAt: TIMESTAMP,
+  ...overrides,
+});
+
+const fileAnchor = (contentHash: string, path = PATH): MemoryAnchor => ({
+  kind: "file",
+  path,
+  contentHash,
+});
+
+const symbolAnchor = (contentHash: string, path = PATH, symbol = SYMBOL): MemoryAnchor => ({
+  kind: "symbol",
+  path,
+  symbol,
+  contentHash,
+});
+
+test("an item with no anchors is fresh", () => {
+  const result = resolver.resolve(item([]), workspace());
+
+  assert.equal(result.state, "fresh");
+  assert.deepEqual(result.reasons, ["no_anchors"]);
+  assert.equal(result.memoryId, MEMORY_ID);
+  assert.equal(result.checkedAt, CHECKED_AT);
+  assert.equal(result.observedCommit, HEAD);
+});
+
+test("a matching file anchor is fresh", () => {
+  const result = resolver.resolve(
+    item([fileAnchor(HASH_A)]),
+    workspace({ fileHashes: new Map([[PATH, HASH_A]]) }),
+  );
+
+  assert.equal(result.state, "fresh");
+  assert.deepEqual(result.reasons, []);
+});
+
+test("a changed file hash is stale", () => {
+  const result = resolver.resolve(
+    item([fileAnchor(HASH_A)]),
+    workspace({ fileHashes: new Map([[PATH, HASH_B]]) }),
+  );
+
+  assert.equal(result.state, "stale");
+  assert.deepEqual(result.reasons, ["file_hash_changed"]);
+});
+
+test("a deleted file is unresolvable", () => {
+  const result = resolver.resolve(item([fileAnchor(HASH_A)]), workspace());
+
+  assert.equal(result.state, "unresolvable");
+  assert.deepEqual(result.reasons, ["file_missing"]);
+});
+
+test("a changed symbol hash is stale", () => {
+  const result = resolver.resolve(
+    item([symbolAnchor(HASH_A)]),
+    workspace({
+      fileHashes: new Map([[PATH, HASH_A]]),
+      symbolHashes: new Map([[`${PATH}#${SYMBOL}`, HASH_B]]),
+    }),
+  );
+
+  assert.equal(result.state, "stale");
+  assert.deepEqual(result.reasons, ["symbol_changed"]);
+});
+
+test("a missing symbol is unresolvable", () => {
+  const result = resolver.resolve(
+    item([symbolAnchor(HASH_A)]),
+    workspace({ fileHashes: new Map([[PATH, HASH_A]]) }),
+  );
+
+  assert.equal(result.state, "unresolvable");
+  assert.deepEqual(result.reasons, ["symbol_missing"]);
+});
+
+test("a changed file makes a symbol anchor possibly stale", () => {
+  const result = resolver.resolve(
+    item([symbolAnchor(HASH_A)]),
+    workspace({ fileHashes: new Map([[PATH, HASH_B]]) }),
+  );
+
+  assert.equal(result.state, "possibly_stale");
+  assert.deepEqual(result.reasons, ["file_hash_changed"]);
+});
+
+test("a matching commit anchor is fresh", () => {
+  const result = resolver.resolve(
+    item([{ kind: "commit", commit: HEAD }]),
+    workspace({ headCommit: HEAD }),
+  );
+
+  assert.equal(result.state, "fresh");
+  assert.deepEqual(result.reasons, []);
+});
+
+test("a commit behind head is possibly stale", () => {
+  const result = resolver.resolve(
+    item([{ kind: "commit", commit: BASE }]),
+    workspace({ headCommit: HEAD, baseCommit: BASE }),
+  );
+
+  assert.equal(result.state, "possibly_stale");
+  assert.deepEqual(result.reasons, ["commit_mismatch"]);
+});
+
+test("a commit that is neither head nor base is stale", () => {
+  const result = resolver.resolve(
+    item([{ kind: "commit", commit: OTHER_COMMIT }]),
+    workspace({ headCommit: HEAD, baseCommit: BASE }),
+  );
+
+  assert.equal(result.state, "stale");
+  assert.deepEqual(result.reasons, ["commit_mismatch"]);
+});
+
+test("a test anchor without a known result is unresolvable", () => {
+  const result = resolver.resolve(
+    item([
+      { kind: "test", testId: "packages/memory-core/test/freshness.test.ts", resultCode: "passed" },
+    ]),
+    workspace(),
+  );
+
+  assert.equal(result.state, "unresolvable");
+  assert.deepEqual(result.reasons, ["index_unavailable"]);
+});
+
+test("a session anchor is fresh", () => {
+  const result = resolver.resolve(item([{ kind: "session", sessionId: SESSION_ID }]), workspace());
+
+  assert.equal(result.state, "fresh");
+  assert.deepEqual(result.reasons, []);
+});
+
+test("a changed path without a comparable hash is possibly stale", () => {
+  const result = resolver.resolve(item([fileAnchor(HASH_A)]), workspace({ changedPaths: [PATH] }));
+
+  assert.equal(result.state, "possibly_stale");
+  assert.deepEqual(result.reasons, ["file_missing", "changed_path_overlap"]);
+});
+
+test("the worst anchor state decides the item state", () => {
+  const result = resolver.resolve(
+    item([
+      { kind: "session", sessionId: SESSION_ID },
+      fileAnchor(HASH_A),
+      { kind: "commit", commit: HEAD },
+    ]),
+    workspace({ fileHashes: new Map([[PATH, HASH_B]]) }),
+  );
+
+  assert.equal(result.state, "stale");
+  assert.deepEqual(result.reasons, ["file_hash_changed"]);
+});
+
+test("a result carries no source contents", () => {
+  const result = resolver.resolve(
+    item([symbolAnchor(HASH_A)]),
+    workspace({
+      fileHashes: new Map([[PATH, HASH_A]]),
+      symbolHashes: new Map([[`${PATH}#${SYMBOL}`, HASH_A]]),
+    }),
+  );
+
+  assert.deepEqual(Object.keys(result).sort(), [
+    "checkedAt",
+    "memoryId",
+    "observedCommit",
+    "reasons",
+    "state",
+  ]);
+  const serialized = JSON.stringify(result);
+  assert.equal(serialized.includes(PATH), false);
+  assert.equal(serialized.includes(HASH_A), false);
+  assert.equal(serialized.includes(SYMBOL), false);
+});
+
+test("resolveMany returns one result per item in order", () => {
+  const items: MemoryItem[] = [
+    item([fileAnchor(HASH_A)], { id: MEMORY_ID }),
+    item([fileAnchor(HASH_A)], { id: OTHER_MEMORY_ID }),
+    item([], { id: OTHER_MEMORY_ID }),
+  ];
+
+  const results = resolver.resolveMany(items, workspace({ fileHashes: new Map([[PATH, HASH_A]]) }));
+
+  assert.equal(results.length, 3);
+  assert.deepEqual(
+    results.map((result) => result.memoryId),
+    [MEMORY_ID, OTHER_MEMORY_ID, OTHER_MEMORY_ID],
+  );
+  assert.deepEqual(
+    results.map((result) => result.state),
+    ["fresh", "fresh", "fresh"],
+  );
+});

