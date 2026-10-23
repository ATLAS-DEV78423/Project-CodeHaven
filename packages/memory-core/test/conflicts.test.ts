import assert from "node:assert/strict";
import test from "node:test";
import type {
  MemoryClaim,
  MemoryClaimId,
  MemoryId,
  MemoryRelation,
  WorkspaceId,
} from "@codehaven/contracts";
import { detectConflicts } from "../src/conflicts.ts";

const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const OPENED_AT = "2026-10-22T10:00:00.000Z";
const CONTEXT = { workspaceId: WORKSPACE, openedAt: OPENED_AT };
const MEMORY_A = "30000000-0000-4000-8000-000000000020" as MemoryId;
const MEMORY_B = "30000000-0000-4000-8000-000000000021" as MemoryId;
const MEMORY_C = "30000000-0000-4000-8000-000000000022" as MemoryId;

const buildClaim = (input: {
  id: string;
  memoryId: MemoryId;
  object: MemoryClaim["object"];
  status: MemoryClaim["status"];
  predicate?: MemoryRelation;
  subject?: string;
}): MemoryClaim => ({
  id: input.id as MemoryClaimId,
  memoryId: input.memoryId,
  subject: { kind: "workspace", name: input.subject ?? "codehaven" },
  predicate: input.predicate ?? "works_on",
  object: input.object,
  confidence: 0.8,
  status: input.status,
  sourceRefs: [],
});

const BIOME = { kind: "resource" as const, name: "biome" };
const ESLINT = { kind: "resource" as const, name: "eslint" };
const PRETTIER = { kind: "resource" as const, name: "prettier" };

test("competing active claims produce one conflict set", () => {
  const claims = [
    buildClaim({
      id: "40000000-0000-4000-8000-000000000011",
      memoryId: MEMORY_A,
      object: BIOME,
      status: "active",
    }),
    buildClaim({
      id: "40000000-0000-4000-8000-000000000012",
      memoryId: MEMORY_B,
      object: ESLINT,
      status: "active",
    }),
  ];
  const conflicts = detectConflicts(claims, CONTEXT);
  assert.equal(conflicts.length, 1);
  const conflict = conflicts[0];
  assert.equal(conflict?.subject, "codehaven");
  assert.equal(conflict?.predicate, "works_on");
  assert.equal(conflict?.workspaceId, WORKSPACE);
  assert.equal(conflict?.status, "open");
  assert.equal(conflict?.memoryIds.length, 2);
});

test("a conflict set id is stable when a second claim joins", () => {
  const first = buildClaim({
    id: "40000000-0000-4000-8000-000000000013",
    memoryId: MEMORY_A,
    object: BIOME,
    status: "active",
  });
  const second = buildClaim({
    id: "40000000-0000-4000-8000-000000000014",
    memoryId: MEMORY_B,
    object: ESLINT,
    status: "active",
  });
  const third = buildClaim({
    id: "40000000-0000-4000-8000-000000000015",
    memoryId: MEMORY_C,
    object: PRETTIER,
    status: "active",
  });
  const before = detectConflicts([first, second], CONTEXT)[0];
  const after = detectConflicts([first, second, third], CONTEXT)[0];
  assert.ok(before);
  assert.ok(after);
  assert.equal(after?.conflictSetId, before?.conflictSetId);
  assert.equal(after?.memoryIds.length, 3);
});

test("a conflict set lists the competing memory ids sorted", () => {
  const claims = [
    buildClaim({
      id: "40000000-0000-4000-8000-000000000016",
      memoryId: MEMORY_C,
      object: BIOME,
      status: "active",
    }),
    buildClaim({
      id: "40000000-0000-4000-8000-000000000017",
      memoryId: MEMORY_A,
      object: ESLINT,
      status: "active",
    }),
  ];
  const conflict = detectConflicts(claims, CONTEXT)[0];
  assert.deepEqual(conflict?.memoryIds, [MEMORY_A, MEMORY_C]);
});

test("claims with distinct predicates do not conflict", () => {
  const claims = [
    buildClaim({
      id: "40000000-0000-4000-8000-000000000018",
      memoryId: MEMORY_A,
      object: BIOME,
      status: "active",
      predicate: "works_on",
    }),
    buildClaim({
      id: "40000000-0000-4000-8000-000000000019",
      memoryId: MEMORY_B,
      object: ESLINT,
      status: "active",
      predicate: "depends_on",
    }),
  ];
  assert.deepEqual(detectConflicts(claims, CONTEXT), []);
  assert.deepEqual(detectConflicts([], CONTEXT), []);
});
