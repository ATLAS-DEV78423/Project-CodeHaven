import type {
  ConflictSetId,
  EventId,
  MemoryClaim,
  MemoryClaimInput,
  MemoryEvent,
  MemoryId,
  MemoryItem,
  MemoryScope,
  MemorySourceRef,
  MemoryStatus,
  WorkspaceId,
} from "@codehaven/contracts";
import { claimTupleKey } from "./claims.ts";
import { detectConflicts, type MemoryConflictSet } from "./conflicts.ts";
import { type MemoryEntity, type MemoryGraphEdge, projectGraph } from "./graph-projector.ts";
import { deriveClaimId } from "./ids.ts";

export type ProjectionRejectionCode =
  | "duplicate_event"
  | "event_id_reuse"
  | "sequence_gap"
  | "out_of_order"
  | "private_scope"
  | "memory_id_reuse";

export type ProjectionResult =
  | { status: "ok"; value: MemorySnapshot; applied: number }
  | { status: "rejected"; code: ProjectionRejectionCode; message: string };

export interface MemorySnapshot {
  items: readonly MemoryItem[];
  claims: readonly MemoryClaim[];
  entities: readonly MemoryEntity[];
  edges: readonly MemoryGraphEdge[];
  conflicts: readonly MemoryConflictSet[];
  lastEventSequence: number;
}

export interface MemoryProjection {
  apply(event: MemoryEvent): ProjectionResult;
  applyBatch(events: readonly MemoryEvent[]): ProjectionResult;
  snapshot(): MemorySnapshot;
  eventsAfter(sequence: number): readonly MemoryEvent[];
  rebuild(events: readonly MemoryEvent[]): MemorySnapshot;
}

type ContentEvent = Extract<
  MemoryEvent,
  { type: "memory.proposed" | "memory.approved" | "memory.edited" | "memory.refreshed" }
>;
type ContentPayload = ContentEvent["payload"];
type TransitionEvent = Extract<
  MemoryEvent,
  {
    type:
      | "memory.rejected"
      | "memory.superseded"
      | "memory.possibly_stale"
      | "memory.stale_confirmed"
      | "memory.archived"
      | "memory.conflict_opened"
      | "memory.conflict_resolved";
  }
>;
type TransitionPayload = TransitionEvent["payload"];

type ProjectionState = {
  workspaceId?: WorkspaceId;
  items: Map<MemoryId, MemoryItem>;
  claims: Map<string, MemoryClaim>;
  conflicts: Map<ConflictSetId, MemoryConflictSet>;
  events: MemoryEvent[];
  eventIds: Map<EventId, string>;
  lastEventSequence: number;
  acknowledgedSequence: number;
};

type ApplyOutcome =
  | { status: "ok"; applied: number }
  | { status: "rejected"; code: ProjectionRejectionCode; message: string };

const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

export const canonicalEventJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalEventJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    compare(left, right),
  );
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalEventJson(entry)}`)
    .join(",")}}`;
};

const cloneItem = (item: MemoryItem): MemoryItem => ({
  ...item,
  author: { ...item.author },
  sourceRefs: item.sourceRefs.map((ref) => ({ ...ref })),
  anchors: item.anchors.map((anchor) => ({ ...anchor })),
});

const cloneClaim = (claim: MemoryClaim): MemoryClaim => ({
  ...claim,
  subject: { ...claim.subject },
  object: typeof claim.object === "string" ? claim.object : { ...claim.object },
  sourceRefs: claim.sourceRefs.map((ref) => ({ ...ref })),
});

const cloneConflict = (conflict: MemoryConflictSet): MemoryConflictSet => ({
  ...conflict,
  memoryIds: [...conflict.memoryIds],
});

const cloneEvent = (event: MemoryEvent): MemoryEvent =>
  JSON.parse(JSON.stringify(event)) as MemoryEvent;

const cloneState = (state: ProjectionState): ProjectionState => ({
  ...(state.workspaceId === undefined ? {} : { workspaceId: state.workspaceId }),
  items: new Map(state.items),
  claims: new Map(state.claims),
  conflicts: new Map(state.conflicts),
  events: [...state.events],
  eventIds: new Map(state.eventIds),
  lastEventSequence: state.lastEventSequence,
  acknowledgedSequence: state.acknowledgedSequence,
});

const commitState = (target: ProjectionState, source: ProjectionState): void => {
  if (source.workspaceId === undefined) {
    delete target.workspaceId;
  } else {
    target.workspaceId = source.workspaceId;
  }
  target.items = source.items;
  target.claims = source.claims;
  target.conflicts = source.conflicts;
  target.events = source.events;
  target.eventIds = source.eventIds;
  target.lastEventSequence = source.lastEventSequence;
  target.acknowledgedSequence = source.acknowledgedSequence;
};

const carriesWorkspace = (scope: MemoryScope): boolean =>
  scope === "workspace_shared" || scope === "session_shared";

/**
 * The scopes a shared projection refuses.
 *
 * Three, not two. `portable_user` names a copy that follows its user between
 * workspaces; it is owned, not shared, which is why the authorization layer
 * lists it beside `user_private`. A projection that accepted it would carry a
 * user's private memory into every member's replay — and `carriesWorkspace`
 * would leave the item with no workspace id, which is the shape of a record
 * that does not know where it lives.
 */
const isPrivateScope = (scope: MemoryScope): boolean =>
  scope === "agent_private" || scope === "user_private" || scope === "portable_user";

const claimKey = (input: MemoryClaimInput): string =>
  claimTupleKey({
    subject: input.subject.name,
    predicate: input.predicate,
    object: typeof input.object === "string" ? input.object : input.object.name,
  });

const buildClaims = (
  event: MemoryEvent,
  memoryId: MemoryId,
  inputs: readonly MemoryClaimInput[],
  confidence: number,
  sourceRefs: readonly MemorySourceRef[],
): MemoryClaim[] =>
  inputs.map((input) => ({
    id: deriveClaimId(memoryId, claimKey(input)),
    memoryId,
    subject: input.subject,
    predicate: input.predicate,
    object: input.object,
    confidence,
    validFrom: event.occurredAt,
    status: "active" as const,
    sourceRefs: [...sourceRefs],
  }));

const replaceClaims = (
  state: ProjectionState,
  event: MemoryEvent,
  memoryId: MemoryId,
  inputs: readonly MemoryClaimInput[],
  confidence: number,
  sourceRefs: readonly MemorySourceRef[],
): void => {
  for (const [id, claim] of state.claims) {
    if (claim.memoryId === memoryId) state.claims.delete(id);
  }
  for (const claim of buildClaims(event, memoryId, inputs, confidence, sourceRefs)) {
    state.claims.set(claim.id, claim);
  }
};

const setClaimStatus = (
  state: ProjectionState,
  memoryId: MemoryId,
  status: MemoryClaim["status"],
): void => {
  for (const [id, claim] of state.claims) {
    if (claim.memoryId !== memoryId) continue;
    state.claims.set(id, { ...claim, status });
  }
};

const applyContent = (state: ProjectionState, event: ContentEvent): void => {
  const payload: ContentPayload = event.payload;
  const existing = state.items.get(payload.memoryId);

  const status: MemoryStatus =
    event.type === "memory.proposed"
      ? "proposed"
      : event.type === "memory.approved"
        ? "approved"
        : event.type === "memory.refreshed"
          ? "refreshed"
          : (existing?.status ?? payload.status);

  const author =
    event.type === "memory.edited" ? (existing?.author ?? payload.actor) : payload.actor;

  const item: MemoryItem = {
    id: payload.memoryId,
    schemaVersion: 1,
    ...(carriesWorkspace(payload.scope) ? { workspaceId: event.workspaceId } : {}),
    ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
    scope: payload.scope,
    kind: payload.kind,
    statement: payload.statement,
    status,
    confidence: payload.confidence,
    author,
    proposedBy: existing?.proposedBy ?? payload.actor,
    sourceRefs: [...payload.sourceRefs],
    anchors: [...payload.anchors],
    ...(payload.supersedesMemoryId === undefined
      ? {}
      : { supersedesMemoryId: payload.supersedesMemoryId }),
    createdAt: existing?.createdAt ?? event.occurredAt,
    updatedAt: event.occurredAt,
  };

  state.items.set(payload.memoryId, item);
  replaceClaims(
    state,
    event,
    payload.memoryId,
    payload.claims,
    payload.confidence,
    payload.sourceRefs,
  );

  if (event.type === "memory.refreshed" && payload.supersedesMemoryId !== undefined) {
    setClaimStatus(state, payload.supersedesMemoryId, "stale");
    const predecessor = state.items.get(payload.supersedesMemoryId);
    if (predecessor) {
      state.items.set(payload.supersedesMemoryId, {
        ...predecessor,
        status: "stale",
        updatedAt: event.occurredAt,
      });
    }
  }
};

const applyTransition = (state: ProjectionState, event: TransitionEvent): void => {
  const payload: TransitionPayload = event.payload;
  const existing = state.items.get(payload.memoryId);
  if (!existing) return;

  const status: MemoryStatus | undefined =
    event.type === "memory.rejected"
      ? "rejected"
      : event.type === "memory.superseded"
        ? "superseded"
        : event.type === "memory.possibly_stale"
          ? "possibly_stale"
          : event.type === "memory.stale_confirmed"
            ? "stale"
            : event.type === "memory.archived"
              ? "archived"
              : undefined;

  state.items.set(payload.memoryId, {
    ...existing,
    ...(status === undefined ? {} : { status }),
    ...(payload.sourceRefs === undefined ? {} : { sourceRefs: [...payload.sourceRefs] }),
    ...(payload.supersedesMemoryId === undefined
      ? {}
      : { supersedesMemoryId: payload.supersedesMemoryId }),
    ...(payload.conflictSetId === undefined ? {} : { conflictSetId: payload.conflictSetId }),
    updatedAt: event.occurredAt,
  });

  if (event.type === "memory.superseded") setClaimStatus(state, payload.memoryId, "superseded");
  if (event.type === "memory.possibly_stale") {
    setClaimStatus(state, payload.memoryId, "possibly_stale");
  }
  if (event.type === "memory.stale_confirmed") setClaimStatus(state, payload.memoryId, "stale");
};

const applyConflict = (state: ProjectionState, event: TransitionEvent): void => {
  const payload: TransitionPayload = event.payload;
  const workspaceId = state.workspaceId ?? event.workspaceId;
  const activeClaims = [...state.claims.values()].filter((claim) => claim.status === "active");
  const competing = detectConflicts(activeClaims, {
    workspaceId,
    openedAt: event.occurredAt,
  });

  if (event.type === "memory.conflict_opened") {
    for (const conflict of competing) {
      if (!conflict.memoryIds.includes(payload.memoryId)) continue;
      const conflictSetId = payload.conflictSetId ?? conflict.conflictSetId;
      const opened = state.conflicts.get(conflictSetId);
      state.conflicts.set(conflictSetId, {
        conflictSetId,
        workspaceId,
        subject: conflict.subject,
        predicate: conflict.predicate,
        memoryIds: conflict.memoryIds,
        status: "open",
        openedAt: opened?.openedAt ?? event.occurredAt,
      });
      const item = state.items.get(payload.memoryId);
      if (item) {
        state.items.set(payload.memoryId, {
          ...item,
          conflictSetId,
          updatedAt: event.occurredAt,
        });
      }
    }
    return;
  }

  const known =
    payload.conflictSetId === undefined ? undefined : state.conflicts.get(payload.conflictSetId);
  const target =
    known ?? competing.find((conflict) => conflict.memoryIds.includes(payload.memoryId));
  if (!target) return;

  const conflictSetId = payload.conflictSetId ?? target.conflictSetId;
  const opened = state.conflicts.get(conflictSetId);
  state.conflicts.set(conflictSetId, {
    conflictSetId,
    workspaceId,
    subject: target.subject,
    predicate: target.predicate,
    memoryIds: target.memoryIds,
    status: "resolved",
    openedAt: opened?.openedAt ?? event.occurredAt,
    ...(payload.acceptedMemoryId === undefined
      ? {}
      : { acceptedMemoryId: payload.acceptedMemoryId }),
  });
};

const mutate = (state: ProjectionState, event: MemoryEvent): void => {
  switch (event.type) {
    case "memory.proposed":
    case "memory.approved":
    case "memory.edited":
    case "memory.refreshed":
      applyContent(state, event);
      return;
    case "memory.rejected":
    case "memory.superseded":
    case "memory.possibly_stale":
    case "memory.stale_confirmed":
    case "memory.archived":
    case "memory.conflict_opened":
    case "memory.conflict_resolved":
      applyTransition(state, event);
      if (event.type === "memory.conflict_opened" || event.type === "memory.conflict_resolved") {
        applyConflict(state, event);
      }
      return;
    case "memory.cursor_acknowledged":
      state.acknowledgedSequence = Math.max(state.acknowledgedSequence, event.payload.sequence);
      return;
  }
};

const applyToState = (state: ProjectionState, event: MemoryEvent): ApplyOutcome => {
  const canonical = canonicalEventJson(event);
  const appliedCanonical = state.eventIds.get(event.eventId);
  if (appliedCanonical !== undefined) {
    if (appliedCanonical === canonical) return { status: "ok", applied: 0 };
    return {
      status: "rejected",
      code: "event_id_reuse",
      message: `event ${event.eventId} was already applied with different content`,
    };
  }

  const expected = state.lastEventSequence + 1;
  const sequenceAccepted =
    state.events.length === 0
      ? event.sequence === 0 || event.sequence === 1
      : event.sequence === expected;
  if (!sequenceAccepted) {
    const ahead = event.sequence > expected;
    return {
      status: "rejected",
      code: ahead ? "sequence_gap" : "out_of_order",
      message: `event ${event.eventId} has sequence ${event.sequence}, expected ${expected}`,
    };
  }

  if ("scope" in event.payload && isPrivateScope(event.payload.scope)) {
    return {
      status: "rejected",
      code: "private_scope",
      message: `event ${event.eventId} carries the private scope ${event.payload.scope}`,
    };
  }

  if (event.type === "memory.proposed" && state.items.has(event.payload.memoryId)) {
    return {
      status: "rejected",
      code: "memory_id_reuse",
      message: `memory ${event.payload.memoryId} was already proposed by a different event`,
    };
  }

  mutate(state, event);
  state.events.push(event);
  state.eventIds.set(event.eventId, canonical);
  state.lastEventSequence = event.sequence;
  return { status: "ok", applied: 1 };
};

const snapshotOf = (state: ProjectionState): MemorySnapshot => {
  const items = [...state.items.values()]
    .map(cloneItem)
    .sort((left, right) => compare(left.id, right.id));
  const claims = [...state.claims.values()]
    .map(cloneClaim)
    .sort((left, right) => compare(left.id, right.id));
  const graph = projectGraph(claims, items);
  const conflicts = [...state.conflicts.values()]
    .map(cloneConflict)
    .sort((left, right) => compare(left.conflictSetId, right.conflictSetId));
  return {
    items,
    claims,
    entities: graph.entities,
    edges: graph.edges,
    conflicts,
    lastEventSequence: state.lastEventSequence,
  };
};

export const createMemoryProjection = (options?: {
  workspaceId?: WorkspaceId;
}): MemoryProjection => {
  const state: ProjectionState = {
    ...(options?.workspaceId === undefined ? {} : { workspaceId: options.workspaceId }),
    items: new Map(),
    claims: new Map(),
    conflicts: new Map(),
    events: [],
    eventIds: new Map(),
    lastEventSequence: 0,
    acknowledgedSequence: 0,
  };

  const apply = (event: MemoryEvent): ProjectionResult => {
    const outcome = applyToState(state, event);
    if (outcome.status !== "ok") {
      return { status: "rejected", code: outcome.code, message: outcome.message };
    }
    return { status: "ok", value: snapshotOf(state), applied: outcome.applied };
  };

  const applyBatch = (events: readonly MemoryEvent[]): ProjectionResult => {
    const candidate = cloneState(state);
    let applied = 0;
    for (const event of events) {
      const outcome = applyToState(candidate, event);
      if (outcome.status !== "ok") {
        return { status: "rejected", code: outcome.code, message: outcome.message };
      }
      applied += outcome.applied;
    }
    commitState(state, candidate);
    return { status: "ok", value: snapshotOf(state), applied };
  };

  const snapshot = (): MemorySnapshot => snapshotOf(state);

  const eventsAfter = (sequence: number): readonly MemoryEvent[] =>
    state.events.filter((event) => event.sequence > sequence).map(cloneEvent);

  const rebuild = (events: readonly MemoryEvent[]): MemorySnapshot => {
    const fresh = createMemoryProjection(options);
    for (const event of events) fresh.apply(event);
    return fresh.snapshot();
  };

  return { apply, applyBatch, snapshot, eventsAfter, rebuild };
};
