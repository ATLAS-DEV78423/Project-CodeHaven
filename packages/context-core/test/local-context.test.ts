import assert from "node:assert/strict";
import test from "node:test";
import {
  type IndexHit,
  type LaneId,
  MEMORY_SCHEMA_VERSION,
  type MemoryActorRef,
  type MemoryId,
  type MemoryItem,
  type MemoryPolicy,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import type { FreshnessResult } from "@codehaven/memory-core";
import { applyPreviewRemovals, buildContextPreview } from "../src/context-preview.ts";
import {
  type AgentStartOptions,
  attachLocalContext,
  buildAgentStartMemoryPackage,
} from "../src/session-start.ts";

/**
 * The local half of context assembly: hits from this machine, and the two rules
 * that keep them local — they reach the manifest as *where*, and their excerpt
 * reaches only the preview.
 */

const ALLOW_ALL: MemoryPolicy = {
  canRead: () => true,
  canPropose: () => true,
  canApprove: () => true,
  canArchive: () => true,
};

const USER_ID = "11111111-1111-4111-8111-111111111111" as UserId;
const WORKSPACE_ID = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const SESSION_ID = "55555555-5555-4555-8555-555555555555" as SessionId;
const LANE_ID = "66666666-6666-4666-8666-666666666666" as LaneId;
const MEMORY_ID = "77777777-7777-4777-8777-777777777777" as MemoryId;
const TIMESTAMP = "2026-10-22T09:00:00.000Z";
const CONTENT_HASH = "a".repeat(64);

const ACTOR: MemoryActorRef = { actorId: USER_ID, kind: "user", ownerUserId: USER_ID };

const item = (overrides: Partial<MemoryItem> = {}): MemoryItem => ({
  id: MEMORY_ID,
  schemaVersion: MEMORY_SCHEMA_VERSION,
  scope: "workspace_shared",
  kind: "fact",
  statement: "The index is a cache and may be rebuilt at any time.",
  status: "approved",
  confidence: 0.9,
  author: ACTOR,
  sourceRefs: [{ kind: "user_confirmed", refId: "turn-1", capturedAt: TIMESTAMP }],
  anchors: [],
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  workspaceId: WORKSPACE_ID,
  ...overrides,
});

const freshness: FreshnessResult = {
  memoryId: MEMORY_ID,
  state: "fresh",
  reasons: [],
  checkedAt: TIMESTAMP,
};

const options = (overrides: Partial<AgentStartOptions> = {}): AgentStartOptions => ({
  actor: ACTOR,
  workspaceId: WORKSPACE_ID,
  sessionId: SESSION_ID,
  laneId: LANE_ID,
  userPrompt: "where is the reindex loop",
  memoryPolicy: { scopePolicy: ALLOW_ALL },
  memoryItems: [item({ anchors: [{ kind: "file", path: "src/a.ts", contentHash: CONTENT_HASH }] })],
  freshness: [freshness],
  localIndexHits: [],
  ...overrides,
});

const hit = (overrides: Partial<IndexHit> = {}): IndexHit => ({
  id: "src/a.ts#1-2",
  path: "src/a.ts",
  startLine: 1,
  endLine: 2,
  contentHash: CONTENT_HASH,
  reason: "fts",
  excerpt: "const SECRET_SOURCE_TEXT = 1;",
  ...overrides,
});

test("a hit reaches the manifest as a path, a range and a reason — never its excerpt", () => {
  const memoryPackage = buildAgentStartMemoryPackage(options({ localIndexHits: [hit()] }));

  assert.deepEqual(memoryPackage.contextManifest.entries, [
    {
      path: "src/a.ts",
      startLine: 1,
      endLine: 2,
      contentHash: CONTENT_HASH,
      category: "index_hit",
      reason: "local_index_hit",
      memoryIds: [MEMORY_ID],
    },
  ]);
  // The prompt is the memory channel. Source text is not reviewed memory, and an
  // excerpt in the prompt would make a retrieval result as authoritative as an
  // approved statement.
  assert.equal(memoryPackage.renderedInstructions.includes("SECRET_SOURCE_TEXT"), false);
});

test("the manifest records why a hit was offered", () => {
  const memoryPackage = buildAgentStartMemoryPackage(
    options({
      localIndexHits: [
        hit({ id: "src/a.ts#1-2", reason: "exact_path" }),
        hit({ id: "src/b.ts#5-6", path: "src/b.ts", startLine: 5, endLine: 6, reason: "symbol" }),
      ],
    }),
  );

  // The reason is carried on the hit, not flattened into "local_index_hit": a
  // preview that cannot say *why* a line is there cannot be inspected.
  assert.deepEqual(
    memoryPackage.contextManifest.entries.map((entry) => entry.path),
    ["src/a.ts", "src/b.ts"],
  );
  assert.equal(memoryPackage.contextManifest.approxBytes, 2 * hit().excerpt.length);
});

test("an excluded hit does not reach the manifest", () => {
  const memoryPackage = buildAgentStartMemoryPackage(
    options({
      localIndexHits: [hit(), hit({ id: "src/b.ts#1-2", path: "src/b.ts" })],
      removedHitIds: ["src/b.ts#1-2"],
    }),
  );

  assert.deepEqual(
    memoryPackage.contextManifest.entries.map((entry) => entry.path),
    ["src/a.ts"],
  );
});

test("attaching local hits leaves the server's prompt and hash untouched", () => {
  const fromServer = buildAgentStartMemoryPackage(options());

  const merged = attachLocalContext({ memoryPackage: fromServer, localIndexHits: [hit()] });

  assert.equal(merged.renderedInstructions, fromServer.renderedInstructions);
  assert.equal(merged.promptHash, fromServer.promptHash);
  assert.equal(merged.contextManifest.entries.length, 1);
  assert.equal(merged.approvedMemory.length, fromServer.approvedMemory.length);
});

test("attaching the same hits twice changes nothing", () => {
  const fromServer = buildAgentStartMemoryPackage(options());

  const once = attachLocalContext({ memoryPackage: fromServer, localIndexHits: [hit()] });
  const twice = attachLocalContext({ memoryPackage: once, localIndexHits: [hit()] });

  assert.deepEqual(twice.contextManifest, once.contextManifest);
});

test("attaching nothing returns the server's package itself", () => {
  const fromServer = buildAgentStartMemoryPackage(options());

  assert.equal(attachLocalContext({ memoryPackage: fromServer, localIndexHits: [] }), fromServer);
  assert.equal(
    attachLocalContext({
      memoryPackage: fromServer,
      localIndexHits: [hit()],
      removedHitIds: [hit().id],
    }),
    fromServer,
  );
});

test("a hit takes its memory ids from the memory anchored at the same path", () => {
  const fromServer = buildAgentStartMemoryPackage(options());
  const merged = attachLocalContext({
    memoryPackage: fromServer,
    localIndexHits: [hit({ id: "src/a.ts#9-10", startLine: 9, endLine: 10 })],
  });

  assert.deepEqual(merged.contextManifest.entries[0]?.memoryIds, [MEMORY_ID]);
});

test("the preview carries the excerpt, and marks an excluded hit without deleting it", () => {
  const preview = buildContextPreview(options({ localIndexHits: [hit()] }));

  assert.equal(preview.indexHits.length, 1);
  assert.equal(preview.indexHits[0]?.excerpt, hit().excerpt);
  assert.equal(preview.indexApproxBytes, hit().excerpt.length);

  const trimmed = applyPreviewRemovals(preview, [], [hit().id]);

  // Still listed, so a person can see what they took out and put it back.
  assert.equal(trimmed.indexHits.length, 1);
  assert.equal(trimmed.indexHits[0]?.removed, true);
  assert.equal(trimmed.indexApproxBytes, 0);
});

test("removing a memory does not remove a hit, and the two budgets stay separate", () => {
  const preview = buildContextPreview(options({ localIndexHits: [hit()] }));
  const trimmed = applyPreviewRemovals(preview, [MEMORY_ID], []);

  assert.equal(trimmed.entries[0]?.removed, true);
  assert.equal(trimmed.approxBytes, 0);
  assert.equal(trimmed.indexHits[0]?.removed, false);
  assert.equal(trimmed.indexApproxBytes, hit().excerpt.length);
});
