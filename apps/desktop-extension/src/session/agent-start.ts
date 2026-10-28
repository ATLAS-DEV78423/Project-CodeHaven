import {
  type AgentStartMemoryPackage,
  attachLocalContext,
  type ContextPreview,
  previewFromPackage,
} from "@codehaven/context-core";
import {
  type IndexHit,
  MEMORY_SCHEMA_VERSION,
  type MemoryItem,
  memoryItemSchema,
} from "@codehaven/contracts";
import { createAnchorResolver, type LocalWorkspaceState } from "@codehaven/memory-core";
import type { ApiClient, ApiFailure } from "./api-client.ts";

/**
 * The flow that fills the context preview.
 *
 * WHY IT IS A MERGE AND NOT A REBUILD
 *
 * The backend owns the memory — the projection, the policy, the approved items —
 * and has no checkout. This machine has a checkout and none of the memory. So the
 * client cannot build the package, and the backend must not build the index. The
 * flow is therefore: ask the server for the package, ask this machine's index for
 * hits, attach the hits to the manifest, and show both halves in the preview.
 *
 * WHAT THE CLIENT ADDS, AND WHAT IT MUST NOT
 *
 * It adds two things the server cannot know: the freshness of each memory's
 * anchors against this checkout, and the hits this repository contains. It adds
 * neither to the prompt — the prompt is the reviewed channel and source text is
 * not reviewed (ADR-0006). The excerpt reaches the preview and stops there.
 *
 * FAILURES ARE KINDS, NOT EXCEPTIONS
 *
 * Every way this can fail is a `kind` and the client's fixed sentence: the
 * credential was refused, the server could not be reached, or an answer arrived
 * in a shape this build cannot read. Nothing here throws, and nothing here puts a
 * token, a prompt or a path into a message.
 */

/** Why a run produced no preview. */
export type AgentStartFailureKind = "refused" | "unavailable" | "malformed";

export type AgentStartFlowOptions = {
  readonly client: ApiClient;
  readonly accessToken: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly laneId: string;
  /** What the person is about to ask. The index is searched with it, not with a summary. */
  readonly userPrompt: string;
  readonly sessionGoal?: string;
  /** What this checkout looks like, as observed by the caller. */
  readonly workspace: LocalWorkspaceState;
  /** The local index, already open and up to date. */
  readonly index: {
    readonly hitsFor: (prompt: string) => {
      readonly hits: readonly IndexHit[];
      readonly dropped: number;
    };
  };
  readonly removedMemoryIds?: readonly string[];
  readonly removedHitIds?: readonly string[];
  readonly now?: () => string;
};

export type AgentStartFlowResult =
  | {
      readonly ok: true;
      readonly preview: ContextPreview;
      /** The package with this machine's hits attached — what the agent would be told. */
      readonly package: AgentStartMemoryPackage;
      /** Hits the index found but the byte budget cut. */
      readonly droppedHits: number;
    }
  | { readonly ok: false; readonly kind: AgentStartFailureKind; readonly message: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

/** The failure's kind, as the surface's vocabulary. */
const kindOf = (kind: ApiFailure["kind"]): AgentStartFailureKind => {
  switch (kind) {
    case "unauthorized":
    case "forbidden":
    case "not_found":
      return "refused";
    case "unavailable":
    case "rate_limited":
      return "unavailable";
    default:
      return "malformed";
  }
};

const failureOf = (failure: ApiFailure): AgentStartFlowResult => ({
  ok: false,
  kind: kindOf(failure.kind),
  message: failure.message,
});

const MALFORMED_MESSAGE = "the server answered with something this build cannot read";

/**
 * The memory list, as domain items.
 *
 * The route names an item `memoryId` and omits the schema version and the
 * workspace, because a server knows both and a client has to be told. Those two
 * are the only fields this function supplies; everything else is validated by the
 * contract's own schema, so an item this build cannot reason about is refused
 * rather than half-read.
 */
const parseMemories = (value: unknown, workspaceId: string): readonly MemoryItem[] | undefined => {
  if (!isObject(value) || !Array.isArray(value.memories)) {
    return undefined;
  }
  const items: MemoryItem[] = [];
  for (const row of value.memories) {
    if (!isObject(row)) {
      return undefined;
    }
    const memoryId = asString(row.memoryId);
    if (memoryId === undefined) {
      return undefined;
    }
    const parsed = memoryItemSchema.safeParse({
      id: memoryId,
      schemaVersion: MEMORY_SCHEMA_VERSION,
      workspaceId,
      ...(row.sessionId === undefined ? {} : { sessionId: row.sessionId }),
      scope: row.scope,
      kind: row.kind,
      statement: row.statement,
      status: row.status,
      confidence: row.confidence,
      author: row.author,
      ...(row.proposedBy === undefined ? {} : { proposedBy: row.proposedBy }),
      sourceRefs: row.sourceRefs,
      anchors: row.anchors,
      ...(row.conflictSetId === undefined ? {} : { conflictSetId: row.conflictSetId }),
      ...(row.supersedesMemoryId === undefined
        ? {}
        : { supersedesMemoryId: row.supersedesMemoryId }),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
    if (!parsed.success) {
      return undefined;
    }
    items.push(parsed.data);
  }
  return items;
};

/**
 * Run the flow: read the memory, resolve its freshness here, ask for the package,
 * search this checkout, and hand back both the merged package and its preview.
 */
export const runAgentStart = async (
  options: AgentStartFlowOptions,
): Promise<AgentStartFlowResult> => {
  const workspace = `/v1/workspaces/${encodeURIComponent(options.workspaceId)}`;

  const listed = await options.client.get(
    options.accessToken,
    `${workspace}/memory?sessionId=${encodeURIComponent(options.sessionId)}`,
  );
  if (!listed.ok) {
    return failureOf(listed.failure);
  }
  const items = parseMemories(listed.value, options.workspaceId);
  if (items === undefined) {
    return { ok: false, kind: "malformed", message: MALFORMED_MESSAGE };
  }

  // Freshness is the client's half of the memory fabric: the server has no
  // checkout, so only this machine can say whether an anchor still points at the
  // file it was written about. The resolver is pure over the state handed to it.
  const now = options.now ?? (() => new Date().toISOString());
  const freshness = createAnchorResolver({ now }).resolveMany(items, options.workspace);

  const started = await options.client.agentStart(options.accessToken, options.workspaceId, {
    sessionId: options.sessionId,
    laneId: options.laneId,
    userPrompt: options.userPrompt,
    ...(options.sessionGoal === undefined ? {} : { sessionGoal: options.sessionGoal }),
    // The same list the preview will strike out: the server reduces the prompt
    // with it, so what the person saw is what the agent is told.
    ...(options.removedMemoryIds === undefined
      ? {}
      : { removedMemoryIds: options.removedMemoryIds }),
    freshness,
  });
  if (!started.ok) {
    return failureOf(started.failure);
  }

  const local = options.index.hitsFor(options.userPrompt);
  const merged = attachLocalContext({
    memoryPackage: started.value,
    localIndexHits: local.hits,
    ...(options.removedHitIds === undefined ? {} : { removedHitIds: options.removedHitIds }),
  });
  const preview = previewFromPackage({
    memoryPackage: merged,
    localIndexHits: local.hits,
    ...(options.removedMemoryIds === undefined
      ? {}
      : { removedMemoryIds: options.removedMemoryIds }),
    ...(options.removedHitIds === undefined ? {} : { removedHitIds: options.removedHitIds }),
  });

  return { ok: true, preview, package: merged, droppedHits: local.dropped };
};
