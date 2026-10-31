import assert from "node:assert/strict";
import test from "node:test";
import {
  contextManifestSchema,
  indexHitSchema,
  isoTimestampSchema,
  sessionLifecycleSchema,
  snapshotMetadataSchema,
  workspaceRoleSchema,
} from "../src/schemas.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const CONTENT_HASH = "a".repeat(64);
const COMMIT = "b".repeat(40);

const indexHit = {
  id: "h1",
  path: "src/index.ts",
  startLine: 1,
  endLine: 12,
  contentHash: CONTENT_HASH,
  reason: "fts",
  excerpt: "export const x = 1;",
};

const contextEntry = {
  path: "AGENTS.md",
  startLine: 1,
  endLine: 4,
  contentHash: CONTENT_HASH,
  category: "instruction",
  reason: "repository instruction file",
  memoryIds: [],
};

const snapshotMetadata = {
  snapshotId: UUID,
  workspaceId: UUID,
  sessionId: UUID,
  laneId: UUID,
  baseCommit: COMMIT,
  commit: COMMIT,
  tree: COMMIT,
  ref: "refs/cosession/session-1/lane-1",
  authorId: UUID,
  deviceId: UUID,
  idempotencyKey: "idem-1",
  createdAt: "2026-10-19T10:00:00.000Z",
  state: "published",
  reviewedBy: null,
  appliedLaneId: null,
  appliedResult: null,
  resolvedAt: null,
};

test("workspaceRoleSchema accepts the canonical workspace roles", () => {
  for (const role of ["owner", "editor", "commenter", "viewer"]) {
    assert.equal(workspaceRoleSchema.parse(role), role);
  }
});

test("workspaceRoleSchema rejects member and mixed-case roles", () => {
  assert.equal(workspaceRoleSchema.safeParse("member").success, false);
  assert.equal(workspaceRoleSchema.safeParse("Owner").success, false);
});

test("sessionLifecycleSchema accepts the session lifecycle states", () => {
  for (const state of ["draft", "active", "review", "completed", "archived"]) {
    assert.equal(sessionLifecycleSchema.parse(state), state);
  }
});

test("sessionLifecycleSchema rejects unknown lifecycle states", () => {
  assert.equal(sessionLifecycleSchema.safeParse("paused").success, false);
  assert.equal(sessionLifecycleSchema.safeParse("done").success, false);
});

test("indexHitSchema accepts an index hit", () => {
  assert.equal(indexHitSchema.parse(indexHit).id, "h1");
});

test("indexHitSchema rejects escaping paths, bad hashes, and oversized excerpts", () => {
  assert.equal(indexHitSchema.safeParse({ ...indexHit, path: "../outside.ts" }).success, false);
  assert.equal(indexHitSchema.safeParse({ ...indexHit, contentHash: "ABC" }).success, false);
  assert.equal(indexHitSchema.safeParse({ ...indexHit, excerpt: "x".repeat(2001) }).success, false);
});

test("contextManifestSchema accepts a context manifest", () => {
  assert.equal(
    contextManifestSchema.parse({ entries: [contextEntry], approxBytes: 128 }).entries.length,
    1,
  );
});

test("contextManifestSchema rejects unknown categories and absolute paths", () => {
  assert.equal(
    contextManifestSchema.safeParse({
      entries: [{ ...contextEntry, category: "source" }],
      approxBytes: 1,
    }).success,
    false,
  );
  assert.equal(
    contextManifestSchema.safeParse({
      entries: [{ ...contextEntry, path: "/abs" }],
      approxBytes: 1,
    }).success,
    false,
  );
});

test("snapshotMetadataSchema accepts snapshot metadata", () => {
  assert.equal(snapshotMetadataSchema.parse(snapshotMetadata).state, "published");
});

test("snapshotMetadataSchema rejects unknown states and short commits", () => {
  assert.equal(
    snapshotMetadataSchema.safeParse({ ...snapshotMetadata, state: "synced" }).success,
    false,
  );
  assert.equal(
    snapshotMetadataSchema.safeParse({ ...snapshotMetadata, baseCommit: "deadbeef" }).success,
    false,
  );
});

test("a stored snapshot carries the evidence its transitions left behind", () => {
  // The three facts the read used to drop. A published snapshot has none of
  // them, and that is `null`, not absent: the server always knows the answer.
  const published = snapshotMetadataSchema.safeParse({
    ...snapshotMetadata,
    state: "published",
    reviewedBy: null,
    appliedLaneId: null,
    appliedResult: null,
  });
  assert.equal(published.success, true);

  // A reviewed row names its reviewer; an applied row names the lane it landed
  // in and what the merge did. `applied_lane_id` is the only way a surface can
  // tell "applied to my lane" from "applied to someone else's".
  const applied = snapshotMetadataSchema.safeParse({
    ...snapshotMetadata,
    state: "applied",
    reviewedBy: UUID,
    appliedLaneId: UUID,
    appliedResult: "ok",
  });
  assert.equal(applied.success, true);

  // The evidence is required, not optional: a snapshot that omits it is a
  // snapshot whose reader cannot answer the question this field exists for.
  const { appliedResult: _dropped, ...withoutEvidence } = {
    ...snapshotMetadata,
    state: "applied" as const,
    reviewedBy: UUID,
    appliedLaneId: UUID,
    appliedResult: "ok" as const,
  };
  assert.equal(snapshotMetadataSchema.safeParse(withoutEvidence).success, false);
});

test("isoTimestampSchema accepts UTC timestamps only", () => {
  assert.equal(isoTimestampSchema.parse("2026-10-19T10:00:00.000Z"), "2026-10-19T10:00:00.000Z");
  assert.equal(isoTimestampSchema.parse("2026-10-19T10:00:00Z"), "2026-10-19T10:00:00Z");
  assert.equal(isoTimestampSchema.safeParse("2026-10-19T10:00:00+02:00").success, false);
  assert.equal(isoTimestampSchema.safeParse("2026-10-19 10:00:00Z").success, false);
});

test("isoTimestampSchema rejects impossible instants", () => {
  assert.equal(isoTimestampSchema.safeParse("2026-13-45T99:99:99Z").success, false);
  assert.equal(isoTimestampSchema.safeParse("2026-02-30T10:00:00Z").success, false);
  assert.equal(isoTimestampSchema.safeParse("2026-10-19T24:00:00Z").success, false);
});

test("isoTimestampSchema accepts a real instant", () => {
  assert.equal(isoTimestampSchema.safeParse("2026-02-28T10:00:00Z").success, true);
  assert.equal(isoTimestampSchema.safeParse("2024-02-29T00:00:00Z").success, true);
});
