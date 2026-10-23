# Fix-round 1 package — Task 5 (import/export + contracts)

No commits (plan forbids). Complete current content of every file touched by the fix round.

## FILE: packages/memory-core/src/import-mempalace.ts
```ts
import {
  isoTimestampSchema,
  MEMORY_SECRET_PATTERN,
  type MemoryEntityKind,
  type MemoryProposal,
  type MemoryScope,
  memoryCodeSchema,
  memoryEntityKindSchema,
  memoryProposalSchema,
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
  | "credential_shaped"
  | "invalid_temporal_range"
  | "invalid_confidence"
  | "workspace_id_required"
  | "invalid_proposal";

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
  const from =
    triple.validFrom === undefined ? undefined : isoTimestampSchema.safeParse(triple.validFrom);
  const to =
    triple.validTo === undefined ? undefined : isoTimestampSchema.safeParse(triple.validTo);
  if (from !== undefined && !from.success) return false;
  if (to !== undefined && !to.success) return false;
  return from === undefined || to === undefined || Date.parse(to.data) > Date.parse(from.data);
};

/** A triple with no source id is identified by its content, so reordering cannot change it. */
const contentRefId = (triple: MemPalaceTriple): string =>
  `mempalace:${deriveDeterministicId(
    `ref|${[triple.subject, triple.predicate, triple.object].join("|")}`,
  )}`;

const collectTriples = (input: {
  drawers?: readonly MemPalaceDrawer[];
  triples: readonly MemPalaceTriple[];
}): { refId: string; triple: MemPalaceTriple }[] => {
  const entries: { refId: string; triple: MemPalaceTriple }[] = [];
  for (const drawer of input.drawers ?? []) {
    for (const triple of drawer.triples) entries.push({ refId: drawer.id, triple });
  }
  for (const triple of input.triples) {
    entries.push({ refId: triple.source ?? contentRefId(triple), triple });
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

  for (const entry of collectTriples(input)) {
    const refId = isBoundedRefId(entry.refId)
      ? entry.refId
      : `mempalace:${deriveDeterministicId(`ref|${entry.refId}`)}`;
    const { triple } = entry;
    const { subject, predicate, object } = triple;

    if (
      !memoryCodeSchema.safeParse(subject).success ||
      !memoryCodeSchema.safeParse(object).success
    ) {
      excluded.push({ refId, reason: "non_code_entity" });
      continue;
    }

    // A code can be credential-shaped: that is still a secret leaving the process.
    if (MEMORY_SECRET_PATTERN.test(subject) || MEMORY_SECRET_PATTERN.test(object)) {
      excluded.push({ refId, reason: "credential_shaped" });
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

    const proposal: MemoryProposal = {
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
      sourceRefs: [{ kind: "mempalace_import", refId, capturedAt }],
      ...(triple.validFrom === undefined ? {} : { validFrom: triple.validFrom }),
      ...(triple.validTo === undefined ? {} : { validTo: triple.validTo }),
      confidence,
      idempotencyKey: `mempalace:${deriveDeterministicId(
        `triple|${refId}|${subject}|${relation.data}|${object}`,
      )}`,
    };

    // Backstop: no record leaves this function that the contract would refuse.
    const parsed = memoryProposalSchema.safeParse(proposal);
    if (!parsed.success) {
      excluded.push({ refId, reason: "invalid_proposal" });
      continue;
    }
    proposals.push(parsed.data);
  }

  return { proposals, excluded };
};
```

## FILE: packages/memory-core/src/export.ts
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
    // A snapshot is always one workspace's replay, so the id is a label, not a filter.
    ...(options?.workspaceId === undefined ? {} : { workspaceId: options.workspaceId }),
    items,
    claims,
    entities,
    excluded,
  };
};
```

## FILE: packages/memory-core/test/import-mempalace.test.ts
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
      entities: [{ id: "entity-1", name: "codehaven", type: "workspace" }],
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
      subject: { kind: "workspace", name: "codehaven" },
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
    assert.equal(proposal.confidence, 0.5);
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

  const portable = importMemPalace(
    {
      triples: [
        { subject: "codehaven", predicate: "works_on", object: "biome", source: "triple-1" },
      ],
    },
    { now, scope: "portable_user" },
  );

  assert.equal(portable.proposals.length, 1);
  for (const proposal of parseAll(portable)) assert.equal(proposal.scope, "portable_user");
});

test("a non-ISO timestamp is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "biome",
          validFrom: "2026-10-20",
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "invalid_temporal_range" }]);
});

test("an impossible calendar instant is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "biome",
          validFrom: "2026-02-30T10:00:00.000Z",
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "invalid_temporal_range" }]);
});

test("a credential-shaped entity name is excluded", () => {
  const result = importMemPalace(
    {
      triples: [
        {
          subject: "sk-abcdefghijklmnopqrstuvwx",
          predicate: "works_on",
          object: "biome",
          source: "triple-1",
        },
      ],
    },
    { now },
  );

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.excluded, [{ refId: "triple-1", reason: "credential_shaped" }]);
});

test("the import never returns a proposal its own contract rejects", () => {
  const result = importMemPalace(
    {
      entities: [{ id: "entity-1", name: "codehaven", type: "workspace" }],
      triples: [
        {
          subject: "codehaven",
          predicate: "works_on",
          object: "memory-fabric",
          confidence: 0.7,
          validFrom: "2026-10-20T00:00:00.000Z",
          validTo: "2026-10-24T00:00:00.000Z",
          source: "triple-1",
        },
        { subject: "codehaven", predicate: "depends_on", object: "biome" },
        { subject: "sk-abcdefghijklmnopqrstuvwx", predicate: "works_on", object: "biome" },
      ],
    },
    { now },
  );

  assert.ok(result.proposals.length > 0);
  for (const proposal of result.proposals) {
    assert.equal(memoryProposalSchema.safeParse(proposal).success, true);
  }
});
```

## FILE: packages/memory-core/test/export.test.ts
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

## FILE: packages/contracts/src/memory.ts
```ts
import { z } from "zod";
import { providerIdSchema } from "./capabilities.ts";
import {
  agentIdSchema,
  deviceIdSchema,
  hasControlCharacter,
  laneIdSchema,
  repoRelativePathSchema,
  sessionIdSchema,
  systemActorIdSchema,
  userIdSchema,
  uuidSchema,
  workspaceIdSchema,
} from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

export const MEMORY_SCHEMA_VERSION = 1 as const;

/**
 * The statement is the only free-text channel in a memory record.
 *
 * It is bounded because a memory is read by other agents and other sessions:
 * an unbounded statement is a place for a transcript to hide.
 */
export const MEMORY_STATEMENT_MAX_LENGTH = 2000;

export const MEMORY_MAX_CLAIMS = 32;
export const MEMORY_MAX_SOURCE_REFS = 16;
export const MEMORY_MAX_ANCHORS = 32;
export const MEMORY_ENTITY_NAME_MAX_LENGTH = 256;

/**
 * Credentials must never ride along in a memory payload.
 *
 * The pattern is a backstop for the shapes a leaked key usually takes, not a
 * substitute for never writing a secret into a statement.
 */
export const MEMORY_SECRET_PATTERN =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{16,}|pk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[bprsa]-[A-Za-z0-9-]{16,}|xoxe-[A-Za-z0-9-]{16,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._~+/=-]{20,}/i;

export const memoryScopeSchema = z.enum([
  "agent_private",
  "user_private",
  "session_shared",
  "workspace_shared",
  "portable_user",
]);

export const memoryKindSchema = z.enum([
  "fact",
  "decision",
  "constraint",
  "preference",
  "handoff",
  "lesson",
  "episode",
]);

export const memoryStatusSchema = z.enum([
  "proposed",
  "approved",
  "possibly_stale",
  "stale",
  "refreshed",
  "superseded",
  "rejected",
  "archived",
]);

export const memoryActorKindSchema = z.enum(["user", "agent", "agent_instance", "system"]);

export const memorySourceKindSchema = z.enum([
  "user_confirmed",
  "agent_proposal",
  "session_event",
  "commit",
  "test_result",
  "handoff",
  "explicit_share",
  "mempalace_import",
]);

export const memoryEntityKindSchema = z.enum([
  "user",
  "agent",
  "agent_run",
  "device",
  "lane",
  "workspace",
  "session",
  "task",
  "file",
  "directory",
  "symbol",
  "commit",
  "decision",
  "memory",
  "evidence",
  "provider",
  "test",
  "handoff",
  "resource",
]);

/**
 * The relation vocabulary is closed on purpose.
 *
 * A predicate that is not in this list is not normalized into one: prose that
 * becomes a graph edge silently turns a guess into a fact.
 */
export const memoryRelationSchema = z.enum([
  "owns",
  "runs",
  "participates_in",
  "works_on",
  "proposed",
  "approved_by",
  "derived_from",
  "anchored_to",
  "mentions",
  "modified",
  "depends_on",
  "blocked_by",
  "supersedes",
  "validated_by",
  "stale_when",
  "concerns",
  "conflicts_with",
]);

export const memoryIdSchema = uuidSchema.brand<"MemoryId">();
export const memoryClaimIdSchema = uuidSchema.brand<"MemoryClaimId">();
export const memoryEntityIdSchema = uuidSchema.brand<"MemoryEntityId">();
export const conflictSetIdSchema = uuidSchema.brand<"ConflictSetId">();

const MEMORY_CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;
const MEMORY_COMMIT_PATTERN = /^[0-9a-f]{40}$/;

/**
 * The secret screen.
 *
 * Every free-text field that can reach a shared event payload or a manifest
 * entry passes through it: a credential-shaped value is a validation error,
 * not a warning, because the payload outlives the session that wrote it.
 */
const carriesNoSecret = (value: string): boolean => !MEMORY_SECRET_PATTERN.test(value);

/**
 * A code, never prose.
 *
 * Entity names and claim objects reach the durable event log and the shared
 * manifest, so they are kept code-shaped: that is what stops a sentence from
 * travelling in a field that reads like a name.
 */
export const memoryCodeSchema = z
  .string()
  .min(1)
  .max(MEMORY_ENTITY_NAME_MAX_LENGTH)
  .regex(/^[a-z0-9][a-z0-9._:-]*$/, "must be a lowercase code, not free text");

const memorySymbolSchema = z
  .string()
  .min(1)
  .max(MEMORY_ENTITY_NAME_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value), "must not contain control characters")
  .refine(carriesNoSecret, "must not carry a credential");

/** The one free-text field of a memory, bounded and screened for secrets. */
export const memoryStatementSchema = z
  .string()
  .min(1)
  .max(MEMORY_STATEMENT_MAX_LENGTH)
  .refine(carriesNoSecret, "must not carry a credential");

/** A reference id: an opaque pointer into a log, never a credential. */
const memoryRefIdSchema = z
  .string()
  .min(1)
  .max(128)
  .refine(carriesNoSecret, "must not carry a credential");

/** A reason a memory was included or excluded: a code in prose form, screened. */
const memoryReasonSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(carriesNoSecret, "must not carry a credential");

/**
 * Who produced a memory.
 *
 * The kind and the owner are separate on purpose: an agent proposal records
 * both the agent that proposed it and the user who owns it, because approval
 * authority follows the user, never the agent's self-reported identity.
 */
export const memoryActorRefSchema = z
  .strictObject({
    actorId: z.union([userIdSchema, agentIdSchema, systemActorIdSchema]),
    kind: memoryActorKindSchema,
    ownerUserId: userIdSchema.optional(),
    deviceId: deviceIdSchema.optional(),
    laneId: laneIdSchema.optional(),
    providerId: providerIdSchema.optional(),
  })
  .superRefine((actor, context) => {
    if (actor.kind === "user" && actor.ownerUserId === undefined) {
      context.addIssue({
        code: "custom",
        path: ["ownerUserId"],
        message: "a user actor must name its owning user",
      });
    }

    if (actor.kind === "agent" || actor.kind === "agent_instance") {
      if (actor.ownerUserId === undefined) {
        context.addIssue({
          code: "custom",
          path: ["ownerUserId"],
          message: "an agent actor must name its owning user",
        });
      }
      if (actor.laneId === undefined) {
        context.addIssue({
          code: "custom",
          path: ["laneId"],
          message: "an agent actor must name its lane",
        });
      }
    }
  });

/**
 * Where a memory came from.
 *
 * The reference is a pointer, not a payload: a ref id and a content hash never
 * carry the source text itself.
 */
export const memorySourceRefSchema = z.strictObject({
  kind: memorySourceKindSchema,
  refId: memoryRefIdSchema,
  contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN).optional(),
  capturedAt: isoTimestampSchema,
});

/**
 * The kinds an anchor can have.
 *
 * The vocabulary is closed so a manifest cannot carry an anchor kind nobody
 * defined; the anchor union below uses the same five kinds.
 */
export const memoryAnchorKindSchema = z.enum(["file", "symbol", "commit", "test", "session"]);

/**
 * An anchor identifies evidence without carrying it.
 *
 * A file or symbol anchor needs a content hash so the local resolver can
 * detect drift; a commit anchor names the commit it was read at.
 */
export const memoryAnchorSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("file"),
    path: repoRelativePathSchema,
    contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN),
  }),
  z.strictObject({
    kind: z.literal("symbol"),
    path: repoRelativePathSchema,
    symbol: memorySymbolSchema,
    contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN),
  }),
  z.strictObject({
    kind: z.literal("commit"),
    commit: z.string().regex(MEMORY_COMMIT_PATTERN),
  }),
  z.strictObject({
    kind: z.literal("test"),
    testId: z.string().min(1).max(128),
    resultCode: z.enum(["passed", "failed", "skipped"]),
  }),
  z.strictObject({
    kind: z.literal("session"),
    sessionId: sessionIdSchema,
  }),
]);

export const memoryEntityRefSchema = z.strictObject({
  kind: memoryEntityKindSchema,
  name: memoryCodeSchema,
  entityId: memoryEntityIdSchema.optional(),
});

/**
 * A claim as it travels: the triple without the identity the store assigns.
 *
 * The proposal and the event payload both carry claims in this shape; the
 * memory core turns them into stored claims with their own ids and status.
 */
export const memoryClaimInputSchema = z.strictObject({
  subject: memoryEntityRefSchema,
  predicate: memoryRelationSchema,
  object: z.union([memoryEntityRefSchema, memoryCodeSchema]),
});

/**
 * A stored claim: one typed fact with its provenance and its own lifetime.
 *
 * Claims are records rather than mutable graph edges so that competing
 * evidence and superseded history can both stay queryable.
 */
export const memoryClaimSchema = z
  .strictObject({
    id: memoryClaimIdSchema,
    memoryId: memoryIdSchema,
    subject: memoryEntityRefSchema,
    predicate: memoryRelationSchema,
    object: z.union([memoryEntityRefSchema, memoryCodeSchema]),
    confidence: z.number().min(0).max(1),
    validFrom: isoTimestampSchema.optional(),
    validTo: isoTimestampSchema.optional(),
    status: z.enum(["active", "possibly_stale", "stale", "superseded"]),
    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
  })
  .superRefine((claim, context) => {
    if (hasInvalidTemporalRange(claim)) {
      context.addIssue({
        code: "custom",
        path: ["validTo"],
        message: "validTo must be strictly after validFrom",
      });
    }
  });

/**
 * The scope rules.
 *
 * A shared memory belongs to a workspace, a session memory belongs to a
 * workspace and a session, and a private memory belongs to neither: a private
 * memory that carried a workspace id would travel where it must not.
 */
const validateScope = (
  scope: z.infer<typeof memoryScopeSchema>,
  workspaceId: string | undefined,
  sessionId: string | undefined,
  addIssue: (path: (string | number)[], message: string) => void,
): void => {
  if (scope === "workspace_shared" && workspaceId === undefined) {
    addIssue(["workspaceId"], "a workspace-scoped memory requires a workspace id");
  }

  if (scope === "session_shared") {
    if (workspaceId === undefined) {
      addIssue(["workspaceId"], "a session-scoped memory requires a workspace id");
    }
    if (sessionId === undefined) {
      addIssue(["sessionId"], "a session-scoped memory requires a session id");
    }
  }

  if ((scope === "user_private" || scope === "agent_private") && workspaceId !== undefined) {
    addIssue(["workspaceId"], "a private memory must not carry a workspace id");
  }
};

/** A window that ends before it starts is not a range: it is two contradictory facts. */
const hasInvalidTemporalRange = (value: {
  validFrom?: string | undefined;
  validTo?: string | undefined;
}): boolean =>
  value.validFrom !== undefined &&
  value.validTo !== undefined &&
  Date.parse(value.validTo) <= Date.parse(value.validFrom);

/**
 * The reviewable unit of memory.
 *
 * Every object here is strict: an unknown key is a rejection, which is what
 * keeps a prompt, a transcript, or a credential out of a memory payload.
 */
export const memoryItemSchema = z
  .strictObject({
    id: memoryIdSchema,
    schemaVersion: z.literal(MEMORY_SCHEMA_VERSION),
    workspaceId: workspaceIdSchema.optional(),
    sessionId: sessionIdSchema.optional(),
    scope: memoryScopeSchema,
    kind: memoryKindSchema,
    statement: memoryStatementSchema,
    status: memoryStatusSchema,
    confidence: z.number().min(0).max(1),
    author: memoryActorRefSchema,
    proposedBy: memoryActorRefSchema.optional(),
    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
    anchors: z.array(memoryAnchorSchema).max(MEMORY_MAX_ANCHORS),
    basedOnCommit: z.string().regex(MEMORY_COMMIT_PATTERN).optional(),
    validFrom: isoTimestampSchema.optional(),
    validTo: isoTimestampSchema.optional(),
    conflictSetId: conflictSetIdSchema.optional(),
    supersedesMemoryId: memoryIdSchema.optional(),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
  })
  .superRefine((item, context) => {
    const addIssue = (path: (string | number)[], message: string): void => {
      context.addIssue({ code: "custom", path, message });
    };

    validateScope(item.scope, item.workspaceId, item.sessionId, addIssue);

    if (hasInvalidTemporalRange(item)) {
      addIssue(["validTo"], "validTo must be strictly after validFrom");
    }

    // A memory that claims to be settled must show its evidence.
    if (
      (item.status === "approved" || item.status === "superseded" || item.status === "refreshed") &&
      item.sourceRefs.length === 0
    ) {
      addIssue(["sourceRefs"], "a settled memory requires at least one source reference");
    }

    // An agent may propose, but it may not approve: the approval of a shared
    // memory always belongs to a human or to the platform.
    if (
      item.status === "approved" &&
      item.author.kind !== "user" &&
      item.author.kind !== "system"
    ) {
      addIssue(["author", "kind"], "an approved memory must be authored by a user or the system");
    }
  });

/**
 * A proposal: the request that may become a memory.
 *
 * It is the same shape as an item minus the identity the store assigns, so the
 * agent that proposes never gets to name the memory id.
 */
export const memoryProposalSchema = z
  .strictObject({
    schemaVersion: z.literal(MEMORY_SCHEMA_VERSION),
    workspaceId: workspaceIdSchema.optional(),
    sessionId: sessionIdSchema.optional(),
    scope: memoryScopeSchema,
    kind: memoryKindSchema,
    statement: memoryStatementSchema,
    claims: z.array(memoryClaimInputSchema).max(MEMORY_MAX_CLAIMS),
    anchors: z.array(memoryAnchorSchema).max(MEMORY_MAX_ANCHORS),
    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
    validFrom: isoTimestampSchema.optional(),
    validTo: isoTimestampSchema.optional(),
    confidence: z.number().min(0).max(1),
    idempotencyKey: z.string().min(1).max(128),
    expectedWorkspaceRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((proposal, context) => {
    validateScope(proposal.scope, proposal.workspaceId, proposal.sessionId, (path, message) =>
      context.addIssue({ code: "custom", path, message }),
    );

    if (hasInvalidTemporalRange(proposal)) {
      context.addIssue({
        code: "custom",
        path: ["validTo"],
        message: "validTo must be strictly after validFrom",
      });
    }
  });

/**
 * A manifest anchor: the anchor summary a manifest carries.
 *
 * It names the anchor, never the file content: the manifest is rendered into
 * an agent prompt, so it may not carry source text.
 */
const memoryManifestAnchorSchema = z.strictObject({
  kind: memoryAnchorKindSchema,
  path: repoRelativePathSchema.optional(),
  symbol: memorySymbolSchema.optional(),
  contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN).optional(),
});

/**
 * One line of the shared memory manifest.
 *
 * The manifest is what an agent is shown; it carries the statement and the
 * reasons for inclusion, and nothing that could smuggle source text. Both
 * free-text fields are secret-screened because the manifest is rendered into
 * a prompt.
 */
export const memoryManifestEntrySchema = z.strictObject({
  memoryId: z.string().min(1).max(64),
  scope: memoryScopeSchema,
  kind: memoryKindSchema,
  status: memoryStatusSchema,
  confidence: z.number().min(0).max(1),
  statement: memoryStatementSchema,
  reason: memoryReasonSchema,
  sourceKind: memorySourceKindSchema,
  anchors: z.array(memoryManifestAnchorSchema).max(MEMORY_MAX_ANCHORS),
  approxBytes: z.number().int().nonnegative(),
});

/**
 * A memory that was deliberately left out of the context.
 *
 * The exclusion is recorded rather than silent, so an agent can tell the
 * difference between "there is nothing here" and "this was withheld".
 */
export const excludedContextEntrySchema = z.strictObject({
  memoryId: z.string().min(1).max(64),
  reason: z.enum([
    "not_approved",
    "stale",
    "scope_denied",
    "rejected",
    "archived",
    "superseded",
    "over_budget",
    "redaction_required",
  ]),
  detail: z.string().min(1).max(200).optional(),
});

export type MemoryScope = z.infer<typeof memoryScopeSchema>;
export type MemoryKind = z.infer<typeof memoryKindSchema>;
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;
export type MemoryActorKind = z.infer<typeof memoryActorKindSchema>;
export type MemorySourceKind = z.infer<typeof memorySourceKindSchema>;
export type MemoryEntityKind = z.infer<typeof memoryEntityKindSchema>;
export type MemoryRelation = z.infer<typeof memoryRelationSchema>;
export type MemoryAnchorKind = z.infer<typeof memoryAnchorKindSchema>;
export type MemoryCode = z.infer<typeof memoryCodeSchema>;
export type MemoryStatement = z.infer<typeof memoryStatementSchema>;
export type MemoryClaimInput = z.infer<typeof memoryClaimInputSchema>;
export type MemoryId = z.infer<typeof memoryIdSchema>;
export type MemoryClaimId = z.infer<typeof memoryClaimIdSchema>;
export type MemoryEntityId = z.infer<typeof memoryEntityIdSchema>;
export type ConflictSetId = z.infer<typeof conflictSetIdSchema>;
export type MemoryActorRef = z.infer<typeof memoryActorRefSchema>;
export type MemorySourceRef = z.infer<typeof memorySourceRefSchema>;
export type MemoryAnchor = z.infer<typeof memoryAnchorSchema>;
export type MemoryEntityRef = z.infer<typeof memoryEntityRefSchema>;
export type MemoryClaim = z.infer<typeof memoryClaimSchema>;
export type MemoryItem = z.infer<typeof memoryItemSchema>;
export type MemoryProposal = z.infer<typeof memoryProposalSchema>;
export type MemoryManifestEntry = z.infer<typeof memoryManifestEntrySchema>;
export type ExcludedContextEntry = z.infer<typeof excludedContextEntrySchema>;
```

## FILE: packages/contracts/test/memory.test.ts
```ts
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
```

