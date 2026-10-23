# Review package — Task 5 (MemPalace import/export)

No commits: the plan's Global Constraints forbid committing. Complete content of every file the task created or changed.

## git status (task-owned paths)
     M packages/contracts/src/capabilities.ts
     M packages/contracts/src/ids.ts
     M packages/contracts/src/index.ts
     M packages/contracts/test/capabilities.test.ts
     M packages/contracts/test/index.test.ts
    ?? packages/contracts/src/coordination.ts
    ?? packages/contracts/src/memory-events.ts
    ?? packages/contracts/src/memory.ts
    ?? packages/contracts/test/coordination.test.ts
    ?? packages/contracts/test/memory-events.test.ts
    ?? packages/contracts/test/memory.test.ts
    ?? packages/memory-core/

## FILE (created): packages/memory-core/src/import-mempalace.ts
```ts
import {
  MEMORY_SECRET_PATTERN,
  type MemoryEntityKind,
  type MemoryProposal,
  type MemoryScope,
  memoryCodeSchema,
  memoryEntityKindSchema,
  memoryRelationSchema,
} from "@codehaven/contracts";
import { deriveDeterministicId } from "./ids.ts";

export interface MemPalaceEntity {
  id: string;
  name: string;
  type?: string;
}

export interface MemPalaceTriple {
  subject: string;
  predicate: string;
  object: string;
  confidence?: number;
  validFrom?: string;
  validTo?: string;
  source?: string;
}

export interface MemPalaceDrawer {
  id: string;
  triples: readonly MemPalaceTriple[];
}

export type MemPalaceImportExclusionReason =
  | "unsupported_predicate"
  | "non_code_entity"
  | "invalid_temporal_range"
  | "invalid_confidence"
  | "workspace_id_required";

export interface MemPalaceImportExclusion {
  refId: string;
  reason: MemPalaceImportExclusionReason;
}

export interface MemPalaceImportResult {
  proposals: readonly MemoryProposal[];
  excluded: readonly MemPalaceImportExclusion[];
}

export interface MemPalaceImportOptions {
  scope?: MemoryScope;
  now?: () => string;
}

const DEFAULT_CONFIDENCE = 0.5;

/**
 * A MemPalace entity type is used as a memory entity kind only when it already
 * is one; anything else stays a generic memory entity rather than being guessed.
 */
const entityKind = (type: string | undefined): MemoryEntityKind => {
  const parsed = memoryEntityKindSchema.safeParse(type);
  return parsed.success ? parsed.data : "memory";
};

/** A reference id is a bounded pointer, never a carrier for free text. */
const isBoundedRefId = (value: string): boolean =>
  value.length > 0 && value.length <= 128 && !MEMORY_SECRET_PATTERN.test(value);

const isValidTemporalRange = (triple: MemPalaceTriple): boolean => {
  const from = triple.validFrom === undefined ? undefined : Date.parse(triple.validFrom);
  const to = triple.validTo === undefined ? undefined : Date.parse(triple.validTo);
  if (from !== undefined && Number.isNaN(from)) return false;
  if (to !== undefined && Number.isNaN(to)) return false;
  return from === undefined || to === undefined || to > from;
};

const collectTriples = (input: {
  drawers?: readonly MemPalaceDrawer[];
  triples: readonly MemPalaceTriple[];
}): { refId: string; triple: MemPalaceTriple }[] => {
  const entries: { refId: string; triple: MemPalaceTriple }[] = [];
  for (const drawer of input.drawers ?? []) {
    for (const triple of drawer.triples) entries.push({ refId: drawer.id, triple });
  }
  for (const [index, triple] of input.triples.entries()) {
    entries.push({ refId: triple.source ?? `triples:${index}`, triple });
  }
  return entries;
};

export const importMemPalace = (
  input: {
    entities?: readonly MemPalaceEntity[];
    triples: readonly MemPalaceTriple[];
    drawers?: readonly MemPalaceDrawer[];
  },
  options?: MemPalaceImportOptions,
): MemPalaceImportResult => {
  const capturedAt = (options?.now ?? (() => new Date().toISOString()))();
  const scope = options?.scope ?? "agent_private";
  const kindByEntityName = new Map(
    (input.entities ?? []).map((entity) => [entity.name, entityKind(entity.type)]),
  );

  const proposals: MemoryProposal[] = [];
  const excluded: MemPalaceImportExclusion[] = [];

  for (const { refId, triple } of collectTriples(input)) {
    const { subject, predicate, object } = triple;

    if (
      !memoryCodeSchema.safeParse(subject).success ||
      !memoryCodeSchema.safeParse(object).success
    ) {
      excluded.push({ refId, reason: "non_code_entity" });
      continue;
    }

    const relation = memoryRelationSchema.safeParse(predicate);
    if (!relation.success) {
      excluded.push({ refId, reason: "unsupported_predicate" });
      continue;
    }

    const confidence = triple.confidence ?? DEFAULT_CONFIDENCE;
    if (!(confidence >= 0 && confidence <= 1)) {
      excluded.push({ refId, reason: "invalid_confidence" });
      continue;
    }

    if (!isValidTemporalRange(triple)) {
      excluded.push({ refId, reason: "invalid_temporal_range" });
      continue;
    }

    // A shared scope needs a workspace the import does not have, so the caller
    // asking for one is told why nothing came back instead of guessing.
    if (scope === "workspace_shared" || scope === "session_shared") {
      excluded.push({ refId, reason: "workspace_id_required" });
      continue;
    }

    const sourceRefId = isBoundedRefId(refId)
      ? refId
      : `mempalace:${deriveDeterministicId(`ref|${refId}`)}`;

    proposals.push({
      schemaVersion: 1,
      scope,
      kind: "fact",
      statement: `${subject} ${relation.data} ${object}`,
      claims: [
        {
          subject: { kind: kindByEntityName.get(subject) ?? "memory", name: subject },
          predicate: relation.data,
          object,
        },
      ],
      anchors: [],
      sourceRefs: [{ kind: "mempalace_import", refId: sourceRefId, capturedAt }],
      ...(triple.validFrom === undefined ? {} : { validFrom: triple.validFrom }),
      ...(triple.validTo === undefined ? {} : { validTo: triple.validTo }),
      confidence,
      idempotencyKey: `mempalace:${deriveDeterministicId(
        `triple|${sourceRefId}|${subject}|${relation.data}|${object}`,
      )}`,
    });
  }

  return { proposals, excluded };
};
```

## FILE (created): packages/memory-core/src/export.ts
```ts
import type { MemoryClaim, MemoryItem, MemoryStatus } from "@codehaven/contracts";
import type { MemoryEntity } from "./graph-projector.ts";
import { deriveEntityId } from "./ids.ts";
import type { MemorySnapshot } from "./replay.ts";

export interface MemoryExport {
  schemaVersion: 1;
  exportedAt: string;
  workspaceId?: string;
  items: readonly MemoryItem[];
  claims: readonly MemoryClaim[];
  entities: readonly MemoryEntity[];
  excluded: readonly { memoryId: string; reason: string }[];
}

const EXPORTED_STATUSES: ReadonlySet<MemoryStatus> = new Set(["approved", "refreshed"]);

const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

const isExported = (item: MemoryItem): boolean => EXPORTED_STATUSES.has(item.status);

/** The entities one claim mentions: its subject, and its object as a ref or a bare code. */
const entityIdsOf = (claim: MemoryClaim): string[] => [
  deriveEntityId(claim.subject),
  // A bare object is projected as a resource entity; this mirrors graph-projector.
  typeof claim.object === "string"
    ? deriveEntityId({ kind: "resource", name: claim.object })
    : deriveEntityId(claim.object),
];

export const exportApprovedMemory = (
  snapshot: MemorySnapshot,
  options?: { now?: () => string; workspaceId?: string },
): MemoryExport => {
  const exportedAt = (options?.now ?? (() => new Date().toISOString()))();

  const items = snapshot.items.filter(isExported).sort((left, right) => compare(left.id, right.id));
  const exportedIds = new Set(items.map((item) => item.id));

  const claims = snapshot.claims
    .filter((claim) => exportedIds.has(claim.memoryId))
    .sort((left, right) => compare(left.id, right.id));

  const mentioned = new Set(claims.flatMap(entityIdsOf));
  const entities = snapshot.entities
    .filter((entity) => mentioned.has(entity.id))
    .sort((left, right) => compare(left.id, right.id));

  const excluded = snapshot.items
    .filter((item) => !isExported(item))
    .map((item) => ({ memoryId: item.id, reason: item.status }))
    .sort((left, right) => compare(left.memoryId, right.memoryId));

  return {
    schemaVersion: 1,
    exportedAt,
    ...(options?.workspaceId === undefined ? {} : { workspaceId: options.workspaceId }),
    items,
    claims,
    entities,
    excluded,
  };
};
```

## FILE (created): packages/memory-core/test/import-mempalace.test.ts
```ts
import assert from "node:assert/strict";
import test from "node:test";
import { type MemoryProposal, memoryProposalSchema } from "@codehaven/contracts";
import { importMemPalace, type MemPalaceImportResult } from "../src/import-mempalace.ts";

const NOW = "2026-10-22T10:00:00.000Z";
const now = (): string => NOW;

/**
 * Every returned proposal must be a legal proposal.
 *
 * The contracts schema is the acceptance bar for the import: it is what the
 * store will parse before it accepts anything this module produces.
 */
const parseAll = (result: MemPalaceImportResult): readonly MemoryProposal[] =>
  result.proposals.map((proposal) => memoryProposalSchema.parse(proposal));

test("a triple becomes a private proposal with preserved provenance", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "memory-fabric",
          confidence: 0.8,
          source: "drawer-007",
        },
      ],
    },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 1);
  assert.equal(result.excluded.length, 0);

  const proposal = proposals[0];
  assert.equal(proposal?.scope, "agent_private");
  assert.equal(proposal?.kind, "fact");
  assert.equal(proposal?.statement, "codehaven works_on memory-fabric");
  assert.equal(proposal?.confidence, 0.8);
  assert.deepEqual(proposal?.sourceRefs, [
    { kind: "mempalace_import", refId: "drawer-007", capturedAt: NOW },
  ]);
  assert.deepEqual(proposal?.claims, [
    {
      subject: { kind: "memory", name: "codehaven" },
      predicate: "works_on",
      object: "memory-fabric",
    },
  ]);
  assert.ok((proposal?.idempotencyKey.length ?? 0) > 0);
  assert.ok((proposal?.idempotencyKey.length ?? 0) <= 128);
});

test("drawer triples are imported before top-level triples", () => {
  const result = importMemPalace(
    {
      drawers: [
        {
          id: "drawer-a",
          triples: [{ subject: "drawer-subject", predicate: "mentions", object: "drawer-object" }],
        },
      ],
      triples: [
        {
          subject: "top-subject",
          predicate: "mentions",
          object: "top-object",
          source: "top-ref",
        },
      ],
    },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 2);
  assert.equal(proposals[0]?.claims[0]?.subject.name, "drawer-subject");
  assert.equal(proposals[0]?.sourceRefs[0]?.refId, "drawer-a");
  assert.equal(proposals[1]?.claims[0]?.subject.name, "top-subject");
  assert.equal(proposals[1]?.sourceRefs[0]?.refId, "top-ref");
});

test("the default import scope is agent private", () => {
  const result = importMemPalace(
    {
      triples: [
        { subject: "codehaven", predicate: "works_on", object: "memory-fabric" },
        { subject: "codehaven", predicate: "depends_on", object: "biome" },
      ],
    },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 2);
  for (const proposal of proposals) {
    assert.equal(proposal.scope, "agent_private");
    assert.equal(proposal.workspaceId, undefined);
  }
});

test("an unsupported predicate is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "likes",
          object: "biome",
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "unsupported_predicate" }]);
});

test("a non-code entity is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "Code Haven",
          predicate: "works_on",
          object: "biome",
          source: "triple-1",
        },
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "Biome Linter",
          source: "triple-2",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [
    { refId: "triple-1", reason: "non_code_entity" },
    { refId: "triple-2", reason: "non_code_entity" },
  ]);
});

test("an invalid temporal range is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "memory-fabric",
          validFrom: "2026-10-20T00:00:00.000Z",
          validTo: "2026-10-24T00:00:00.000Z",
        },
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "biome",
          validFrom: "2026-10-20T00:00:00.000Z",
          validTo: "2026-10-19T00:00:00.000Z",
          source: "triple-2",
        },
      ],
    },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0]?.claims[0]?.object, "memory-fabric");
  assert.equal(proposals[0]?.validFrom, "2026-10-20T00:00:00.000Z");
  assert.equal(proposals[0]?.validTo, "2026-10-24T00:00:00.000Z");
  assert.deepEqual(result.excluded, [{ refId: "triple-2", reason: "invalid_temporal_range" }]);
});

test("an invalid confidence is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "biome",
          confidence: 1.4,
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "invalid_confidence" }]);
});

test("the import never approves anything", () => {
  const result = importMemPalace(
    { triples: [{ subject: "codehaven", predicate: "works_on", object: "biome" }] },
    { now },
  );

  const proposals = parseAll(result);
  assert.equal(proposals.length, 1);
  assert.equal("status" in (proposals[0] as object), false);
  assert.equal(proposals[0]?.schemaVersion, 1);
});

test("the import never produces a workspace scope by default", () => {
  const defaults = importMemPalace(
    {
      triples: [
        { subject: "codehaven", predicate: "works_on", object: "biome", source: "triple-1" },
      ],
    },
    { now },
  );

  for (const proposal of parseAll(defaults)) {
    assert.equal(proposal.scope, "agent_private");
    assert.equal(proposal.workspaceId, undefined);
  }

  const shared = importMemPalace(
    {
      triples: [
        { subject: "codehaven", predicate: "works_on", object: "biome", source: "triple-1" },
      ],
    },
    { now, scope: "workspace_shared" },
  );

  assert.deepEqual(shared.proposals, []);
  assert.deepEqual(shared.excluded, [{ refId: "triple-1", reason: "workspace_id_required" }]);
});
```

## FILE (created): packages/memory-core/test/export.test.ts
```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  type MemoryActorRef,
  type MemoryClaim,
  type MemoryClaimId,
  type MemoryItem,
  type MemoryRelation,
  type MemoryStatus,
  memoryClaimSchema,
  memoryItemSchema,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import { exportApprovedMemory } from "../src/export.ts";
import { projectGraph } from "../src/graph-projector.ts";
import type { MemorySnapshot } from "../src/replay.ts";

const NOW = "2026-10-22T10:00:00.000Z";
const now = (): string => NOW;
const USER = "10000000-0000-4000-8000-000000000003" as UserId;
const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const APPROVED_MEMORY = "30000000-0000-4000-8000-000000000041" as MemoryItem["id"];
const REFRESHED_MEMORY = "30000000-0000-4000-8000-000000000042" as MemoryItem["id"];
const PROPOSED_MEMORY = "30000000-0000-4000-8000-000000000040" as MemoryItem["id"];

const author: MemoryActorRef = { actorId: USER, kind: "user", ownerUserId: USER };
const confirmedSource = { kind: "user_confirmed" as const, refId: "confirm-1", capturedAt: NOW };

const buildItem = (input: { id: MemoryItem["id"]; status: MemoryStatus }): MemoryItem => ({
  id: input.id,
  schemaVersion: 1,
  ...(input.status === "proposed" ? {} : { workspaceId: WORKSPACE }),
  scope: input.status === "proposed" ? "agent_private" : "workspace_shared",
  kind: "fact",
  statement: `the workspace lints with biome ${input.id.slice(-2)}`,
  status: input.status,
  confidence: 0.9,
  author,
  sourceRefs: input.status === "proposed" ? [] : [confirmedSource],
  anchors: [],
  createdAt: NOW,
  updatedAt: NOW,
});

const buildClaim = (input: {
  id: string;
  memoryId: MemoryItem["id"];
  subject: MemoryClaim["subject"];
  predicate: MemoryRelation;
  object: MemoryClaim["object"];
}): MemoryClaim => ({
  id: input.id as MemoryClaimId,
  memoryId: input.memoryId,
  subject: input.subject,
  predicate: input.predicate,
  object: input.object,
  confidence: 0.9,
  status: "active",
  sourceRefs: [confirmedSource],
});

const APPROVED_CLAIM = buildClaim({
  id: "40000000-0000-4000-8000-000000000041",
  memoryId: APPROVED_MEMORY,
  subject: { kind: "workspace", name: "codehaven" },
  predicate: "works_on",
  object: "biome",
});

const REFRESHED_CLAIM = buildClaim({
  id: "40000000-0000-4000-8000-000000000042",
  memoryId: REFRESHED_MEMORY,
  subject: { kind: "user", name: "stanley" },
  predicate: "owns",
  object: { kind: "workspace", name: "codehaven" },
});

const PROPOSED_CLAIM = buildClaim({
  id: "40000000-0000-4000-8000-000000000040",
  memoryId: PROPOSED_MEMORY,
  subject: { kind: "file", name: "draft.ts" },
  predicate: "mentions",
  object: "draftsecret",
});

const buildSnapshot = (): MemorySnapshot => {
  const items = [
    buildItem({ id: PROPOSED_MEMORY, status: "proposed" }),
    buildItem({ id: REFRESHED_MEMORY, status: "refreshed" }),
    buildItem({ id: APPROVED_MEMORY, status: "approved" }),
  ];
  const claims = [PROPOSED_CLAIM, REFRESHED_CLAIM, APPROVED_CLAIM];
  const graph = projectGraph(claims, items);
  return {
    items,
    claims,
    entities: graph.entities,
    edges: graph.edges,
    conflicts: [],
    lastEventSequence: 0,
  };
};

test("only approved and refreshed items are exported", () => {
  const result = exportApprovedMemory(buildSnapshot(), { now });

  assert.equal(result.schemaVersion, 1);
  assert.equal(result.exportedAt, NOW);
  assert.deepEqual(
    result.items.map((item) => item.id),
    [APPROVED_MEMORY, REFRESHED_MEMORY],
  );
});

test("a proposed item is exported as excluded with its status", () => {
  const result = exportApprovedMemory(buildSnapshot(), { now });

  assert.deepEqual(result.excluded, [{ memoryId: PROPOSED_MEMORY, reason: "proposed" }]);
});

test("the export carries the claims of the exported items", () => {
  const result = exportApprovedMemory(buildSnapshot(), { now });

  assert.deepEqual(
    result.claims.map((claim) => claim.id),
    [APPROVED_CLAIM.id, REFRESHED_CLAIM.id],
  );
  assert.equal(
    result.claims.every((claim) => result.items.some((item) => item.id === claim.memoryId)),
    true,
  );
});

test("the export lists the entities the exported claims mention", () => {
  const result = exportApprovedMemory(buildSnapshot(), { now });

  assert.deepEqual(
    result.entities.map((entity) => entity.name),
    ["biome", "codehaven", "stanley"],
  );
});

test("the export is deterministic for the same snapshot", () => {
  const first = exportApprovedMemory(buildSnapshot(), { now });
  const second = exportApprovedMemory(buildSnapshot(), { now });

  assert.equal(JSON.stringify(first), JSON.stringify(second));

  const ids = <T extends { id: string }>(values: readonly T[]): readonly string[] =>
    values.map((value) => value.id);
  assert.deepEqual(ids(first.items), [...ids(first.items)].sort());
  assert.deepEqual(ids(first.claims), [...ids(first.claims)].sort());
  assert.deepEqual(ids(first.entities), [...ids(first.entities)].sort());
});

test("the export carries no private transcript or credential", () => {
  const result = exportApprovedMemory(buildSnapshot(), { now });

  for (const item of result.items) {
    memoryItemSchema.parse(item);
    assert.equal("transcript" in item, false);
    assert.equal("prompt" in item, false);
  }
  for (const claim of result.claims) memoryClaimSchema.parse(claim);

  assert.doesNotMatch(
    JSON.stringify(result),
    /transcript|credential|api[_-]?key|BEGIN [A-Z ]*PRIVATE KEY/i,
  );
});
```

## CHANGED (contracts proposal schema) — diff of the additive change
