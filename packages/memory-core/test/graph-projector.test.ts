import assert from "node:assert/strict";
import test from "node:test";
import type {
  MemoryActorRef,
  MemoryClaim,
  MemoryClaimId,
  MemoryId,
  MemoryItem,
  MemoryRelation,
  MemoryStatus,
  UserId,
} from "@codehaven/contracts";
import { projectGraph } from "../src/graph-projector.ts";

const USER = "10000000-0000-4000-8000-000000000003" as UserId;
const MEMORY_A = "30000000-0000-4000-8000-000000000040" as MemoryId;
const MEMORY_B = "30000000-0000-4000-8000-000000000041" as MemoryId;

const author: MemoryActorRef = { actorId: USER, kind: "user", ownerUserId: USER };

const buildItem = (input: {
  id: MemoryId;
  status: MemoryStatus;
  confidence?: number;
}): MemoryItem => ({
  id: input.id,
  schemaVersion: 1,
  workspaceId: "10000000-0000-4000-8000-000000000001" as MemoryItem["workspaceId"],
  scope: "workspace_shared",
  kind: "fact",
  statement: "the workspace lints with biome",
  status: input.status,
  confidence: input.confidence ?? 0.8,
  author,
  sourceRefs: [],
  anchors: [],
  createdAt: "2026-10-22T10:00:00.000Z",
  updatedAt: "2026-10-22T10:00:00.000Z",
});

const buildClaim = (input: {
  id: string;
  memoryId: MemoryId;
  subject: { kind: "workspace" | "file"; name: string };
  predicate?: MemoryRelation;
  object: MemoryClaim["object"];
  status?: MemoryClaim["status"];
  confidence?: number;
}): MemoryClaim => ({
  id: input.id as MemoryClaimId,
  memoryId: input.memoryId,
  subject: input.subject,
  predicate: input.predicate ?? "works_on",
  object: input.object,
  confidence: input.confidence ?? 0.8,
  status: input.status ?? "active",
  sourceRefs: [],
});

const BIOME = { kind: "resource" as const, name: "biome" };

test("two memories asserting the same tuple converge on one edge", () => {
  const claims = [
    buildClaim({
      id: "40000000-0000-4000-8000-000000000031",
      memoryId: MEMORY_A,
      subject: { kind: "workspace", name: "codehaven" },
      object: BIOME,
    }),
    buildClaim({
      id: "40000000-0000-4000-8000-000000000032",
      memoryId: MEMORY_B,
      subject: { kind: "workspace", name: "codehaven" },
      object: BIOME,
    }),
  ];
  const items = [
    buildItem({ id: MEMORY_A, status: "approved" }),
    buildItem({ id: MEMORY_B, status: "approved" }),
  ];
  const graph = projectGraph(claims, items);
  assert.equal(graph.edges.length, 1);
  const edge = graph.edges[0];
  assert.equal(edge?.claimIds.length, 2);
  assert.deepEqual(edge?.memoryIds, [MEMORY_A, MEMORY_B]);
  assert.equal(edge?.current, true);
  assert.equal(edge?.provenance, "confirmed");
  assert.equal(graph.entities.length, 2);
});

test("a proposed claim produces no current edge", () => {
  const claims = [
    buildClaim({
      id: "40000000-0000-4000-8000-000000000033",
      memoryId: MEMORY_A,
      subject: { kind: "workspace", name: "codehaven" },
      object: BIOME,
    }),
  ];
  const items = [buildItem({ id: MEMORY_A, status: "proposed" })];
  const graph = projectGraph(claims, items);
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0]?.current, false);
  assert.equal(graph.edges[0]?.provenance, "inferred");
});

test("a stale claim produces no current edge", () => {
  const claims = [
    buildClaim({
      id: "40000000-0000-4000-8000-000000000034",
      memoryId: MEMORY_A,
      subject: { kind: "workspace", name: "codehaven" },
      object: BIOME,
      status: "stale",
    }),
  ];
  const items = [buildItem({ id: MEMORY_A, status: "approved" })];
  const graph = projectGraph(claims, items);
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0]?.current, false);
});

test("entities are sorted by kind, name, and id", () => {
  const claims = [
    buildClaim({
      id: "40000000-0000-4000-8000-000000000035",
      memoryId: MEMORY_A,
      subject: { kind: "workspace", name: "zeta" },
      object: { kind: "file", name: "zeta.ts" },
    }),
    buildClaim({
      id: "40000000-0000-4000-8000-000000000036",
      memoryId: MEMORY_A,
      subject: { kind: "file", name: "alpha.ts" },
      object: BIOME,
    }),
  ];
  const items = [buildItem({ id: MEMORY_A, status: "approved" })];
  const graph = projectGraph(claims, items);
  assert.deepEqual(
    graph.entities.map((entity) => entity.kind),
    ["file", "file", "resource", "workspace"],
  );
  assert.deepEqual(
    graph.entities.map((entity) => entity.name),
    ["alpha.ts", "zeta.ts", "biome", "zeta"],
  );
});

test("edges are sorted by relation, from, to, and id", () => {
  const claims = [
    buildClaim({
      id: "40000000-0000-4000-8000-000000000037",
      memoryId: MEMORY_A,
      subject: { kind: "workspace", name: "codehaven" },
      predicate: "works_on",
      object: BIOME,
    }),
    buildClaim({
      id: "40000000-0000-4000-8000-000000000038",
      memoryId: MEMORY_A,
      subject: { kind: "workspace", name: "codehaven" },
      predicate: "depends_on",
      object: { kind: "resource", name: "node" },
    }),
    buildClaim({
      id: "40000000-0000-4000-8000-000000000039",
      memoryId: MEMORY_A,
      subject: { kind: "workspace", name: "codehaven" },
      predicate: "depends_on",
      object: { kind: "resource", name: "pnpm" },
    }),
  ];
  const items = [buildItem({ id: MEMORY_A, status: "approved" })];
  const graph = projectGraph(claims, items);
  assert.deepEqual(
    graph.edges.map((edge) => edge.relation),
    ["depends_on", "depends_on", "works_on"],
  );
  const dependsOn = graph.edges.filter((edge) => edge.relation === "depends_on");
  assert.deepEqual(
    dependsOn.map((edge) => edge.to),
    [...dependsOn].map((edge) => edge.to).sort(),
  );
});

test("a user-confirmed edge outranks an inferred edge in provenance", () => {
  const claims = [
    buildClaim({
      id: "40000000-0000-4000-8000-00000000003a",
      memoryId: MEMORY_A,
      subject: { kind: "workspace", name: "codehaven" },
      predicate: "works_on",
      object: BIOME,
    }),
    buildClaim({
      id: "40000000-0000-4000-8000-00000000003b",
      memoryId: MEMORY_B,
      subject: { kind: "workspace", name: "codehaven" },
      predicate: "mentions",
      object: { kind: "resource", name: "eslint" },
    }),
  ];
  const items = [
    buildItem({ id: MEMORY_A, status: "approved" }),
    buildItem({ id: MEMORY_B, status: "proposed" }),
  ];
  const graph = projectGraph(claims, items);
  const confirmed = graph.edges.find((edge) => edge.relation === "works_on");
  const inferred = graph.edges.find((edge) => edge.relation === "mentions");
  assert.equal(confirmed?.provenance, "confirmed");
  assert.equal(inferred?.provenance, "inferred");
});
