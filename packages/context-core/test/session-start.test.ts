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
import type { FreshnessResult, FreshnessState } from "@codehaven/memory-core";
import { applyPreviewRemovals, buildContextPreview } from "../src/context-preview.ts";
import { MEMORY_PROMPT_VERSION, type MemoryContextOptions } from "../src/memory-context.ts";
import { buildAgentStartMemoryPackage } from "../src/session-start.ts";

/**
 * A stub that permits everything: these tests are about the package this
 * function builds, not about who may read what. The authorization rule is
 * `createRoleMemoryPolicy` and is tested in `@codehaven/collaboration-domain`.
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
const OTHER_MEMORY_ID = "88888888-8888-4888-8888-888888888888" as MemoryId;

const TIMESTAMP = "2026-10-22T09:00:00.000Z";
const CHECKED_AT = "2026-10-22T12:00:00.000Z";
const CONTENT_HASH = "a".repeat(64);

const USER_ACTOR: MemoryActorRef = {
  actorId: USER_ID,
  kind: "user",
  ownerUserId: USER_ID,
};

type ItemOverrides = Partial<Omit<MemoryItem, "id">> & { id?: string };

const item = ({ id = MEMORY_ID, ...overrides }: ItemOverrides = {}): MemoryItem => {
  const scope = overrides.scope ?? "workspace_shared";
  return {
    id: id as MemoryId,
    schemaVersion: MEMORY_SCHEMA_VERSION,
    scope,
    kind: "fact",
    statement: "The context package renders approved memory before work starts.",
    status: "approved",
    confidence: 0.9,
    author: USER_ACTOR,
    sourceRefs: [{ kind: "user_confirmed", refId: "turn-1", capturedAt: TIMESTAMP }],
    anchors: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...(scope === "workspace_shared" ? { workspaceId: WORKSPACE_ID } : {}),
    ...(scope === "session_shared" ? { workspaceId: WORKSPACE_ID, sessionId: SESSION_ID } : {}),
    ...overrides,
  };
};

const freshness = (memoryId: string, state: FreshnessState = "fresh"): FreshnessResult => ({
  memoryId: memoryId as MemoryId,
  state,
  reasons: [],
  checkedAt: CHECKED_AT,
});

const options = (overrides: Partial<MemoryContextOptions> = {}): MemoryContextOptions => ({
  actor: USER_ACTOR,
  workspaceId: WORKSPACE_ID,
  sessionId: SESSION_ID,
  laneId: LANE_ID,
  userPrompt: "continue the context package work",
  memoryPolicy: { scopePolicy: ALLOW_ALL },
  memoryItems: [],
  freshness: [],
  localIndexHits: [],
  ...overrides,
});

const twoMemories = (overrides: Partial<MemoryContextOptions> = {}): MemoryContextOptions =>
  options({
    memoryItems: [item(), item({ id: OTHER_MEMORY_ID, kind: "decision" })],
    freshness: [freshness(MEMORY_ID), freshness(OTHER_MEMORY_ID)],
    ...overrides,
  });

test("the session start package renders a prompt and a hash", () => {
  const memoryPackage = buildAgentStartMemoryPackage(twoMemories());

  assert.equal(memoryPackage.promptVersion, MEMORY_PROMPT_VERSION);
  assert.match(memoryPackage.promptHash, /^[0-9a-f]{64}$/);
  assert.ok(memoryPackage.renderedInstructions.includes("CODEHAVEN MEMORY OPERATING INSTRUCTIONS"));
  assert.deepEqual(
    memoryPackage.approvedMemory.map((entry) => entry.memoryId),
    [OTHER_MEMORY_ID, MEMORY_ID],
  );
});

test("the prompt hash changes when the approved memory changes", () => {
  const first = buildAgentStartMemoryPackage(
    options({ memoryItems: [item()], freshness: [freshness(MEMORY_ID)] }),
  );
  const second = buildAgentStartMemoryPackage(
    options({
      memoryItems: [item({ statement: "A different approved statement." })],
      freshness: [freshness(MEMORY_ID)],
    }),
  );

  assert.notEqual(first.promptHash, second.promptHash);
});

test("the prompt hash is stable for the same input", () => {
  const built = twoMemories();

  assert.equal(
    buildAgentStartMemoryPackage(built).promptHash,
    buildAgentStartMemoryPackage(built).promptHash,
  );
});

test("the package reports the excluded entries with reasons", () => {
  const memoryPackage = buildAgentStartMemoryPackage(
    options({
      memoryItems: [item(), item({ id: OTHER_MEMORY_ID, status: "proposed" })],
      freshness: [freshness(MEMORY_ID), freshness(OTHER_MEMORY_ID)],
    }),
  );

  assert.deepEqual(memoryPackage.excluded, [{ memoryId: OTHER_MEMORY_ID, reason: "not_approved" }]);
});

test("removing a preview entry removes it from the final package", () => {
  const built = twoMemories();
  const preview = buildContextPreview(built);
  const removed = [OTHER_MEMORY_ID];
  const trimmed = applyPreviewRemovals(preview, removed);
  const memoryPackage = buildAgentStartMemoryPackage({ ...built, removedMemoryIds: removed });

  assert.deepEqual(
    memoryPackage.approvedMemory.map((entry) => entry.memoryId),
    [MEMORY_ID],
  );
  assert.equal(memoryPackage.renderedInstructions.includes(OTHER_MEMORY_ID), false);
  assert.equal(trimmed.entries.find((entry) => entry.memoryId === OTHER_MEMORY_ID)?.removed, true);
});

test("removing a preview entry does not change the other entries", () => {
  const preview = buildContextPreview(twoMemories());
  const trimmed = applyPreviewRemovals(preview, [OTHER_MEMORY_ID]);
  const before = preview.entries.find((entry) => entry.memoryId === MEMORY_ID);
  const after = trimmed.entries.find((entry) => entry.memoryId === MEMORY_ID);

  assert.deepEqual(after, before);
  assert.equal(
    preview.entries.every((entry) => !entry.removed),
    true,
  );
});

test("the context manifest lists the local index hits", () => {
  const path = "packages/context-core/src/memory-context.ts";
  const hit: IndexHit = {
    id: "hit-1",
    path,
    startLine: 1,
    endLine: 10,
    contentHash: CONTENT_HASH,
    reason: "exact_path",
    excerpt: "bounded excerpt",
  };
  const memoryPackage = buildAgentStartMemoryPackage(
    options({
      memoryItems: [item({ anchors: [{ kind: "file", path, contentHash: CONTENT_HASH }] })],
      freshness: [freshness(MEMORY_ID)],
      localIndexHits: [hit],
    }),
  );

  assert.deepEqual(memoryPackage.contextManifest, {
    entries: [
      {
        path,
        startLine: 1,
        endLine: 10,
        contentHash: CONTENT_HASH,
        category: "index_hit",
        reason: "local_index_hit",
        memoryIds: [MEMORY_ID],
      },
    ],
    approxBytes: hit.excerpt.length,
  });
});

test("the session goal and recovery instructions reach the prompt", () => {
  const built = twoMemories({
    userPrompt: "finish the agent-start package",
    sessionGoal: "Ship the memory prompt package.",
    planSummary: "Compose selection, manifest, preview, and prompt.",
    recoveryInstructions: [{ label: "resume", instruction: "Read the handoff before editing." }],
  });
  const memoryPackage = buildAgentStartMemoryPackage(built);

  assert.equal(
    memoryPackage.renderedInstructions.includes("finish the agent-start package"),
    false,
  );
  assert.ok(memoryPackage.renderedInstructions.includes("Ship the memory prompt package."));
  assert.ok(
    memoryPackage.renderedInstructions.includes(
      "Compose selection, manifest, preview, and prompt.",
    ),
  );
  assert.ok(memoryPackage.renderedInstructions.includes("Read the handoff before editing."));
});

test("the prompt never contains a private transcript", () => {
  const hit: IndexHit = {
    id: "hit-1",
    path: "packages/context-core/src/session-start.ts",
    startLine: 1,
    endLine: 5,
    contentHash: CONTENT_HASH,
    reason: "fts",
    excerpt: "RAW TRANSCRIPT EXCERPT",
  };
  const memoryPackage = buildAgentStartMemoryPackage(
    options({
      memoryItems: [
        item({
          sourceRefs: [
            { kind: "session_event", refId: "PRIVATE_TRANSCRIPT_LINE", capturedAt: TIMESTAMP },
          ],
        }),
      ],
      freshness: [freshness(MEMORY_ID)],
      localIndexHits: [hit],
    }),
  );

  assert.equal(memoryPackage.renderedInstructions.includes("RAW TRANSCRIPT EXCERPT"), false);
  assert.equal(memoryPackage.renderedInstructions.includes("PRIVATE_TRANSCRIPT_LINE"), false);
});
