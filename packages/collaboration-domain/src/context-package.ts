import {
  type CoordinationResourceKind,
  coordinationResourceKindSchema,
  type LaneId,
  laneIdSchema,
  type MemoryScope,
  memoryScopeSchema,
  type SessionId,
  type WorkspaceId,
} from "@codehaven/contracts";
import { GOAL_MAX_LENGTH, type SessionRecord } from "./session.ts";

/**
 * One referenced memory: an opaque code, its scope, and a content hash — a
 * reference to the statement, never the statement itself. Real memory items,
 * statements, and freshness are E8/E9; this slice ships the bounded fixture
 * shape only.
 */
export type MemoryManifestItem = {
  readonly memoryId: string;
  readonly scope: MemoryScope;
  readonly contentHash: string;
};

/**
 * The shared plan every lane in one session receives: the session's bounded
 * goal, the one base commit, the resource model, and the current approved
 * memory manifest as hashes and bounded references. Everything here is
 * publishable — the three-field manifest item leaves no channel a statement,
 * prompt, or transcript could travel in.
 */
export type SessionContext = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly goal: string;
  readonly baseCommit: string;
  /** Every kind the protocol models, derived from the contracts enum. */
  readonly resourceKinds: readonly CoordinationResourceKind[];
  readonly memoryManifest: readonly MemoryManifestItem[];
};

export type SessionContextRejectionCode = "invalid-lane" | "invalid-goal" | "invalid-manifest";

export type SessionContextResult =
  | { readonly status: "ok"; readonly value: SessionContext }
  | { readonly status: "rejected"; readonly code: SessionContextRejectionCode };

const MEMORY_ID_PATTERN = /^[a-z0-9][a-z0-9._:-]*$/;
const MEMORY_ID_MAX_LENGTH = 128;
const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;
const MANIFEST_ITEM_FIELD_COUNT = 3;

/**
 * Derived, not hand-listed: the contracts enum is the one source of truth for
 * the resource model, so a new kind arrives here without touching this module.
 */
const RESOURCE_KINDS =
  coordinationResourceKindSchema.options as readonly CoordinationResourceKind[];

const resultOk = (value: SessionContext): SessionContextResult => ({ status: "ok", value });

const resultError = (code: SessionContextRejectionCode): SessionContextResult => ({
  status: "rejected",
  code,
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Strict shape: exactly the three documented fields, each within its bound.
 * A fourth field — a statement, a transcript, anything — rejects the whole
 * manifest rather than riding along in a field nobody thinks of as a channel.
 */
const isValidManifestItem = (value: unknown): value is MemoryManifestItem =>
  isPlainObject(value) &&
  Object.keys(value).length === MANIFEST_ITEM_FIELD_COUNT &&
  typeof value.memoryId === "string" &&
  MEMORY_ID_PATTERN.test(value.memoryId) &&
  value.memoryId.length <= MEMORY_ID_MAX_LENGTH &&
  memoryScopeSchema.safeParse(value.scope).success &&
  typeof value.contentHash === "string" &&
  CONTENT_HASH_PATTERN.test(value.contentHash);

const hasDuplicateMemoryIds = (manifest: readonly MemoryManifestItem[]): boolean =>
  new Set(manifest.map((item) => item.memoryId)).size !== manifest.length;

/**
 * Builds the shared context one lane receives. Ordered validation: the lane
 * identity first, then the session goal bound, then the manifest, so a caller
 * fixing rejections fixes them in the order the package is assembled. The
 * goal bound is imported from `session.ts` — the record and the package it
 * feeds can never disagree about it.
 */
export const buildSessionContext = (input: {
  readonly session: SessionRecord;
  readonly laneId: LaneId;
  readonly memoryManifest?: readonly MemoryManifestItem[];
}): SessionContextResult => {
  if (!laneIdSchema.safeParse(input.laneId).success) return resultError("invalid-lane");
  const goal = input.session.goal;
  if (typeof goal !== "string" || goal.length < 1 || goal.length > GOAL_MAX_LENGTH) {
    return resultError("invalid-goal");
  }
  const manifest = input.memoryManifest ?? [];
  if (
    !Array.isArray(manifest) ||
    !manifest.every(isValidManifestItem) ||
    hasDuplicateMemoryIds(manifest)
  ) {
    return resultError("invalid-manifest");
  }
  return resultOk({
    workspaceId: input.session.workspaceId,
    sessionId: input.session.sessionId,
    laneId: input.laneId,
    goal,
    baseCommit: input.session.baseCommit,
    resourceKinds: RESOURCE_KINDS,
    memoryManifest: manifest.map((item) => ({ ...item })),
  });
};
