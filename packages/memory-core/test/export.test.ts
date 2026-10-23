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
