// The memory authorization seam is owned by `packages/contracts` so that the
// projection and the role matrix can share one interface without a package edge
// between them. Re-exported here because this package was its home until the
// role-aware implementation arrived.
//
// There is deliberately no default implementation in this package. There used
// to be one — `createDefaultMemoryPolicy` — and it was role-blind, so a viewer
// could approve workspace memory. The production answer is
// `createRoleMemoryPolicy` in `@codehaven/collaboration-domain`.
export type { MemoryPolicy } from "@codehaven/contracts";
export {
  type CanonicalClaimTuple,
  claimsConflict,
  claimTuple,
  claimTupleKey,
} from "./claims.ts";
export {
  detectConflicts,
  type MemoryConflictSet,
} from "./conflicts.ts";
export { exportApprovedMemory, type MemoryExport } from "./export.ts";
export {
  type AnchorResolver,
  createAnchorResolver,
  type FreshnessReason,
  type FreshnessResult,
  type FreshnessState,
  type LocalWorkspaceState,
} from "./freshness.ts";
export {
  type MemoryEntity,
  type MemoryGraphEdge,
  projectGraph,
} from "./graph-projector.ts";
export {
  deriveClaimId,
  deriveDeterministicId,
  deriveEdgeId,
  deriveEntityId,
} from "./ids.ts";
export {
  importMemPalace,
  type MemPalaceDrawer,
  type MemPalaceEntity,
  type MemPalaceImportExclusion,
  type MemPalaceImportExclusionReason,
  type MemPalaceImportOptions,
  type MemPalaceImportResult,
  type MemPalaceTriple,
} from "./import-mempalace.ts";
export {
  canonicalEventJson,
  createMemoryProjection,
  type MemoryProjection,
  type MemorySnapshot,
  type ProjectionRejectionCode,
  type ProjectionResult,
} from "./replay.ts";
export {
  collectLocalWorkspaceState,
  type WorkspaceStateFailureReason,
  type WorkspaceStateOutcome,
} from "./workspace-state.ts";
