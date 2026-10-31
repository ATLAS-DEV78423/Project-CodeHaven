import assert from "node:assert/strict";
import test from "node:test";
import type { z } from "zod";
import {
  agentCapabilitiesSchema,
  agentCapabilityManifestSchema,
  agentEventSchema,
} from "../src/capabilities.ts";
import { errorEnvelopeSchema } from "../src/errors.ts";
import { durableEventSchema, eventCursorSchema } from "../src/events.ts";
import { workspaceIdentitySchema } from "../src/ids.ts";
import { contextManifestSchema, indexHitSchema, snapshotMetadataSchema } from "../src/schemas.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const CONTENT_HASH = "a".repeat(64);
const COMMIT = "b".repeat(40);

const capabilities = {
  structuredEvents: true,
  approvals: true,
  cancellation: true,
  resume: false,
  hooks: false,
  modelSelection: true,
  transcriptExport: false,
  localOnly: true,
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

const cases: { name: string; schema: z.ZodType; valid: unknown; invalid: unknown }[] = [
  {
    name: "workspaceIdentitySchema",
    schema: workspaceIdentitySchema,
    valid: { workspaceId: UUID, repositoryRoot: "/home/dev/repo" },
    invalid: { workspaceId: UUID, repositoryRoot: "/home/dev/repo", extra: true },
  },
  {
    name: "indexHitSchema",
    schema: indexHitSchema,
    valid: {
      id: "h1",
      path: "src/index.ts",
      startLine: 1,
      endLine: 12,
      contentHash: CONTENT_HASH,
      reason: "fts",
      excerpt: "export const x = 1;",
    },
    invalid: {
      id: "h1",
      path: "src/index.ts",
      startLine: 1,
      endLine: 12,
      contentHash: CONTENT_HASH,
      reason: "fts",
      excerpt: "export const x = 1;",
      extra: true,
    },
  },
  {
    name: "contextManifestSchema",
    schema: contextManifestSchema,
    valid: { entries: [contextEntry], approxBytes: 128 },
    invalid: { entries: [contextEntry], approxBytes: 128, extra: true },
  },
  {
    name: "contextManifestSchema.entries[]",
    schema: contextManifestSchema,
    valid: { entries: [contextEntry], approxBytes: 128 },
    invalid: { entries: [{ ...contextEntry, extra: true }], approxBytes: 128 },
  },
  {
    name: "snapshotMetadataSchema",
    schema: snapshotMetadataSchema,
    valid: {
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
    },
    invalid: {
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
      extra: true,
    },
  },
  {
    name: "durableEventSchema",
    schema: durableEventSchema,
    valid: {
      eventId: UUID,
      workspaceId: UUID,
      sessionId: UUID,
      sequence: 42,
      type: "snapshot.published",
      schemaVersion: 1,
      actorId: UUID,
      occurredAt: "2026-10-19T10:00:00.000Z",
      payload: { ref: "refs/cosession/x" },
    },
    invalid: {
      eventId: UUID,
      workspaceId: UUID,
      sessionId: UUID,
      sequence: 42,
      type: "snapshot.published",
      schemaVersion: 1,
      actorId: UUID,
      occurredAt: "2026-10-19T10:00:00.000Z",
      payload: { ref: "refs/cosession/x" },
      extra: true,
    },
  },
  {
    name: "eventCursorSchema",
    schema: eventCursorSchema,
    valid: { workspaceId: UUID, lastSequence: 41 },
    invalid: { workspaceId: UUID, lastSequence: 41, extra: true },
  },
  {
    name: "errorEnvelopeSchema",
    schema: errorEnvelopeSchema,
    valid: { code: "forbidden", message: "not a member of this workspace" },
    invalid: { code: "forbidden", message: "not a member of this workspace", extra: true },
  },
  {
    name: "agentCapabilitiesSchema",
    schema: agentCapabilitiesSchema,
    valid: capabilities,
    invalid: { ...capabilities, extra: true },
  },
  {
    name: "agentCapabilityManifestSchema",
    schema: agentCapabilityManifestSchema,
    valid: {
      providerId: "opencode",
      providerVersion: "1.2.3",
      capabilities,
      detectedAt: "2026-10-19T10:00:00.000Z",
    },
    invalid: {
      providerId: "opencode",
      providerVersion: "1.2.3",
      capabilities,
      detectedAt: "2026-10-19T10:00:00.000Z",
      extra: true,
    },
  },
  {
    name: "agentEventSchema",
    schema: agentEventSchema,
    valid: {
      type: "files_changed",
      agentState: "running",
      occurredAt: "2026-10-19T10:00:00.000Z",
      changedPaths: ["src/index.ts"],
    },
    invalid: {
      type: "files_changed",
      agentState: "running",
      occurredAt: "2026-10-19T10:00:00.000Z",
      changedPaths: ["src/index.ts"],
      extra: true,
    },
  },
];

test("every strict object schema rejects an undeclared key", () => {
  for (const { name, schema, valid, invalid } of cases) {
    assert.equal(schema.safeParse(valid).success, true, `${name} rejects its own valid shape`);
    assert.equal(schema.safeParse(invalid).success, false, `${name} accepts an undeclared key`);
  }
});
