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
