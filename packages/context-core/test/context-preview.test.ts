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
import { previewFromPackage } from "../src/context-preview.ts";
import {
  type AgentStartOptions,
  attachLocalContext,
  buildAgentStartMemoryPackage,
} from "../src/session-start.ts";

/**
 * The preview of a package the backend built.
 *
 * The claim under test is that the preview cannot disagree with what the agent is
 * given: its memory half is the package's approved memory, its exclusions are the
 * server's, and only the index half comes from this machine. A preview that
 * re-selected memory with a client-side policy would fail these tests by
 * construction, which is why the function exists.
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
const PROPOSED_ID = "88888888-8888-4888-8888-888888888888" as MemoryId;
const TIMESTAMP = "2026-10-25T09:00:00.000Z";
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

const fresh = (memoryId: MemoryId): FreshnessResult => ({
  memoryId,
  state: "fresh",
  reasons: [],
  checkedAt: TIMESTAMP,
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

const options = (overrides: Partial<AgentStartOptions> = {}): AgentStartOptions => ({
  actor: ACTOR,
  workspaceId: WORKSPACE_ID,
  sessionId: SESSION_ID,
  laneId: LANE_ID,
  userPrompt: "where is the reindex loop",
  memoryPolicy: { scopePolicy: ALLOW_ALL },
  memoryItems: [item({ anchors: [{ kind: "file", path: "src/a.ts", contentHash: CONTENT_HASH }] })],
  freshness: [fresh(MEMORY_ID)],
  localIndexHits: [],
  ...overrides,
});

test("the memory half is the package's approved memory, not a re-selection", () => {
  const memoryPackage = buildAgentStartMemoryPackage(options());
  const preview = previewFromPackage({ memoryPackage, localIndexHits: [] });

  assert.deepEqual(
    preview.entries.map((entry) => [entry.memoryId, entry.scope, entry.kind, entry.status]),
    memoryPackage.approvedMemory.map((entry) => [
      entry.memoryId,
      entry.scope,
      entry.kind,
      entry.status,
    ]),
  );
  assert.equal(
    preview.entries[0]?.statement,
    "The index is a cache and may be rebuilt at any time.",
  );
  assert.equal(preview.entries[0]?.removed, false);
});

test("the server's exclusions are shown as the server's", () => {
  const memoryPackage = buildAgentStartMemoryPackage(
    options({
      memoryItems: [item(), item({ id: PROPOSED_ID, status: "proposed", statement: "Not yet." })],
      freshness: [fresh(MEMORY_ID), fresh(PROPOSED_ID)],
    }),
  );
  const preview = previewFromPackage({ memoryPackage, localIndexHits: [] });

  // The proposed memory is not offered, and it is not silently dropped either:
  // the package says why, and the preview repeats the server's answer verbatim.
  assert.deepEqual(preview.excluded, memoryPackage.excluded);
  assert.deepEqual(
    preview.excluded.map((entry) => [entry.memoryId, entry.reason]),
    [[PROPOSED_ID, "not_approved"]],
  );
  assert.deepEqual(
    preview.entries.map((entry) => entry.memoryId),
    [MEMORY_ID],
  );
});

test("the index half is this machine's, and the excerpt reaches only the preview", () => {
  // The server has no checkout, so its package carries no hits: the client
  // attaches them to the manifest and shows them in the preview. This is the
  // composition the extension runs, and the assertion that keeps ADR-0006's two
  // artifacts apart.
  const serverPackage = buildAgentStartMemoryPackage(options());
  const merged = attachLocalContext({ memoryPackage: serverPackage, localIndexHits: [hit()] });
  const preview = previewFromPackage({ memoryPackage: merged, localIndexHits: [hit()] });

  assert.deepEqual(
    merged.contextManifest.entries.map((entry) => [entry.path, entry.startLine, entry.endLine]),
    [["src/a.ts", 1, 2]],
  );
  assert.equal(preview.indexHits[0]?.excerpt, "const SECRET_SOURCE_TEXT = 1;");
  assert.equal(JSON.stringify(merged.contextManifest).includes("SECRET_SOURCE_TEXT"), false);
});

test("a removal marks the row and drops its bytes, and the two budgets stay apart", () => {
  const memoryPackage = buildAgentStartMemoryPackage(options());
  const preview = previewFromPackage({
    memoryPackage,
    localIndexHits: [
      hit(),
      hit({ id: "src/b.ts#5-6", path: "src/b.ts", startLine: 5, endLine: 6 }),
    ],
    removedHitIds: ["src/a.ts#1-2"],
  });

  assert.equal(preview.indexHits[0]?.removed, true);
  assert.equal(preview.indexHits[1]?.removed, false);
  assert.equal(
    preview.indexApproxBytes,
    preview.indexHits.reduce((total, entry) => total + (entry.removed ? 0 : entry.approxBytes), 0),
  );
  // Memory bytes are the package's entries, untouched by an index removal.
  assert.equal(
    preview.approxBytes,
    memoryPackage.approvedMemory.reduce((total, entry) => total + entry.approxBytes, 0),
  );
  assert.ok(preview.approxBytes > 0 && preview.indexApproxBytes > 0);
});
