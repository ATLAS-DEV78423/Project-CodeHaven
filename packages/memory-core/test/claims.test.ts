import assert from "node:assert/strict";
import test from "node:test";
import type { MemoryClaim, MemoryClaimId, MemoryId, MemoryRelation } from "@codehaven/contracts";
import { claimsConflict, claimTuple, claimTupleKey } from "../src/claims.ts";

const MEMORY_A = "30000000-0000-4000-8000-000000000010" as MemoryId;
const MEMORY_B = "30000000-0000-4000-8000-000000000011" as MemoryId;

const buildClaim = (input: {
  id: string;
  memoryId?: MemoryId;
  object: MemoryClaim["object"];
  status: MemoryClaim["status"];
  predicate?: MemoryRelation;
  subject?: string;
}): MemoryClaim => ({
  id: input.id as MemoryClaimId,
  memoryId: input.memoryId ?? MEMORY_A,
  subject: { kind: "workspace", name: input.subject ?? "codehaven" },
  predicate: input.predicate ?? "works_on",
  object: input.object,
  confidence: 0.8,
  status: input.status,
  sourceRefs: [],
});

const BIOME = { kind: "resource" as const, name: "biome" };
const ESLINT = { kind: "resource" as const, name: "eslint" };

test("a claim tuple normalizes subject, predicate, and object", () => {
  const reference = buildClaim({
    id: "40000000-0000-4000-8000-000000000001",
    object: BIOME,
    status: "active",
  });
  assert.deepEqual(claimTuple(reference), {
    subject: "codehaven",
    predicate: "works_on",
    object: "biome",
  });
  assert.equal(claimTupleKey(claimTuple(reference)), "codehaven|works_on|biome");

  const bare = buildClaim({
    id: "40000000-0000-4000-8000-000000000002",
    object: "biome",
    status: "active",
  });
  assert.deepEqual(claimTuple(bare), claimTuple(reference));
  assert.equal(claimTupleKey(claimTuple(bare)), "codehaven|works_on|biome");
});

test("two claims with different objects conflict", () => {
  const left = buildClaim({
    id: "40000000-0000-4000-8000-000000000003",
    object: BIOME,
    status: "active",
  });
  const right = buildClaim({
    id: "40000000-0000-4000-8000-000000000004",
    memoryId: MEMORY_B,
    object: ESLINT,
    status: "active",
  });
  assert.equal(claimsConflict(left, right), true);
  assert.equal(claimsConflict(right, left), true);
});

test("two claims with the same object do not conflict", () => {
  const left = buildClaim({
    id: "40000000-0000-4000-8000-000000000005",
    object: BIOME,
    status: "active",
  });
  const right = buildClaim({
    id: "40000000-0000-4000-8000-000000000006",
    memoryId: MEMORY_B,
    object: BIOME,
    status: "active",
  });
  assert.equal(claimsConflict(left, right), false);
});

test("a stale claim does not conflict", () => {
  const left = buildClaim({
    id: "40000000-0000-4000-8000-000000000007",
    object: BIOME,
    status: "stale",
  });
  const right = buildClaim({
    id: "40000000-0000-4000-8000-000000000008",
    memoryId: MEMORY_B,
    object: ESLINT,
    status: "active",
  });
  assert.equal(claimsConflict(left, right), false);
  assert.equal(claimsConflict(right, left), false);
});
