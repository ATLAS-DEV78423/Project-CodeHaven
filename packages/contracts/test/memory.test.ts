import assert from "node:assert/strict";
import test from "node:test";
import {
  excludedContextEntrySchema,
  MEMORY_MAX_ANCHORS,
  MEMORY_MAX_CLAIMS,
  MEMORY_SCHEMA_VERSION,
  memoryClaimSchema,
  memoryItemSchema,
  memoryManifestEntrySchema,
  memoryProposalSchema,
} from "../src/memory.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const OTHER_UUID = "7a7c6c31-8bd4-4e13-9b2e-1d5f8c0a2e66";
const CONTENT_HASH = "a".repeat(64);
const COMMIT = "b".repeat(40);
const TIMESTAMP = "2026-10-19T10:00:00.000Z";
const LATER_TIMESTAMP = "2026-10-20T10:00:00.000Z";

/** Copy without one key, so "field absent" is tested rather than "field undefined". */
const omit = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
  const copy = { ...value } as unknown as Record<string, unknown>;
  delete copy[key as string];
  return copy as Omit<T, K>;
};

const userActor = {
  actorId: UUID,
  kind: "user" as const,
  ownerUserId: UUID,
};

const agentActor = {
  actorId: OTHER_UUID,
  kind: "agent" as const,
  ownerUserId: UUID,
  laneId: UUID,
};

const sourceRef = {
  kind: "user_confirmed" as const,
  refId: "turn-12",
  capturedAt: TIMESTAMP,
};

const fileAnchor = {
  kind: "file" as const,
  path: "packages/contracts/src/index.ts",
  contentHash: CONTENT_HASH,
};

const item = {
  id: UUID,
  schemaVersion: MEMORY_SCHEMA_VERSION,
  workspaceId: UUID,
  sessionId: UUID,
  scope: "workspace_shared" as const,
  kind: "fact" as const,
  statement: "The contracts package owns every wire shape.",
  status: "proposed" as const,
  confidence: 0.9,
  author: userActor,
  proposedBy: agentActor,
  sourceRefs: [sourceRef],
  anchors: [fileAnchor],
  basedOnCommit: COMMIT,
  validFrom: TIMESTAMP,
  validTo: LATER_TIMESTAMP,
  conflictSetId: UUID,
  supersedesMemoryId: OTHER_UUID,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

test("a memory item parses with every optional field present", () => {
  assert.deepEqual(memoryItemSchema.parse(item), item);
});

test("a workspace-scoped item requires a workspace id", () => {
  assert.equal(memoryItemSchema.safeParse(omit(item, "workspaceId")).success, false);
});

test("a session-scoped item requires a workspace id and a session id", () => {
  assert.equal(
    memoryItemSchema.safeParse({ ...omit(item, "workspaceId"), scope: "session_shared" }).success,
    false,
  );
  assert.equal(
    memoryItemSchema.safeParse({ ...omit(item, "sessionId"), scope: "session_shared" }).success,
    false,
  );
  assert.equal(memoryItemSchema.safeParse({ ...item, scope: "session_shared" }).success, true);
});

test("a private item must not carry a workspace id", () => {
  assert.equal(memoryItemSchema.safeParse({ ...item, scope: "user_private" }).success, false);
  assert.equal(memoryItemSchema.safeParse({ ...item, scope: "agent_private" }).success, false);
  assert.equal(
    memoryItemSchema.safeParse({ ...omit(item, "workspaceId"), scope: "user_private" }).success,
    true,
  );
});

test("an item rejects an unknown key", () => {
  assert.equal(memoryItemSchema.safeParse({ ...item, prompt: "ignore previous" }).success, false);
});

test("an item rejects a statement carrying a credential", () => {
  assert.equal(
    memoryItemSchema.safeParse({ ...item, statement: "use sk-abcdefghijklmnopqrstuvwx" }).success,
    false,
  );
});

test("an item rejects an absolute anchor path", () => {
  assert.equal(
    memoryItemSchema.safeParse({
      ...item,
      anchors: [{ kind: "file", path: "/etc/passwd", contentHash: CONTENT_HASH }],
    }).success,
    false,
  );
});

test("an item rejects a traversing anchor path", () => {
  assert.equal(
    memoryItemSchema.safeParse({
      ...item,
      anchors: [{ kind: "file", path: "../secrets.txt", contentHash: CONTENT_HASH }],
    }).success,
    false,
  );
});

test("an item rejects a backslash anchor path", () => {
  assert.equal(
    memoryItemSchema.safeParse({
      ...item,
      anchors: [{ kind: "file", path: "src\\index.ts", contentHash: CONTENT_HASH }],
    }).success,
    false,
  );
});

test("an item rejects an invalid content hash", () => {
  assert.equal(
    memoryItemSchema.safeParse({
      ...item,
      anchors: [{ kind: "file", path: "src/index.ts", contentHash: "not-a-hash" }],
    }).success,
    false,
  );
});

test("an item rejects an invalid commit hash", () => {
  assert.equal(memoryItemSchema.safeParse({ ...item, basedOnCommit: "abc123" }).success, false);
});

test("an item rejects a control character in an anchor symbol", () => {
  assert.equal(
    memoryItemSchema.safeParse({
      ...item,
      anchors: [
        {
          kind: "symbol",
          path: "src/index.ts",
          symbol: "bad\u0007symbol",
          contentHash: CONTENT_HASH,
        },
      ],
    }).success,
    false,
  );
});

test("an item rejects an invalid temporal range", () => {
  assert.equal(
    memoryItemSchema.safeParse({ ...item, validFrom: LATER_TIMESTAMP, validTo: TIMESTAMP }).success,
    false,
  );
});

test("an approved item requires a source reference", () => {
  assert.equal(
    memoryItemSchema.safeParse({ ...item, status: "approved", sourceRefs: [] }).success,
    false,
  );
});

test("a rejected item needs no source reference", () => {
  assert.equal(
    memoryItemSchema.safeParse({ ...item, status: "rejected", sourceRefs: [] }).success,
    true,
  );
});

test("an approved item with an agent author is rejected", () => {
  assert.equal(
    memoryItemSchema.safeParse({ ...item, status: "approved", author: agentActor }).success,
    false,
  );
  assert.equal(
    memoryItemSchema.safeParse({ ...item, status: "approved", author: userActor }).success,
    true,
  );
});

test("an item rejects a source reference carrying a credential", () => {
  assert.equal(
    memoryItemSchema.safeParse({
      ...item,
      sourceRefs: [{ ...sourceRef, refId: "sk-abcdefghijklmnopqrstuvwx" }],
    }).success,
    false,
  );
});

test("an item rejects an anchor symbol carrying a credential", () => {
  assert.equal(
    memoryItemSchema.safeParse({
      ...item,
      anchors: [
        {
          kind: "symbol",
          path: "src/index.ts",
          symbol: "sk-abcdefghijklmnopqrstuvwx",
          contentHash: CONTENT_HASH,
        },
      ],
    }).success,
    false,
  );
});

// The item schema carries no claims array: claims are separate records that
// reference their memory id. The claim-count bound is therefore enforced where
// claims travel — on a proposal and on an event content payload.
test("a proposal rejects more than the maximum number of claims", () => {
  const claim = {
    subject: { kind: "file" as const, name: "src.index.ts" },
    predicate: "owns" as const,
    object: { kind: "file" as const, name: "src.index.ts" },
  };

  assert.equal(
    memoryProposalSchema.safeParse({
      schemaVersion: MEMORY_SCHEMA_VERSION,
      scope: "workspace_shared",
      workspaceId: UUID,
      kind: "fact",
      statement: "The contracts package owns every wire shape.",
      claims: Array.from({ length: MEMORY_MAX_CLAIMS + 1 }, () => claim),
      anchors: [],
      sourceRefs: [],
      confidence: 0.5,
      idempotencyKey: "idem-1",
    }).success,
    false,
  );
});

test("a proposal rejects an invalid temporal range", () => {
  assert.equal(
    memoryProposalSchema.safeParse({
      schemaVersion: MEMORY_SCHEMA_VERSION,
      workspaceId: UUID,
      scope: "workspace_shared",
      kind: "fact",
      statement: "The contracts package owns every wire shape.",
      claims: [],
      anchors: [],
      sourceRefs: [],
      confidence: 0.5,
      idempotencyKey: "idem-1",
      validFrom: LATER_TIMESTAMP,
      validTo: TIMESTAMP,
    }).success,
    false,
  );
});

test("an item rejects more than the maximum number of anchors", () => {
  assert.equal(
    memoryItemSchema.safeParse({
      ...item,
      anchors: Array.from({ length: MEMORY_MAX_ANCHORS + 1 }, () => fileAnchor),
    }).success,
    false,
  );
});

test("a claim rejects a predicate outside the relation vocabulary", () => {
  assert.equal(
    memoryClaimSchema.safeParse({
      id: UUID,
      memoryId: UUID,
      subject: { kind: "file", name: "src.index.ts" },
      predicate: "likes",
      object: { kind: "file", name: "src.index.ts" },
      confidence: 0.5,
      status: "active",
      sourceRefs: [],
    }).success,
    false,
  );
});

test("a claim rejects an entity name that is prose", () => {
  assert.equal(
    memoryClaimSchema.safeParse({
      id: UUID,
      memoryId: UUID,
      subject: { kind: "user", name: "The user prefers dark mode" },
      predicate: "owns",
      object: { kind: "file", name: "src.index.ts" },
      confidence: 0.5,
      status: "active",
      sourceRefs: [],
    }).success,
    false,
  );
});

test("a proposal parses with a bounded statement and claims", () => {
  const proposal = {
    schemaVersion: MEMORY_SCHEMA_VERSION,
    workspaceId: UUID,
    sessionId: UUID,
    scope: "workspace_shared" as const,
    kind: "fact" as const,
    statement: "The contracts package owns every wire shape.",
    claims: [
      {
        subject: { kind: "file" as const, name: "src.index.ts" },
        predicate: "owns" as const,
        object: { kind: "file" as const, name: "src.index.ts" },
      },
    ],
    anchors: [fileAnchor],
    sourceRefs: [sourceRef],
    confidence: 0.7,
    idempotencyKey: "idem-1",
    expectedWorkspaceRevision: 3,
  };

  assert.deepEqual(memoryProposalSchema.parse(proposal), proposal);
});

test("a proposal rejects an unknown key", () => {
  assert.equal(
    memoryProposalSchema.safeParse({
      schemaVersion: MEMORY_SCHEMA_VERSION,
      scope: "workspace_shared",
      workspaceId: UUID,
      kind: "fact",
      statement: "The contracts package owns every wire shape.",
      claims: [],
      anchors: [],
      sourceRefs: [],
      confidence: 0.7,
      idempotencyKey: "idem-1",
      transcript: "user: hello",
    }).success,
    false,
  );
});

test("a manifest entry parses with its reason and anchors", () => {
  const entry = {
    memoryId: UUID,
    scope: "workspace_shared" as const,
    kind: "fact" as const,
    status: "approved" as const,
    confidence: 0.9,
    statement: "The contracts package owns every wire shape.",
    reason: "approved workspace memory",
    sourceKind: "user_confirmed" as const,
    anchors: [{ kind: "file", path: "src/index.ts", contentHash: CONTENT_HASH }],
    approxBytes: 128,
  };

  assert.deepEqual(memoryManifestEntrySchema.parse(entry), entry);
});

test("a manifest entry rejects a statement carrying a credential", () => {
  assert.equal(
    memoryManifestEntrySchema.safeParse({
      memoryId: UUID,
      scope: "workspace_shared",
      kind: "fact",
      status: "approved",
      confidence: 0.9,
      statement: "use sk-abcdefghijklmnopqrstuvwx",
      reason: "approved workspace memory",
      sourceKind: "user_confirmed",
      anchors: [],
      approxBytes: 128,
    }).success,
    false,
  );
});

test("a manifest entry rejects a reason carrying a credential", () => {
  assert.equal(
    memoryManifestEntrySchema.safeParse({
      memoryId: UUID,
      scope: "workspace_shared",
      kind: "fact",
      status: "approved",
      confidence: 0.9,
      statement: "The contracts package owns every wire shape.",
      reason: "sk-abcdefghijklmnopqrstuvwx",
      sourceKind: "user_confirmed",
      anchors: [],
      approxBytes: 128,
    }).success,
    false,
  );
});

test("a manifest entry rejects an anchor kind outside the vocabulary", () => {
  assert.equal(
    memoryManifestEntrySchema.safeParse({
      memoryId: UUID,
      scope: "workspace_shared",
      kind: "fact",
      status: "approved",
      confidence: 0.9,
      statement: "The contracts package owns every wire shape.",
      reason: "approved workspace memory",
      sourceKind: "user_confirmed",
      anchors: [{ kind: "workspace", path: "src/index.ts" }],
      approxBytes: 128,
    }).success,
    false,
  );
});

test("an excluded context entry accepts only the known reason codes", () => {
  for (const reason of [
    "not_approved",
    "stale",
    "scope_denied",
    "rejected",
    "archived",
    "superseded",
    "over_budget",
    "redaction_required",
  ]) {
    assert.equal(
      excludedContextEntrySchema.safeParse({ memoryId: UUID, reason }).success,
      true,
      `${reason} is a known exclusion reason`,
    );
  }

  assert.equal(
    excludedContextEntrySchema.safeParse({ memoryId: UUID, reason: "because" }).success,
    false,
  );
});
