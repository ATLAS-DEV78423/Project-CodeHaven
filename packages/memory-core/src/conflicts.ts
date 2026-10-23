import type { ConflictSetId, MemoryClaim, MemoryId, WorkspaceId } from "@codehaven/contracts";
import { claimTuple } from "./claims.ts";
import { deriveDeterministicId } from "./ids.ts";

export interface MemoryConflictSet {
  conflictSetId: ConflictSetId;
  workspaceId: WorkspaceId;
  subject: string;
  predicate: string;
  memoryIds: readonly MemoryId[];
  status: "open" | "resolved";
  openedAt: string;
  acceptedMemoryId?: MemoryId;
}

type CompetingGroup = {
  subject: string;
  predicate: string;
  objects: Set<string>;
  memoryIds: Set<MemoryId>;
};

const groupCompetingClaims = (claims: readonly MemoryClaim[]): CompetingGroup[] => {
  const groups = new Map<string, CompetingGroup>();

  for (const claim of claims) {
    if (claim.status !== "active") continue;
    const tuple = claimTuple(claim);
    const key = `${tuple.subject}|${tuple.predicate}`;
    const group = groups.get(key);
    if (group) {
      group.objects.add(tuple.object);
      group.memoryIds.add(claim.memoryId);
      continue;
    }
    groups.set(key, {
      subject: tuple.subject,
      predicate: tuple.predicate,
      objects: new Set([tuple.object]),
      memoryIds: new Set([claim.memoryId]),
    });
  }

  return [...groups.values()].filter((group) => group.objects.size > 1);
};

export const detectConflicts = (
  claims: readonly MemoryClaim[],
  context: { workspaceId: WorkspaceId; openedAt: string },
): readonly MemoryConflictSet[] => {
  const { workspaceId, openedAt } = context;

  return groupCompetingClaims(claims).map((group) => ({
    conflictSetId: deriveDeterministicId(
      `conflict|${workspaceId}|${group.subject}|${group.predicate}`,
    ) as ConflictSetId,
    workspaceId,
    subject: group.subject,
    predicate: group.predicate,
    memoryIds: [...group.memoryIds].sort(),
    status: "open",
    openedAt,
  }));
};
