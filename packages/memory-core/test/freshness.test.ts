import assert from "node:assert/strict";
import test from "node:test";
import {
  MEMORY_SCHEMA_VERSION,
  type MemoryAnchor,
  type MemoryId,
  type MemoryItem,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import { createAnchorResolver, type LocalWorkspaceState } from "../src/freshness.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const MEMORY_ID = UUID as MemoryId;
const OTHER_MEMORY_ID = "7a7c6c31-8bd4-4e13-9b2e-1d5f8c0a2e66" as MemoryId;
const WORKSPACE_ID = UUID as WorkspaceId;
const USER_ID = UUID as UserId;
const SESSION_ID = UUID as SessionId;
const TIMESTAMP = "2026-10-22T09:00:00.000Z";
const CHECKED_AT = "2026-10-22T12:00:00.000Z";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HEAD = "c".repeat(40);
const BASE = "d".repeat(40);
const OTHER_COMMIT = "e".repeat(40);

const PATH = "packages/memory-core/src/freshness.ts";
const SYMBOL = "createAnchorResolver";

const resolver = createAnchorResolver({ now: () => CHECKED_AT });

const workspace = (overrides: Partial<LocalWorkspaceState> = {}): LocalWorkspaceState => ({
  headCommit: HEAD,
  fileHashes: new Map(),
  changedPaths: [],
  ...overrides,
});

const item = (anchors: MemoryAnchor[], overrides: Partial<MemoryItem> = {}): MemoryItem => ({
  id: MEMORY_ID,
  schemaVersion: MEMORY_SCHEMA_VERSION,
  workspaceId: WORKSPACE_ID,
  scope: "workspace_shared",
  kind: "fact",
  statement: "The freshness resolver compares anchors against the local checkout.",
  status: "approved",
  confidence: 1,
  author: { actorId: USER_ID, kind: "user", ownerUserId: USER_ID },
  sourceRefs: [{ kind: "user_confirmed", refId: "turn-1", capturedAt: TIMESTAMP }],
  anchors,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  ...overrides,
});

const fileAnchor = (contentHash: string, path = PATH): MemoryAnchor => ({
  kind: "file",
  path,
  contentHash,
});

const symbolAnchor = (contentHash: string, path = PATH, symbol = SYMBOL): MemoryAnchor => ({
  kind: "symbol",
  path,
  symbol,
  contentHash,
});

test("an item with no anchors is fresh", () => {
  const result = resolver.resolve(item([]), workspace());

  assert.equal(result.state, "fresh");
  assert.deepEqual(result.reasons, ["no_anchors"]);
  assert.equal(result.memoryId, MEMORY_ID);
  assert.equal(result.checkedAt, CHECKED_AT);
  assert.equal(result.observedCommit, HEAD);
});

test("a matching file anchor is fresh", () => {
  const result = resolver.resolve(
    item([fileAnchor(HASH_A)]),
    workspace({ fileHashes: new Map([[PATH, HASH_A]]) }),
  );

  assert.equal(result.state, "fresh");
  assert.deepEqual(result.reasons, []);
});

test("a changed file hash is stale", () => {
  const result = resolver.resolve(
    item([fileAnchor(HASH_A)]),
    workspace({ fileHashes: new Map([[PATH, HASH_B]]) }),
  );

  assert.equal(result.state, "stale");
  assert.deepEqual(result.reasons, ["file_hash_changed"]);
});

test("a deleted file is unresolvable", () => {
  const result = resolver.resolve(item([fileAnchor(HASH_A)]), workspace());

  assert.equal(result.state, "unresolvable");
  assert.deepEqual(result.reasons, ["file_missing"]);
});

test("a changed symbol hash is stale", () => {
  const result = resolver.resolve(
    item([symbolAnchor(HASH_A)]),
    workspace({
      fileHashes: new Map([[PATH, HASH_A]]),
      symbolHashes: new Map([[`${PATH}#${SYMBOL}`, HASH_B]]),
    }),
  );

  assert.equal(result.state, "stale");
  assert.deepEqual(result.reasons, ["symbol_changed"]);
});

test("a missing symbol is unresolvable", () => {
  const result = resolver.resolve(
    item([symbolAnchor(HASH_A)]),
    workspace({ fileHashes: new Map([[PATH, HASH_A]]) }),
  );

  assert.equal(result.state, "unresolvable");
  assert.deepEqual(result.reasons, ["symbol_missing"]);
});

test("a changed file makes a symbol anchor possibly stale", () => {
  const result = resolver.resolve(
    item([symbolAnchor(HASH_A)]),
    workspace({ fileHashes: new Map([[PATH, HASH_B]]) }),
  );

  assert.equal(result.state, "possibly_stale");
  assert.deepEqual(result.reasons, ["file_hash_changed"]);
});

test("a matching commit anchor is fresh", () => {
  const result = resolver.resolve(
    item([{ kind: "commit", commit: HEAD }]),
    workspace({ headCommit: HEAD }),
  );

  assert.equal(result.state, "fresh");
  assert.deepEqual(result.reasons, []);
});

test("a commit behind head is possibly stale", () => {
  const result = resolver.resolve(
    item([{ kind: "commit", commit: BASE }]),
    workspace({ headCommit: HEAD, baseCommit: BASE }),
  );

  assert.equal(result.state, "possibly_stale");
  assert.deepEqual(result.reasons, ["commit_mismatch"]);
});

test("a commit that is neither head nor base is stale", () => {
  const result = resolver.resolve(
    item([{ kind: "commit", commit: OTHER_COMMIT }]),
    workspace({ headCommit: HEAD, baseCommit: BASE }),
  );

  assert.equal(result.state, "stale");
  assert.deepEqual(result.reasons, ["commit_mismatch"]);
});

test("a test anchor without a known result is unresolvable", () => {
  const result = resolver.resolve(
    item([
      { kind: "test", testId: "packages/memory-core/test/freshness.test.ts", resultCode: "passed" },
    ]),
    workspace(),
  );

  assert.equal(result.state, "unresolvable");
  assert.deepEqual(result.reasons, ["index_unavailable"]);
});

test("a session anchor is fresh", () => {
  const result = resolver.resolve(item([{ kind: "session", sessionId: SESSION_ID }]), workspace());

  assert.equal(result.state, "fresh");
  assert.deepEqual(result.reasons, []);
});

test("a changed path without a comparable hash is possibly stale", () => {
  const result = resolver.resolve(item([fileAnchor(HASH_A)]), workspace({ changedPaths: [PATH] }));

  assert.equal(result.state, "possibly_stale");
  assert.deepEqual(result.reasons, ["file_missing", "changed_path_overlap"]);
});

test("the worst anchor state decides the item state", () => {
  const result = resolver.resolve(
    item([
      { kind: "session", sessionId: SESSION_ID },
      fileAnchor(HASH_A),
      { kind: "commit", commit: HEAD },
    ]),
    workspace({ fileHashes: new Map([[PATH, HASH_B]]) }),
  );

  assert.equal(result.state, "stale");
  assert.deepEqual(result.reasons, ["file_hash_changed"]);
});

test("a result carries no source contents", () => {
  const result = resolver.resolve(
    item([symbolAnchor(HASH_A)]),
    workspace({
      fileHashes: new Map([[PATH, HASH_A]]),
      symbolHashes: new Map([[`${PATH}#${SYMBOL}`, HASH_A]]),
    }),
  );

  assert.deepEqual(Object.keys(result).sort(), [
    "checkedAt",
    "memoryId",
    "observedCommit",
    "reasons",
    "state",
  ]);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(PATH), false);
  assert.equal(serialized.includes(HASH_A), false);
  assert.equal(serialized.includes(SYMBOL), false);
});

test("resolveMany returns one result per item in order", () => {
  const items: MemoryItem[] = [
    item([fileAnchor(HASH_A)], { id: MEMORY_ID }),
    item([fileAnchor(HASH_A)], { id: OTHER_MEMORY_ID }),
    item([], { id: OTHER_MEMORY_ID }),
  ];

  const results = resolver.resolveMany(items, workspace({ fileHashes: new Map([[PATH, HASH_A]]) }));

  assert.equal(results.length, 3);
  assert.deepEqual(
    results.map((result) => result.memoryId),
    [MEMORY_ID, OTHER_MEMORY_ID, OTHER_MEMORY_ID],
  );
  assert.deepEqual(
    results.map((result) => result.state),
    ["fresh", "fresh", "fresh"],
  );
});
