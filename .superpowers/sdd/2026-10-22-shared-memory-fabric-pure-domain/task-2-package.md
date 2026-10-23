# Review package (working tree, no commits)

## Tracked modifications


## Untracked files (full contents)

### NEW FILE: packages/memory-core/src/claims.ts

diff --git 1/packages/memory-core/src/claims.ts 2/packages/memory-core/src/claims.ts
new file mode 100644
index 00000000..e127057a
--- /dev/null
+++ 2/packages/memory-core/src/claims.ts
@@ -0,0 +1,23 @@
+import type { MemoryClaim } from "@codehaven/contracts";
+
+export type CanonicalClaimTuple = { subject: string; predicate: string; object: string };
+
+export const claimTuple = (claim: MemoryClaim): CanonicalClaimTuple => ({
+  subject: claim.subject.name,
+  predicate: claim.predicate,
+  object: typeof claim.object === "string" ? claim.object : claim.object.name,
+});
+
+export const claimTupleKey = (tuple: CanonicalClaimTuple): string =>
+  `${tuple.subject}|${tuple.predicate}|${tuple.object}`;
+
+export const claimsConflict = (left: MemoryClaim, right: MemoryClaim): boolean => {
+  if (left.status !== "active" || right.status !== "active") return false;
+  const leftTuple = claimTuple(left);
+  const rightTuple = claimTuple(right);
+  return (
+    leftTuple.subject === rightTuple.subject &&
+    leftTuple.predicate === rightTuple.predicate &&
+    leftTuple.object !== rightTuple.object
+  );
+};

### NEW FILE: packages/memory-core/src/conflicts.ts

diff --git 1/packages/memory-core/src/conflicts.ts 2/packages/memory-core/src/conflicts.ts
new file mode 100644
index 00000000..d92e4380
--- /dev/null
+++ 2/packages/memory-core/src/conflicts.ts
@@ -0,0 +1,69 @@
+import type { ConflictSetId, MemoryClaim, MemoryId, WorkspaceId } from "@codehaven/contracts";
+import { claimTuple } from "./claims.ts";
+import { deriveDeterministicId } from "./ids.ts";
+
+export interface MemoryConflictSet {
+  conflictSetId: ConflictSetId;
+  workspaceId: WorkspaceId;
+  subject: string;
+  predicate: string;
+  memoryIds: readonly MemoryId[];
+  status: "open" | "resolved";
+  openedAt: string;
+  acceptedMemoryId?: MemoryId;
+}
+
+const UNSCOPED_WORKSPACE = "00000000-0000-0000-0000-000000000000" as WorkspaceId;
+const UNSCOPED_OPENED_AT = "1970-01-01T00:00:00.000Z";
+
+type CompetingGroup = {
+  subject: string;
+  predicate: string;
+  objects: Set<string>;
+  memoryIds: Set<MemoryId>;
+};
+
+const groupCompetingClaims = (claims: readonly MemoryClaim[]): CompetingGroup[] => {
+  const groups = new Map<string, CompetingGroup>();
+
+  for (const claim of claims) {
+    if (claim.status !== "active") continue;
+    const tuple = claimTuple(claim);
+    const key = `${tuple.subject}|${tuple.predicate}`;
+    const group = groups.get(key);
+    if (group) {
+      group.objects.add(tuple.object);
+      group.memoryIds.add(claim.memoryId);
+      continue;
+    }
+    groups.set(key, {
+      subject: tuple.subject,
+      predicate: tuple.predicate,
+      objects: new Set([tuple.object]),
+      memoryIds: new Set([claim.memoryId]),
+    });
+  }
+
+  return [...groups.values()].filter((group) => group.objects.size > 1);
+};
+
+export const detectConflicts = (
+  claims: readonly MemoryClaim[],
+  options?: WorkspaceId | { workspaceId?: WorkspaceId; openedAt?: string },
+): readonly MemoryConflictSet[] => {
+  const resolved = typeof options === "string" ? { workspaceId: options } : options;
+  const workspaceId = resolved?.workspaceId ?? UNSCOPED_WORKSPACE;
+  const openedAt = resolved?.openedAt ?? UNSCOPED_OPENED_AT;
+
+  return groupCompetingClaims(claims).map((group) => ({
+    conflictSetId: deriveDeterministicId(
+      `conflict|${workspaceId}|${group.subject}|${group.predicate}`,
+    ) as ConflictSetId,
+    workspaceId,
+    subject: group.subject,
+    predicate: group.predicate,
+    memoryIds: [...group.memoryIds].sort(),
+    status: "open",
+    openedAt,
+  }));
+};

### NEW FILE: packages/memory-core/src/graph-projector.ts

diff --git 1/packages/memory-core/src/graph-projector.ts 2/packages/memory-core/src/graph-projector.ts
new file mode 100644
index 00000000..7e93e53f
--- /dev/null
+++ 2/packages/memory-core/src/graph-projector.ts
@@ -0,0 +1,136 @@
+import type {
+  MemoryClaim,
+  MemoryClaimId,
+  MemoryEntityId,
+  MemoryEntityKind,
+  MemoryId,
+  MemoryItem,
+  MemoryRelation,
+} from "@codehaven/contracts";
+import { claimTuple, claimTupleKey } from "./claims.ts";
+import { deriveEdgeId, deriveEntityId } from "./ids.ts";
+
+export interface MemoryEntity {
+  id: MemoryEntityId;
+  kind: MemoryEntityKind;
+  name: string;
+  label?: string;
+}
+
+export interface MemoryGraphEdge {
+  id: string;
+  from: MemoryEntityId;
+  relation: MemoryRelation;
+  to: MemoryEntityId;
+  claimIds: readonly MemoryClaimId[];
+  memoryIds: readonly MemoryId[];
+  confidence: number;
+  provenance: "confirmed" | "inferred";
+  current: boolean;
+  validFrom?: string;
+  validTo?: string;
+}
+
+const BARE_OBJECT_KIND: MemoryEntityKind = "resource";
+
+type EdgeGroup = {
+  key: string;
+  relation: MemoryRelation;
+  fromName: string;
+  fromKind: MemoryEntityKind;
+  toName: string;
+  toKind: MemoryEntityKind;
+  claims: MemoryClaim[];
+};
+
+const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
+
+const smallestKind = (left: MemoryEntityKind, right: MemoryEntityKind): MemoryEntityKind =>
+  compare(left, right) <= 0 ? left : right;
+
+const isSettled = (item: MemoryItem | undefined): boolean =>
+  item !== undefined && (item.status === "approved" || item.status === "refreshed");
+
+export const projectGraph = (
+  claims: readonly MemoryClaim[],
+  items: readonly MemoryItem[],
+): { entities: readonly MemoryEntity[]; edges: readonly MemoryGraphEdge[] } => {
+  const itemById = new Map<MemoryId, MemoryItem>(items.map((item) => [item.id, item]));
+  const entities = new Map<MemoryEntityId, MemoryEntity>();
+  const groups = new Map<string, EdgeGroup>();
+
+  const addEntity = (kind: MemoryEntityKind, name: string): void => {
+    const id = deriveEntityId({ kind, name });
+    if (entities.has(id)) return;
+    entities.set(id, { id, kind, name });
+  };
+
+  for (const claim of claims) {
+    const tuple = claimTuple(claim);
+    const key = claimTupleKey(tuple);
+    const toKind = typeof claim.object === "string" ? BARE_OBJECT_KIND : claim.object.kind;
+
+    addEntity(claim.subject.kind, claim.subject.name);
+    addEntity(toKind, tuple.object);
+
+    const group = groups.get(key);
+    if (group) {
+      group.fromKind = smallestKind(group.fromKind, claim.subject.kind);
+      group.toKind = smallestKind(group.toKind, toKind);
+      group.claims.push(claim);
+      continue;
+    }
+
+    groups.set(key, {
+      key,
+      relation: claim.predicate,
+      fromName: tuple.subject,
+      fromKind: claim.subject.kind,
+      toName: tuple.object,
+      toKind,
+      claims: [claim],
+    });
+  }
+
+  const edges = [...groups.values()].map((group) => {
+    const backing = group.claims;
+    const validFrom = backing
+      .map((claim) => claim.validFrom)
+      .filter((value): value is string => value !== undefined)
+      .sort(compare)[0];
+
+    return {
+      id: deriveEdgeId(group.key),
+      from: deriveEntityId({ kind: group.fromKind, name: group.fromName }),
+      relation: group.relation,
+      to: deriveEntityId({ kind: group.toKind, name: group.toName }),
+      claimIds: backing.map((claim) => claim.id).sort(compare),
+      memoryIds: [...new Set(backing.map((claim) => claim.memoryId))].sort(compare),
+      confidence: backing.reduce((highest, claim) => Math.max(highest, claim.confidence), 0),
+      provenance: backing.every((claim) => isSettled(itemById.get(claim.memoryId)))
+        ? ("confirmed" as const)
+        : ("inferred" as const),
+      current: backing.some(
+        (claim) => claim.status === "active" && isSettled(itemById.get(claim.memoryId)),
+      ),
+      ...(validFrom === undefined ? {} : { validFrom }),
+    };
+  });
+
+  const sortedEntities = [...entities.values()].sort(
+    (left, right) =>
+      compare(left.kind, right.kind) ||
+      compare(left.name, right.name) ||
+      compare(left.id, right.id),
+  );
+
+  const sortedEdges = [...edges].sort(
+    (left, right) =>
+      compare(left.relation, right.relation) ||
+      compare(left.from, right.from) ||
+      compare(left.to, right.to) ||
+      compare(left.id, right.id),
+  );
+
+  return { entities: sortedEntities, edges: sortedEdges };
+};

### NEW FILE: packages/memory-core/src/ids.ts

diff --git 1/packages/memory-core/src/ids.ts 2/packages/memory-core/src/ids.ts
new file mode 100644
index 00000000..43767968
--- /dev/null
+++ 2/packages/memory-core/src/ids.ts
@@ -0,0 +1,26 @@
+import { createHash } from "node:crypto";
+import type {
+  MemoryClaimId,
+  MemoryEntityId,
+  MemoryEntityKind,
+  MemoryId,
+} from "@codehaven/contracts";
+
+export const deriveDeterministicId = (canonical: string): string => {
+  const hex = createHash("sha256").update(canonical, "utf8").digest("hex").slice(0, 32);
+  return [
+    hex.slice(0, 8),
+    hex.slice(8, 12),
+    hex.slice(12, 16),
+    hex.slice(16, 20),
+    hex.slice(20, 32),
+  ].join("-");
+};
+
+export const deriveEntityId = (entity: { kind: MemoryEntityKind; name: string }): MemoryEntityId =>
+  deriveDeterministicId(`entity|${entity.kind}|${entity.name}`) as MemoryEntityId;
+
+export const deriveClaimId = (memoryId: MemoryId, tupleKey: string): MemoryClaimId =>
+  deriveDeterministicId(`claim|${memoryId}|${tupleKey}`) as MemoryClaimId;
+
+export const deriveEdgeId = (tupleKey: string): string => deriveDeterministicId(`edge|${tupleKey}`);

### NEW FILE: packages/memory-core/src/policy.ts

diff --git 1/packages/memory-core/src/policy.ts 2/packages/memory-core/src/policy.ts
new file mode 100644
index 00000000..56c73c78
--- /dev/null
+++ 2/packages/memory-core/src/policy.ts
@@ -0,0 +1,43 @@
+import type { MemoryActorRef, MemoryItem, MemoryScope, UserId } from "@codehaven/contracts";
+
+export interface MemoryPolicy {
+  canRead(actor: MemoryActorRef, item: MemoryItem): boolean;
+  canPropose(actor: MemoryActorRef, scope: MemoryScope): boolean;
+  canApprove(actor: MemoryActorRef, item: MemoryItem): boolean;
+  canArchive(actor: MemoryActorRef, item: MemoryItem): boolean;
+}
+
+const canSettle = (actor: MemoryActorRef): boolean =>
+  actor.kind === "user" || actor.kind === "system";
+
+export const createDefaultMemoryPolicy = (options?: { ownerUserId?: UserId }): MemoryPolicy => {
+  const ownerUserId = options?.ownerUserId;
+
+  const canRead = (actor: MemoryActorRef, item: MemoryItem): boolean => {
+    switch (item.scope) {
+      case "workspace_shared":
+      case "session_shared":
+        return true;
+      case "user_private":
+      case "portable_user": {
+        const itemOwner = item.author.ownerUserId;
+        if (itemOwner === undefined) return false;
+        if (ownerUserId !== undefined && ownerUserId !== itemOwner) return false;
+        return actor.ownerUserId === itemOwner;
+      }
+      case "agent_private": {
+        const itemLane = item.author.laneId;
+        if (itemLane === undefined) return false;
+        if (actor.kind !== "agent" && actor.kind !== "agent_instance") return false;
+        return actor.laneId === itemLane;
+      }
+    }
+  };
+
+  return {
+    canRead,
+    canPropose: (_actor: MemoryActorRef, _scope: MemoryScope): boolean => true,
+    canApprove: (actor: MemoryActorRef, _item: MemoryItem): boolean => canSettle(actor),
+    canArchive: (actor: MemoryActorRef, _item: MemoryItem): boolean => canSettle(actor),
+  };
+};

### NEW FILE: packages/memory-core/src/replay.ts

diff --git 1/packages/memory-core/src/replay.ts 2/packages/memory-core/src/replay.ts
new file mode 100644
index 00000000..50f13419
--- /dev/null
+++ 2/packages/memory-core/src/replay.ts
@@ -0,0 +1,479 @@
+import type {
+  ConflictSetId,
+  EventId,
+  MemoryClaim,
+  MemoryClaimInput,
+  MemoryEvent,
+  MemoryId,
+  MemoryItem,
+  MemoryScope,
+  MemorySourceRef,
+  MemoryStatus,
+  WorkspaceId,
+} from "@codehaven/contracts";
+import { claimTupleKey } from "./claims.ts";
+import { detectConflicts, type MemoryConflictSet } from "./conflicts.ts";
+import { type MemoryEntity, type MemoryGraphEdge, projectGraph } from "./graph-projector.ts";
+import { deriveClaimId } from "./ids.ts";
+
+export type ProjectionRejectionCode =
+  | "duplicate_event"
+  | "event_id_reuse"
+  | "sequence_gap"
+  | "out_of_order"
+  | "private_scope";
+
+export type ProjectionResult =
+  | { status: "ok"; value: MemorySnapshot; applied: number }
+  | { status: "rejected"; code: ProjectionRejectionCode; message: string };
+
+export interface MemorySnapshot {
+  items: readonly MemoryItem[];
+  claims: readonly MemoryClaim[];
+  entities: readonly MemoryEntity[];
+  edges: readonly MemoryGraphEdge[];
+  conflicts: readonly MemoryConflictSet[];
+  lastEventSequence: number;
+}
+
+export interface MemoryProjection {
+  apply(event: MemoryEvent): ProjectionResult;
+  applyBatch(events: readonly MemoryEvent[]): ProjectionResult;
+  snapshot(): MemorySnapshot;
+  eventsAfter(sequence: number): readonly MemoryEvent[];
+  rebuild(events: readonly MemoryEvent[]): MemorySnapshot;
+}
+
+type ContentEvent = Extract<
+  MemoryEvent,
+  { type: "memory.proposed" | "memory.approved" | "memory.edited" | "memory.refreshed" }
+>;
+type ContentPayload = ContentEvent["payload"];
+type TransitionEvent = Extract<
+  MemoryEvent,
+  {
+    type:
+      | "memory.rejected"
+      | "memory.superseded"
+      | "memory.possibly_stale"
+      | "memory.stale_confirmed"
+      | "memory.archived"
+      | "memory.conflict_opened"
+      | "memory.conflict_resolved";
+  }
+>;
+type TransitionPayload = TransitionEvent["payload"];
+
+type ProjectionState = {
+  workspaceId?: WorkspaceId;
+  items: Map<MemoryId, MemoryItem>;
+  claims: Map<string, MemoryClaim>;
+  conflicts: Map<ConflictSetId, MemoryConflictSet>;
+  events: MemoryEvent[];
+  eventIds: Map<EventId, string>;
+  lastEventSequence: number;
+  acknowledgedSequence: number;
+};
+
+type ApplyOutcome =
+  | { status: "ok"; applied: number }
+  | { status: "rejected"; code: ProjectionRejectionCode; message: string };
+
+const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
+
+const canonicalJson = (value: unknown): string => {
+  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
+  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
+  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
+    compare(left, right),
+  );
+  return `{${entries
+    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
+    .join(",")}}`;
+};
+
+const cloneItem = (item: MemoryItem): MemoryItem => ({
+  ...item,
+  author: { ...item.author },
+  sourceRefs: item.sourceRefs.map((ref) => ({ ...ref })),
+  anchors: item.anchors.map((anchor) => ({ ...anchor })),
+});
+
+const cloneClaim = (claim: MemoryClaim): MemoryClaim => ({
+  ...claim,
+  subject: { ...claim.subject },
+  object: typeof claim.object === "string" ? claim.object : { ...claim.object },
+  sourceRefs: claim.sourceRefs.map((ref) => ({ ...ref })),
+});
+
+const cloneConflict = (conflict: MemoryConflictSet): MemoryConflictSet => ({
+  ...conflict,
+  memoryIds: [...conflict.memoryIds],
+});
+
+const cloneEvent = (event: MemoryEvent): MemoryEvent =>
+  JSON.parse(JSON.stringify(event)) as MemoryEvent;
+
+const cloneState = (state: ProjectionState): ProjectionState => ({
+  ...(state.workspaceId === undefined ? {} : { workspaceId: state.workspaceId }),
+  items: new Map(state.items),
+  claims: new Map(state.claims),
+  conflicts: new Map(state.conflicts),
+  events: [...state.events],
+  eventIds: new Map(state.eventIds),
+  lastEventSequence: state.lastEventSequence,
+  acknowledgedSequence: state.acknowledgedSequence,
+});
+
+const commitState = (target: ProjectionState, source: ProjectionState): void => {
+  if (source.workspaceId === undefined) {
+    delete target.workspaceId;
+  } else {
+    target.workspaceId = source.workspaceId;
+  }
+  target.items = source.items;
+  target.claims = source.claims;
+  target.conflicts = source.conflicts;
+  target.events = source.events;
+  target.eventIds = source.eventIds;
+  target.lastEventSequence = source.lastEventSequence;
+  target.acknowledgedSequence = source.acknowledgedSequence;
+};
+
+const carriesWorkspace = (scope: MemoryScope): boolean =>
+  scope === "workspace_shared" || scope === "session_shared";
+
+const isPrivateScope = (scope: MemoryScope): boolean =>
+  scope === "agent_private" || scope === "user_private";
+
+const claimKey = (input: MemoryClaimInput): string =>
+  claimTupleKey({
+    subject: input.subject.name,
+    predicate: input.predicate,
+    object: typeof input.object === "string" ? input.object : input.object.name,
+  });
+
+const buildClaims = (
+  event: MemoryEvent,
+  memoryId: MemoryId,
+  inputs: readonly MemoryClaimInput[],
+  confidence: number,
+  sourceRefs: readonly MemorySourceRef[],
+): MemoryClaim[] =>
+  inputs.map((input) => ({
+    id: deriveClaimId(memoryId, claimKey(input)),
+    memoryId,
+    subject: input.subject,
+    predicate: input.predicate,
+    object: input.object,
+    confidence,
+    validFrom: event.occurredAt,
+    status: "active" as const,
+    sourceRefs: [...sourceRefs],
+  }));
+
+const replaceClaims = (
+  state: ProjectionState,
+  event: MemoryEvent,
+  memoryId: MemoryId,
+  inputs: readonly MemoryClaimInput[],
+  confidence: number,
+  sourceRefs: readonly MemorySourceRef[],
+): void => {
+  for (const [id, claim] of state.claims) {
+    if (claim.memoryId === memoryId) state.claims.delete(id);
+  }
+  for (const claim of buildClaims(event, memoryId, inputs, confidence, sourceRefs)) {
+    state.claims.set(claim.id, claim);
+  }
+};
+
+const setClaimStatus = (
+  state: ProjectionState,
+  memoryId: MemoryId,
+  status: MemoryClaim["status"],
+): void => {
+  for (const [id, claim] of state.claims) {
+    if (claim.memoryId !== memoryId) continue;
+    state.claims.set(id, { ...claim, status });
+  }
+};
+
+const applyContent = (state: ProjectionState, event: ContentEvent): void => {
+  const payload: ContentPayload = event.payload;
+  const existing = state.items.get(payload.memoryId);
+
+  const status: MemoryStatus =
+    event.type === "memory.proposed"
+      ? "proposed"
+      : event.type === "memory.approved"
+        ? "approved"
+        : event.type === "memory.refreshed"
+          ? "refreshed"
+          : (existing?.status ?? payload.status);
+
+  const author =
+    event.type === "memory.edited" ? (existing?.author ?? payload.actor) : payload.actor;
+
+  const item: MemoryItem = {
+    id: payload.memoryId,
+    schemaVersion: 1,
+    ...(carriesWorkspace(payload.scope) ? { workspaceId: event.workspaceId } : {}),
+    ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
+    scope: payload.scope,
+    kind: payload.kind,
+    statement: payload.statement,
+    status,
+    confidence: payload.confidence,
+    author,
+    proposedBy: existing?.proposedBy ?? payload.actor,
+    sourceRefs: [...payload.sourceRefs],
+    anchors: [...payload.anchors],
+    ...(payload.supersedesMemoryId === undefined
+      ? {}
+      : { supersedesMemoryId: payload.supersedesMemoryId }),
+    createdAt: existing?.createdAt ?? event.occurredAt,
+    updatedAt: event.occurredAt,
+  };
+
+  state.items.set(payload.memoryId, item);
+  replaceClaims(
+    state,
+    event,
+    payload.memoryId,
+    payload.claims,
+    payload.confidence,
+    payload.sourceRefs,
+  );
+
+  if (event.type === "memory.refreshed" && payload.supersedesMemoryId !== undefined) {
+    setClaimStatus(state, payload.supersedesMemoryId, "stale");
+  }
+};
+
+const applyTransition = (state: ProjectionState, event: TransitionEvent): void => {
+  const payload: TransitionPayload = event.payload;
+  const existing = state.items.get(payload.memoryId);
+  if (!existing) return;
+
+  const status: MemoryStatus | undefined =
+    event.type === "memory.rejected"
+      ? "rejected"
+      : event.type === "memory.superseded"
+        ? "superseded"
+        : event.type === "memory.possibly_stale"
+          ? "possibly_stale"
+          : event.type === "memory.stale_confirmed"
+            ? "stale"
+            : event.type === "memory.archived"
+              ? "archived"
+              : undefined;
+
+  state.items.set(payload.memoryId, {
+    ...existing,
+    ...(status === undefined ? {} : { status }),
+    ...(payload.sourceRefs === undefined ? {} : { sourceRefs: [...payload.sourceRefs] }),
+    ...(payload.supersedesMemoryId === undefined
+      ? {}
+      : { supersedesMemoryId: payload.supersedesMemoryId }),
+    ...(payload.conflictSetId === undefined ? {} : { conflictSetId: payload.conflictSetId }),
+    updatedAt: event.occurredAt,
+  });
+
+  if (event.type === "memory.superseded") setClaimStatus(state, payload.memoryId, "superseded");
+  if (event.type === "memory.possibly_stale") {
+    setClaimStatus(state, payload.memoryId, "possibly_stale");
+  }
+  if (event.type === "memory.stale_confirmed") setClaimStatus(state, payload.memoryId, "stale");
+};
+
+const applyConflict = (state: ProjectionState, event: TransitionEvent): void => {
+  const payload: TransitionPayload = event.payload;
+  const workspaceId = state.workspaceId ?? event.workspaceId;
+  const activeClaims = [...state.claims.values()].filter((claim) => claim.status === "active");
+  const competing = detectConflicts(activeClaims, {
+    workspaceId,
+    openedAt: event.occurredAt,
+  });
+
+  if (event.type === "memory.conflict_opened") {
+    for (const conflict of competing) {
+      if (!conflict.memoryIds.includes(payload.memoryId)) continue;
+      const conflictSetId = payload.conflictSetId ?? conflict.conflictSetId;
+      const opened = state.conflicts.get(conflictSetId);
+      state.conflicts.set(conflictSetId, {
+        conflictSetId,
+        workspaceId,
+        subject: conflict.subject,
+        predicate: conflict.predicate,
+        memoryIds: conflict.memoryIds,
+        status: "open",
+        openedAt: opened?.openedAt ?? event.occurredAt,
+      });
+      const item = state.items.get(payload.memoryId);
+      if (item) {
+        state.items.set(payload.memoryId, {
+          ...item,
+          conflictSetId,
+          updatedAt: event.occurredAt,
+        });
+      }
+    }
+    return;
+  }
+
+  const known =
+    payload.conflictSetId === undefined ? undefined : state.conflicts.get(payload.conflictSetId);
+  const target =
+    known ?? competing.find((conflict) => conflict.memoryIds.includes(payload.memoryId));
+  if (!target) return;
+
+  const conflictSetId = payload.conflictSetId ?? target.conflictSetId;
+  const opened = state.conflicts.get(conflictSetId);
+  state.conflicts.set(conflictSetId, {
+    conflictSetId,
+    workspaceId,
+    subject: target.subject,
+    predicate: target.predicate,
+    memoryIds: target.memoryIds,
+    status: "resolved",
+    openedAt: opened?.openedAt ?? event.occurredAt,
+    ...(payload.acceptedMemoryId === undefined
+      ? {}
+      : { acceptedMemoryId: payload.acceptedMemoryId }),
+  });
+};
+
+const mutate = (state: ProjectionState, event: MemoryEvent): void => {
+  switch (event.type) {
+    case "memory.proposed":
+    case "memory.approved":
+    case "memory.edited":
+    case "memory.refreshed":
+      applyContent(state, event);
+      return;
+    case "memory.rejected":
+    case "memory.superseded":
+    case "memory.possibly_stale":
+    case "memory.stale_confirmed":
+    case "memory.archived":
+    case "memory.conflict_opened":
+    case "memory.conflict_resolved":
+      applyTransition(state, event);
+      if (event.type === "memory.conflict_opened" || event.type === "memory.conflict_resolved") {
+        applyConflict(state, event);
+      }
+      return;
+    case "memory.cursor_acknowledged":
+      state.acknowledgedSequence = Math.max(state.acknowledgedSequence, event.payload.sequence);
+      return;
+  }
+};
+
+const applyToState = (state: ProjectionState, event: MemoryEvent): ApplyOutcome => {
+  const canonical = canonicalJson(event);
+  const appliedCanonical = state.eventIds.get(event.eventId);
+  if (appliedCanonical !== undefined) {
+    if (appliedCanonical === canonical) return { status: "ok", applied: 0 };
+    return {
+      status: "rejected",
+      code: "event_id_reuse",
+      message: `event ${event.eventId} was already applied with different content`,
+    };
+  }
+
+  const expected = state.lastEventSequence + 1;
+  if (event.sequence !== expected) {
+    const ahead = event.sequence > expected;
+    return {
+      status: "rejected",
+      code: ahead ? "sequence_gap" : "out_of_order",
+      message: `event ${event.eventId} has sequence ${event.sequence}, expected ${expected}`,
+    };
+  }
+
+  if ("scope" in event.payload && isPrivateScope(event.payload.scope)) {
+    return {
+      status: "rejected",
+      code: "private_scope",
+      message: `event ${event.eventId} carries the private scope ${event.payload.scope}`,
+    };
+  }
+
+  mutate(state, event);
+  state.events.push(event);
+  state.eventIds.set(event.eventId, canonical);
+  state.lastEventSequence = event.sequence;
+  return { status: "ok", applied: 1 };
+};
+
+const snapshotOf = (state: ProjectionState): MemorySnapshot => {
+  const items = [...state.items.values()]
+    .map(cloneItem)
+    .sort((left, right) => compare(left.id, right.id));
+  const claims = [...state.claims.values()]
+    .map(cloneClaim)
+    .sort((left, right) => compare(left.id, right.id));
+  const graph = projectGraph(claims, items);
+  const conflicts = [...state.conflicts.values()]
+    .map(cloneConflict)
+    .sort((left, right) => compare(left.conflictSetId, right.conflictSetId));
+  return {
+    items,
+    claims,
+    entities: graph.entities,
+    edges: graph.edges,
+    conflicts,
+    lastEventSequence: state.lastEventSequence,
+  };
+};
+
+export const createMemoryProjection = (options?: {
+  workspaceId?: WorkspaceId;
+}): MemoryProjection => {
+  const state: ProjectionState = {
+    ...(options?.workspaceId === undefined ? {} : { workspaceId: options.workspaceId }),
+    items: new Map(),
+    claims: new Map(),
+    conflicts: new Map(),
+    events: [],
+    eventIds: new Map(),
+    lastEventSequence: 0,
+    acknowledgedSequence: 0,
+  };
+
+  const apply = (event: MemoryEvent): ProjectionResult => {
+    const outcome = applyToState(state, event);
+    if (outcome.status !== "ok") {
+      return { status: "rejected", code: outcome.code, message: outcome.message };
+    }
+    return { status: "ok", value: snapshotOf(state), applied: outcome.applied };
+  };
+
+  const applyBatch = (events: readonly MemoryEvent[]): ProjectionResult => {
+    const candidate = cloneState(state);
+    let applied = 0;
+    for (const event of events) {
+      const outcome = applyToState(candidate, event);
+      if (outcome.status !== "ok") {
+        return { status: "rejected", code: outcome.code, message: outcome.message };
+      }
+      applied += outcome.applied;
+    }
+    commitState(state, candidate);
+    return { status: "ok", value: snapshotOf(state), applied };
+  };
+
+  const snapshot = (): MemorySnapshot => snapshotOf(state);
+
+  const eventsAfter = (sequence: number): readonly MemoryEvent[] =>
+    state.events.filter((event) => event.sequence > sequence).map(cloneEvent);
+
+  const rebuild = (events: readonly MemoryEvent[]): MemorySnapshot => {
+    const fresh = createMemoryProjection(options);
+    for (const event of events) fresh.apply(event);
+    return fresh.snapshot();
+  };
+
+  return { apply, applyBatch, snapshot, eventsAfter, rebuild };
+};

### NEW FILE: packages/memory-core/test/claims.test.ts

diff --git 1/packages/memory-core/test/claims.test.ts 2/packages/memory-core/test/claims.test.ts
new file mode 100644
index 00000000..b04d25f9
--- /dev/null
+++ 2/packages/memory-core/test/claims.test.ts
@@ -0,0 +1,97 @@
+import assert from "node:assert/strict";
+import test from "node:test";
+import type { MemoryClaim, MemoryClaimId, MemoryId, MemoryRelation } from "@codehaven/contracts";
+import { claimsConflict, claimTuple, claimTupleKey } from "../src/claims.ts";
+
+const MEMORY_A = "30000000-0000-4000-8000-000000000010" as MemoryId;
+const MEMORY_B = "30000000-0000-4000-8000-000000000011" as MemoryId;
+
+const buildClaim = (input: {
+  id: string;
+  memoryId?: MemoryId;
+  object: MemoryClaim["object"];
+  status: MemoryClaim["status"];
+  predicate?: MemoryRelation;
+  subject?: string;
+}): MemoryClaim => ({
+  id: input.id as MemoryClaimId,
+  memoryId: input.memoryId ?? MEMORY_A,
+  subject: { kind: "workspace", name: input.subject ?? "codehaven" },
+  predicate: input.predicate ?? "works_on",
+  object: input.object,
+  confidence: 0.8,
+  status: input.status,
+  sourceRefs: [],
+});
+
+const BIOME = { kind: "resource" as const, name: "biome" };
+const ESLINT = { kind: "resource" as const, name: "eslint" };
+
+test("a claim tuple normalizes subject, predicate, and object", () => {
+  const reference = buildClaim({
+    id: "40000000-0000-4000-8000-000000000001",
+    object: BIOME,
+    status: "active",
+  });
+  assert.deepEqual(claimTuple(reference), {
+    subject: "codehaven",
+    predicate: "works_on",
+    object: "biome",
+  });
+  assert.equal(claimTupleKey(claimTuple(reference)), "codehaven|works_on|biome");
+
+  const bare = buildClaim({
+    id: "40000000-0000-4000-8000-000000000002",
+    object: "biome",
+    status: "active",
+  });
+  assert.deepEqual(claimTuple(bare), claimTuple(reference));
+  assert.equal(claimTupleKey(claimTuple(bare)), "codehaven|works_on|biome");
+});
+
+test("two claims with different objects conflict", () => {
+  const left = buildClaim({
+    id: "40000000-0000-4000-8000-000000000003",
+    object: BIOME,
+    status: "active",
+  });
+  const right = buildClaim({
+    id: "40000000-0000-4000-8000-000000000004",
+    memoryId: MEMORY_B,
+    object: ESLINT,
+    status: "active",
+  });
+  assert.equal(claimsConflict(left, right), true);
+  assert.equal(claimsConflict(right, left), true);
+});
+
+test("two claims with the same object do not conflict", () => {
+  const left = buildClaim({
+    id: "40000000-0000-4000-8000-000000000005",
+    object: BIOME,
+    status: "active",
+  });
+  const right = buildClaim({
+    id: "40000000-0000-4000-8000-000000000006",
+    memoryId: MEMORY_B,
+    object: BIOME,
+    status: "active",
+  });
+  assert.equal(claimsConflict(left, right), false);
+});
+
+test("a stale claim does not conflict", () => {
+  const left = buildClaim({
+    id: "40000000-0000-4000-8000-000000000007",
+    object: BIOME,
+    status: "stale",
+  });
+  const right = buildClaim({
+    id: "40000000-0000-4000-8000-000000000008",
+    memoryId: MEMORY_B,
+    object: ESLINT,
+    status: "active",
+  });
+  assert.equal(claimsConflict(left, right), false);
+  assert.equal(claimsConflict(right, left), false);
+});

### NEW FILE: packages/memory-core/test/conflicts.test.ts

diff --git 1/packages/memory-core/test/conflicts.test.ts 2/packages/memory-core/test/conflicts.test.ts
new file mode 100644
index 00000000..aaea7985
--- /dev/null
+++ 2/packages/memory-core/test/conflicts.test.ts
@@ -0,0 +1,129 @@
+import assert from "node:assert/strict";
+import test from "node:test";
+import type {
+  MemoryClaim,
+  MemoryClaimId,
+  MemoryId,
+  MemoryRelation,
+  WorkspaceId,
+} from "@codehaven/contracts";
+import { detectConflicts } from "../src/conflicts.ts";
+
+const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
+const MEMORY_A = "30000000-0000-4000-8000-000000000020" as MemoryId;
+const MEMORY_B = "30000000-0000-4000-8000-000000000021" as MemoryId;
+const MEMORY_C = "30000000-0000-4000-8000-000000000022" as MemoryId;
+
+const buildClaim = (input: {
+  id: string;
+  memoryId: MemoryId;
+  object: MemoryClaim["object"];
+  status: MemoryClaim["status"];
+  predicate?: MemoryRelation;
+  subject?: string;
+}): MemoryClaim => ({
+  id: input.id as MemoryClaimId,
+  memoryId: input.memoryId,
+  subject: { kind: "workspace", name: input.subject ?? "codehaven" },
+  predicate: input.predicate ?? "works_on",
+  object: input.object,
+  confidence: 0.8,
+  status: input.status,
+  sourceRefs: [],
+});
+
+const BIOME = { kind: "resource" as const, name: "biome" };
+const ESLINT = { kind: "resource" as const, name: "eslint" };
+const PRETTIER = { kind: "resource" as const, name: "prettier" };
+
+test("competing active claims produce one conflict set", () => {
+  const claims = [
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000011",
+      memoryId: MEMORY_A,
+      object: BIOME,
+      status: "active",
+    }),
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000012",
+      memoryId: MEMORY_B,
+      object: ESLINT,
+      status: "active",
+    }),
+  ];
+  const conflicts = detectConflicts(claims, { workspaceId: WORKSPACE });
+  assert.equal(conflicts.length, 1);
+  const conflict = conflicts[0];
+  assert.equal(conflict?.subject, "codehaven");
+  assert.equal(conflict?.predicate, "works_on");
+  assert.equal(conflict?.workspaceId, WORKSPACE);
+  assert.equal(conflict?.status, "open");
+  assert.equal(conflict?.memoryIds.length, 2);
+});
+
+test("a conflict set id is stable when a second claim joins", () => {
+  const first = buildClaim({
+    id: "40000000-0000-4000-8000-000000000013",
+    memoryId: MEMORY_A,
+    object: BIOME,
+    status: "active",
+  });
+  const second = buildClaim({
+    id: "40000000-0000-4000-8000-000000000014",
+    memoryId: MEMORY_B,
+    object: ESLINT,
+    status: "active",
+  });
+  const third = buildClaim({
+    id: "40000000-0000-4000-8000-000000000015",
+    memoryId: MEMORY_C,
+    object: PRETTIER,
+    status: "active",
+  });
+  const before = detectConflicts([first, second], { workspaceId: WORKSPACE })[0];
+  const after = detectConflicts([first, second, third], { workspaceId: WORKSPACE })[0];
+  assert.ok(before);
+  assert.ok(after);
+  assert.equal(after?.conflictSetId, before?.conflictSetId);
+  assert.equal(after?.memoryIds.length, 3);
+});
+
+test("a conflict set lists the competing memory ids sorted", () => {
+  const claims = [
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000016",
+      memoryId: MEMORY_C,
+      object: BIOME,
+      status: "active",
+    }),
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000017",
+      memoryId: MEMORY_A,
+      object: ESLINT,
+      status: "active",
+    }),
+  ];
+  const conflict = detectConflicts(claims, { workspaceId: WORKSPACE })[0];
+  assert.deepEqual(conflict?.memoryIds, [MEMORY_A, MEMORY_C]);
+});
+
+test("claims with distinct predicates do not conflict", () => {
+  const claims = [
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000018",
+      memoryId: MEMORY_A,
+      object: BIOME,
+      status: "active",
+      predicate: "works_on",
+    }),
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000019",
+      memoryId: MEMORY_B,
+      object: ESLINT,
+      status: "active",
+      predicate: "depends_on",
+    }),
+  ];
+  assert.deepEqual(detectConflicts(claims, { workspaceId: WORKSPACE }), []);
+  assert.deepEqual(detectConflicts([]), []);
+});

### NEW FILE: packages/memory-core/test/graph-projector.test.ts

diff --git 1/packages/memory-core/test/graph-projector.test.ts 2/packages/memory-core/test/graph-projector.test.ts
new file mode 100644
index 00000000..c6422830
--- /dev/null
+++ 2/packages/memory-core/test/graph-projector.test.ts
@@ -0,0 +1,213 @@
+import assert from "node:assert/strict";
+import test from "node:test";
+import type {
+  MemoryActorRef,
+  MemoryClaim,
+  MemoryClaimId,
+  MemoryId,
+  MemoryItem,
+  MemoryRelation,
+  MemoryStatus,
+  UserId,
+} from "@codehaven/contracts";
+import { projectGraph } from "../src/graph-projector.ts";
+
+const USER = "10000000-0000-4000-8000-000000000003" as UserId;
+const MEMORY_A = "30000000-0000-4000-8000-000000000040" as MemoryId;
+const MEMORY_B = "30000000-0000-4000-8000-000000000041" as MemoryId;
+
+const author: MemoryActorRef = { actorId: USER, kind: "user", ownerUserId: USER };
+
+const buildItem = (input: {
+  id: MemoryId;
+  status: MemoryStatus;
+  confidence?: number;
+}): MemoryItem => ({
+  id: input.id,
+  schemaVersion: 1,
+  workspaceId: "10000000-0000-4000-8000-000000000001" as MemoryItem["workspaceId"],
+  scope: "workspace_shared",
+  kind: "fact",
+  statement: "the workspace lints with biome",
+  status: input.status,
+  confidence: input.confidence ?? 0.8,
+  author,
+  sourceRefs: [],
+  anchors: [],
+  createdAt: "2026-10-22T10:00:00.000Z",
+  updatedAt: "2026-10-22T10:00:00.000Z",
+});
+
+const buildClaim = (input: {
+  id: string;
+  memoryId: MemoryId;
+  subject: { kind: "workspace" | "file"; name: string };
+  predicate?: MemoryRelation;
+  object: MemoryClaim["object"];
+  status?: MemoryClaim["status"];
+  confidence?: number;
+}): MemoryClaim => ({
+  id: input.id as MemoryClaimId,
+  memoryId: input.memoryId,
+  subject: input.subject,
+  predicate: input.predicate ?? "works_on",
+  object: input.object,
+  confidence: input.confidence ?? 0.8,
+  status: input.status ?? "active",
+  sourceRefs: [],
+});
+
+const BIOME = { kind: "resource" as const, name: "biome" };
+
+test("two memories asserting the same tuple converge on one edge", () => {
+  const claims = [
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000031",
+      memoryId: MEMORY_A,
+      subject: { kind: "workspace", name: "codehaven" },
+      object: BIOME,
+    }),
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000032",
+      memoryId: MEMORY_B,
+      subject: { kind: "workspace", name: "codehaven" },
+      object: BIOME,
+    }),
+  ];
+  const items = [
+    buildItem({ id: MEMORY_A, status: "approved" }),
+    buildItem({ id: MEMORY_B, status: "approved" }),
+  ];
+  const graph = projectGraph(claims, items);
+  assert.equal(graph.edges.length, 1);
+  const edge = graph.edges[0];
+  assert.equal(edge?.claimIds.length, 2);
+  assert.deepEqual(edge?.memoryIds, [MEMORY_A, MEMORY_B]);
+  assert.equal(edge?.current, true);
+  assert.equal(edge?.provenance, "confirmed");
+  assert.equal(graph.entities.length, 2);
+});
+
+test("a proposed claim produces no current edge", () => {
+  const claims = [
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000033",
+      memoryId: MEMORY_A,
+      subject: { kind: "workspace", name: "codehaven" },
+      object: BIOME,
+    }),
+  ];
+  const items = [buildItem({ id: MEMORY_A, status: "proposed" })];
+  const graph = projectGraph(claims, items);
+  assert.equal(graph.edges.length, 1);
+  assert.equal(graph.edges[0]?.current, false);
+  assert.equal(graph.edges[0]?.provenance, "inferred");
+});
+
+test("a stale claim produces no current edge", () => {
+  const claims = [
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000034",
+      memoryId: MEMORY_A,
+      subject: { kind: "workspace", name: "codehaven" },
+      object: BIOME,
+      status: "stale",
+    }),
+  ];
+  const items = [buildItem({ id: MEMORY_A, status: "approved" })];
+  const graph = projectGraph(claims, items);
+  assert.equal(graph.edges.length, 1);
+  assert.equal(graph.edges[0]?.current, false);
+});
+
+test("entities are sorted by kind, name, and id", () => {
+  const claims = [
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000035",
+      memoryId: MEMORY_A,
+      subject: { kind: "workspace", name: "zeta" },
+      object: { kind: "file", name: "zeta.ts" },
+    }),
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000036",
+      memoryId: MEMORY_A,
+      subject: { kind: "file", name: "alpha.ts" },
+      object: BIOME,
+    }),
+  ];
+  const items = [buildItem({ id: MEMORY_A, status: "approved" })];
+  const graph = projectGraph(claims, items);
+  assert.deepEqual(
+    graph.entities.map((entity) => entity.kind),
+    ["file", "file", "resource", "workspace"],
+  );
+  assert.deepEqual(
+    graph.entities.map((entity) => entity.name),
+    ["alpha.ts", "zeta.ts", "biome", "zeta"],
+  );
+});
+
+test("edges are sorted by relation, from, to, and id", () => {
+  const claims = [
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000037",
+      memoryId: MEMORY_A,
+      subject: { kind: "workspace", name: "codehaven" },
+      predicate: "works_on",
+      object: BIOME,
+    }),
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000038",
+      memoryId: MEMORY_A,
+      subject: { kind: "workspace", name: "codehaven" },
+      predicate: "depends_on",
+      object: { kind: "resource", name: "node" },
+    }),
+    buildClaim({
+      id: "40000000-0000-4000-8000-000000000039",
+      memoryId: MEMORY_A,
+      subject: { kind: "workspace", name: "codehaven" },
+      predicate: "depends_on",
+      object: { kind: "resource", name: "pnpm" },
+    }),
+  ];
+  const items = [buildItem({ id: MEMORY_A, status: "approved" })];
+  const graph = projectGraph(claims, items);
+  assert.deepEqual(
+    graph.edges.map((edge) => edge.relation),
+    ["depends_on", "depends_on", "works_on"],
+  );
+  const dependsOn = graph.edges.filter((edge) => edge.relation === "depends_on");
+  assert.deepEqual(
+    dependsOn.map((edge) => edge.to),
+    [...dependsOn].map((edge) => edge.to).sort(),
+  );
+});
+
+test("a user-confirmed edge outranks an inferred edge in provenance", () => {
+  const claims = [
+    buildClaim({
+      id: "40000000-0000-4000-8000-00000000003a",
+      memoryId: MEMORY_A,
+      subject: { kind: "workspace", name: "codehaven" },
+      predicate: "works_on",
+      object: BIOME,
+    }),
+    buildClaim({
+      id: "40000000-0000-4000-8000-00000000003b",
+      memoryId: MEMORY_B,
+      subject: { kind: "workspace", name: "codehaven" },
+      predicate: "mentions",
+      object: { kind: "resource", name: "eslint" },
+    }),
+  ];
+  const items = [
+    buildItem({ id: MEMORY_A, status: "approved" }),
+    buildItem({ id: MEMORY_B, status: "proposed" }),
+  ];
+  const graph = projectGraph(claims, items);
+  const confirmed = graph.edges.find((edge) => edge.relation === "works_on");
+  const inferred = graph.edges.find((edge) => edge.relation === "mentions");
+  assert.equal(confirmed?.provenance, "confirmed");
+  assert.equal(inferred?.provenance, "inferred");
+});

### NEW FILE: packages/memory-core/test/policy.test.ts

diff --git 1/packages/memory-core/test/policy.test.ts 2/packages/memory-core/test/policy.test.ts
new file mode 100644
index 00000000..d64d1310
--- /dev/null
+++ 2/packages/memory-core/test/policy.test.ts
@@ -0,0 +1,161 @@
+import assert from "node:assert/strict";
+import test from "node:test";
+import type {
+  AgentId,
+  LaneId,
+  MemoryActorRef,
+  MemoryId,
+  MemoryItem,
+  MemoryScope,
+  SystemActorId,
+  UserId,
+  WorkspaceId,
+} from "@codehaven/contracts";
+import { createDefaultMemoryPolicy } from "../src/policy.ts";
+
+const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
+const USER_A = "10000000-0000-4000-8000-000000000002" as UserId;
+const USER_B = "10000000-0000-4000-8000-000000000003" as UserId;
+const AGENT = "10000000-0000-4000-8000-000000000004" as AgentId;
+const SYSTEM = "10000000-0000-4000-8000-000000000005" as SystemActorId;
+const LANE_A = "10000000-0000-4000-8000-000000000006" as LaneId;
+const LANE_B = "10000000-0000-4000-8000-000000000007" as LaneId;
+const CREATED_AT = "2026-10-22T10:00:00.000Z";
+
+const userActor = (ownerUserId: UserId): MemoryActorRef => ({
+  actorId: ownerUserId,
+  kind: "user",
+  ownerUserId,
+});
+
+const agentActor = (ownerUserId: UserId, laneId: LaneId): MemoryActorRef => ({
+  actorId: AGENT,
+  kind: "agent",
+  ownerUserId,
+  laneId,
+});
+
+const systemActor = (): MemoryActorRef => ({
+  actorId: SYSTEM,
+  kind: "system",
+});
+
+const sharedItem = (author: MemoryActorRef): MemoryItem => ({
+  id: "30000000-0000-4000-8000-000000000001" as MemoryId,
+  schemaVersion: 1,
+  workspaceId: WORKSPACE,
+  scope: "workspace_shared",
+  kind: "fact",
+  statement: "the workspace lints with biome",
+  status: "approved",
+  confidence: 0.9,
+  author,
+  sourceRefs: [],
+  anchors: [],
+  createdAt: CREATED_AT,
+  updatedAt: CREATED_AT,
+});
+
+const sessionItem = (author: MemoryActorRef): MemoryItem => ({
+  ...sharedItem(author),
+  id: "30000000-0000-4000-8000-000000000002" as MemoryId,
+  scope: "session_shared",
+  sessionId: "10000000-0000-4000-8000-000000000008" as MemoryItem["sessionId"],
+});
+
+const privateItem = (author: MemoryActorRef): MemoryItem => ({
+  id: "30000000-0000-4000-8000-000000000003" as MemoryId,
+  schemaVersion: 1,
+  scope: "user_private",
+  kind: "preference",
+  statement: "the user prefers tabs over spaces",
+  status: "approved",
+  confidence: 1,
+  author,
+  sourceRefs: [],
+  anchors: [],
+  createdAt: CREATED_AT,
+  updatedAt: CREATED_AT,
+});
+
+const agentPrivateItem = (author: MemoryActorRef): MemoryItem => ({
+  id: "30000000-0000-4000-8000-000000000004" as MemoryId,
+  schemaVersion: 1,
+  scope: "agent_private",
+  kind: "lesson",
+  statement: "the lane retries the flaky test",
+  status: "approved",
+  confidence: 0.7,
+  author,
+  sourceRefs: [],
+  anchors: [],
+  createdAt: CREATED_AT,
+  updatedAt: CREATED_AT,
+});
+
+test("an agent may propose workspace memory", () => {
+  const policy = createDefaultMemoryPolicy();
+  assert.equal(policy.canPropose(agentActor(USER_A, LANE_A), "workspace_shared"), true);
+  assert.equal(policy.canPropose(agentActor(USER_A, LANE_A), "session_shared"), true);
+  assert.equal(policy.canPropose(userActor(USER_A), "workspace_shared"), true);
+});
+
+test("an agent may not approve shared memory", () => {
+  const policy = createDefaultMemoryPolicy();
+  assert.equal(policy.canApprove(agentActor(USER_A, LANE_A), sharedItem(userActor(USER_A))), false);
+});
+
+test("an agent may not archive shared memory", () => {
+  const policy = createDefaultMemoryPolicy();
+  assert.equal(policy.canArchive(agentActor(USER_A, LANE_A), sharedItem(userActor(USER_A))), false);
+});
+
+test("a user may approve shared memory", () => {
+  const policy = createDefaultMemoryPolicy();
+  assert.equal(policy.canApprove(userActor(USER_A), sharedItem(userActor(USER_A))), true);
+  assert.equal(policy.canArchive(userActor(USER_A), sharedItem(userActor(USER_A))), true);
+});
+
+test("a system actor may approve shared memory", () => {
+  const policy = createDefaultMemoryPolicy();
+  assert.equal(policy.canApprove(systemActor(), sharedItem(systemActor())), true);
+  assert.equal(policy.canArchive(systemActor(), sharedItem(systemActor())), true);
+});
+
+test("a user reads their own private memory", () => {
+  const policy = createDefaultMemoryPolicy();
+  assert.equal(policy.canRead(userActor(USER_A), privateItem(userActor(USER_A))), true);
+});
+
+test("a user does not read another user's private memory", () => {
+  const policy = createDefaultMemoryPolicy();
+  assert.equal(policy.canRead(userActor(USER_B), privateItem(userActor(USER_A))), false);
+});
+
+test("an agent reads only the private memory of its own lane", () => {
+  const policy = createDefaultMemoryPolicy();
+  const item = agentPrivateItem(agentActor(USER_A, LANE_A));
+  assert.equal(policy.canRead(agentActor(USER_A, LANE_A), item), true);
+  assert.equal(policy.canRead(agentActor(USER_A, LANE_B), item), false);
+  assert.equal(policy.canRead(userActor(USER_A), item), false);
+});
+
+test("a workspace member reads shared memory", () => {
+  const policy = createDefaultMemoryPolicy();
+  const item = sharedItem(userActor(USER_A));
+  assert.equal(policy.canRead(userActor(USER_B), item), true);
+  assert.equal(policy.canRead(agentActor(USER_A, LANE_A), item), true);
+  assert.equal(policy.canRead(userActor(USER_B), sessionItem(userActor(USER_A))), true);
+});
+
+test("an owner-restricted policy reads only that owner's private memory", () => {
+  const policy = createDefaultMemoryPolicy({ ownerUserId: USER_A });
+  assert.equal(policy.canRead(userActor(USER_A), privateItem(userActor(USER_A))), true);
+  assert.equal(policy.canRead(userActor(USER_B), privateItem(userActor(USER_A))), false);
+});
+
+test("an agent may propose a private scope for its own lane", () => {
+  const policy = createDefaultMemoryPolicy();
+  const scope: MemoryScope = "agent_private";
+  assert.equal(policy.canPropose(agentActor(USER_A, LANE_A), scope), true);
+});

### NEW FILE: packages/memory-core/test/replay.test.ts

diff --git 1/packages/memory-core/test/replay.test.ts 2/packages/memory-core/test/replay.test.ts
new file mode 100644
index 00000000..957197bb
--- /dev/null
+++ 2/packages/memory-core/test/replay.test.ts
@@ -0,0 +1,415 @@
+import assert from "node:assert/strict";
+import test from "node:test";
+import type {
+  AgentId,
+  ConflictSetId,
+  EventId,
+  MemoryActorRef,
+  MemoryClaimInput,
+  MemoryEvent,
+  MemoryEventType,
+  MemoryId,
+  MemoryScope,
+  MemorySourceRef,
+  MemoryStatus,
+  SessionId,
+  UserId,
+  WorkspaceId,
+} from "@codehaven/contracts";
+import { createMemoryProjection } from "../src/replay.ts";
+
+const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
+const SESSION = "10000000-0000-4000-8000-000000000002" as SessionId;
+const USER = "10000000-0000-4000-8000-000000000003" as UserId;
+const AGENT = "10000000-0000-4000-8000-000000000004" as AgentId;
+const MEMORY_A = "30000000-0000-4000-8000-000000000030" as MemoryId;
+const MEMORY_B = "30000000-0000-4000-8000-000000000031" as MemoryId;
+const CREATED_AT = "2026-10-22T10:00:00.000Z";
+
+const userActor: MemoryActorRef = { actorId: USER, kind: "user", ownerUserId: USER };
+const agentActor: MemoryActorRef = {
+  actorId: AGENT,
+  kind: "agent",
+  ownerUserId: USER,
+  laneId: "10000000-0000-4000-8000-000000000005" as MemoryActorRef["laneId"],
+};
+
+const SOURCE_REF: MemorySourceRef = {
+  kind: "user_confirmed",
+  refId: "src-1",
+  capturedAt: CREATED_AT,
+};
+
+const BIOME_CLAIM: MemoryClaimInput = {
+  subject: { kind: "workspace", name: "codehaven" },
+  predicate: "works_on",
+  object: { kind: "resource", name: "biome" },
+};
+
+const ESLINT_CLAIM: MemoryClaimInput = {
+  subject: { kind: "workspace", name: "codehaven" },
+  predicate: "works_on",
+  object: { kind: "resource", name: "eslint" },
+};
+
+const CONTENT_TYPES = new Set<MemoryEventType>([
+  "memory.proposed",
+  "memory.approved",
+  "memory.edited",
+  "memory.refreshed",
+]);
+
+type EventInput = {
+  eventId: string;
+  sequence: number;
+  type: MemoryEventType;
+  actor: MemoryActorRef;
+  memoryId?: MemoryId;
+  scope?: MemoryScope;
+  status?: MemoryStatus;
+  statement?: string;
+  claims?: MemoryClaimInput[];
+  confidence?: number;
+  sourceRefs?: MemorySourceRef[];
+  supersedesMemoryId?: MemoryId;
+  conflictSetId?: ConflictSetId;
+  acceptedMemoryId?: MemoryId;
+  cursorSequence?: number;
+  reasonCode?: string;
+};
+
+const buildEvent = (input: EventInput): MemoryEvent => {
+  const envelope = {
+    eventId: input.eventId as EventId,
+    workspaceId: WORKSPACE,
+    sessionId: SESSION,
+    sequence: input.sequence,
+    schemaVersion: 1 as const,
+    type: input.type,
+    actorId: input.actor.actorId,
+    idempotencyKey: `idem-${input.eventId}`,
+    occurredAt: CREATED_AT,
+  };
+
+  if (input.type === "memory.cursor_acknowledged") {
+    return {
+      ...envelope,
+      type: input.type,
+      payload: { sequence: input.cursorSequence ?? 0 },
+    } as MemoryEvent;
+  }
+
+  if (CONTENT_TYPES.has(input.type)) {
+    return {
+      ...envelope,
+      type: input.type,
+      payload: {
+        memoryId: input.memoryId ?? MEMORY_A,
+        scope: input.scope ?? "workspace_shared",
+        status: input.status ?? "proposed",
+        kind: "fact",
+        statement: input.statement ?? "the workspace lints with biome",
+        claims: input.claims ?? [BIOME_CLAIM],
+        anchors: [],
+        sourceRefs: input.sourceRefs ?? [SOURCE_REF],
+        confidence: input.confidence ?? 0.8,
+        revision: 1,
+        actor: input.actor,
+        reasonCode: input.reasonCode ?? "test-event",
+        ...(input.supersedesMemoryId === undefined
+          ? {}
+          : { supersedesMemoryId: input.supersedesMemoryId }),
+      },
+    } as MemoryEvent;
+  }
+
+  return {
+    ...envelope,
+    type: input.type,
+    payload: {
+      memoryId: input.memoryId ?? MEMORY_A,
+      scope: input.scope ?? "workspace_shared",
+      status: input.status ?? "rejected",
+      revision: 1,
+      actor: input.actor,
+      reasonCode: input.reasonCode ?? "test-event",
+      ...(input.conflictSetId === undefined ? {} : { conflictSetId: input.conflictSetId }),
+      ...(input.acceptedMemoryId === undefined ? {} : { acceptedMemoryId: input.acceptedMemoryId }),
+    },
+  } as MemoryEvent;
+};
+
+const proposedEvent = (input: Partial<EventInput> = {}): MemoryEvent =>
+  buildEvent({
+    eventId: "50000000-0000-4000-8000-000000000001",
+    sequence: 1,
+    type: "memory.proposed",
+    actor: agentActor,
+    memoryId: MEMORY_A,
+    ...input,
+  });
+
+const approvedEvent = (input: Partial<EventInput> = {}): MemoryEvent =>
+  buildEvent({
+    eventId: "50000000-0000-4000-8000-000000000002",
+    sequence: 2,
+    type: "memory.approved",
+    actor: userActor,
+    memoryId: MEMORY_A,
+    ...input,
+  });
+
+test("a proposed event creates a proposed item", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  const result = projection.apply(proposedEvent());
+  assert.equal(result.status, "ok");
+  const snapshot = projection.snapshot();
+  assert.equal(snapshot.items.length, 1);
+  assert.equal(snapshot.items[0]?.id, MEMORY_A);
+  assert.equal(snapshot.items[0]?.status, "proposed");
+  assert.equal(snapshot.items[0]?.statement, "the workspace lints with biome");
+  assert.equal(snapshot.items[0]?.workspaceId, WORKSPACE);
+  assert.equal(snapshot.items[0]?.kind, "fact");
+  assert.equal(snapshot.items[0]?.confidence, 0.8);
+  assert.equal(snapshot.claims.length, 1);
+  assert.equal(snapshot.claims[0]?.memoryId, MEMORY_A);
+  assert.equal(snapshot.claims[0]?.status, "active");
+  assert.equal(snapshot.lastEventSequence, 1);
+});
+
+test("an approved event makes its claims current", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.apply(proposedEvent());
+  assert.equal(projection.snapshot().edges[0]?.current, false);
+
+  const result = projection.apply(approvedEvent());
+  assert.equal(result.status, "ok");
+  const snapshot = projection.snapshot();
+  assert.equal(snapshot.items[0]?.status, "approved");
+  assert.equal(snapshot.edges.length, 1);
+  assert.equal(snapshot.edges[0]?.current, true);
+  assert.equal(snapshot.edges[0]?.provenance, "confirmed");
+});
+
+test("a duplicate event with an identical payload is ignored", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  const event = proposedEvent();
+  projection.apply(event);
+  const result = projection.apply(event);
+  assert.equal(result.status, "ok");
+  assert.equal(result.status === "ok" ? result.applied : -1, 0);
+  assert.equal(projection.snapshot().items.length, 1);
+  assert.equal(projection.snapshot().lastEventSequence, 1);
+});
+
+test("an event id reused with a different payload is rejected", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.apply(proposedEvent());
+  const result = projection.apply(
+    proposedEvent({ statement: "the workspace lints with eslint", sequence: 2 }),
+  );
+  assert.equal(result.status, "rejected");
+  assert.equal(result.status === "rejected" ? result.code : "", "event_id_reuse");
+  assert.equal(projection.snapshot().items[0]?.statement, "the workspace lints with biome");
+});
+
+test("a sequence gap is rejected without mutating the projection", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.apply(proposedEvent());
+  const result = projection.apply(
+    proposedEvent({
+      eventId: "50000000-0000-4000-8000-000000000009",
+      sequence: 3,
+    }),
+  );
+  assert.equal(result.status, "rejected");
+  assert.equal(result.status === "rejected" ? result.code : "", "sequence_gap");
+  assert.equal(projection.snapshot().items.length, 1);
+  assert.equal(projection.snapshot().lastEventSequence, 1);
+});
+
+test("an out-of-order event is rejected without mutating the projection", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.apply(proposedEvent());
+  const result = projection.apply(
+    proposedEvent({
+      eventId: "50000000-0000-4000-8000-00000000000a",
+      sequence: 1,
+    }),
+  );
+  assert.equal(result.status, "rejected");
+  assert.equal(result.status === "rejected" ? result.code : "", "out_of_order");
+  assert.equal(projection.snapshot().items.length, 1);
+  assert.equal(projection.snapshot().lastEventSequence, 1);
+});
+
+test("a batch that fails applies nothing", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  const result = projection.applyBatch([
+    proposedEvent(),
+    proposedEvent({
+      eventId: "50000000-0000-4000-8000-00000000000b",
+      sequence: 3,
+      memoryId: MEMORY_B,
+    }),
+  ]);
+  assert.equal(result.status, "rejected");
+  assert.equal(projection.snapshot().items.length, 0);
+  assert.equal(projection.snapshot().lastEventSequence, 0);
+  assert.equal(projection.eventsAfter(0).length, 0);
+});
+
+test("a replayed stream rebuilds an identical snapshot", () => {
+  const events = [proposedEvent(), approvedEvent()];
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.applyBatch(events);
+  const live = projection.snapshot();
+  const rebuilt = createMemoryProjection({ workspaceId: WORKSPACE }).rebuild(events);
+  assert.equal(JSON.stringify(rebuilt), JSON.stringify(live));
+});
+
+test("a superseded claim stays queryable as history", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.apply(proposedEvent());
+  projection.apply(approvedEvent());
+  const result = projection.apply(
+    buildEvent({
+      eventId: "50000000-0000-4000-8000-00000000000c",
+      sequence: 3,
+      type: "memory.superseded",
+      actor: userActor,
+      memoryId: MEMORY_A,
+      status: "superseded",
+      supersedesMemoryId: MEMORY_B,
+    }),
+  );
+  assert.equal(result.status, "ok");
+  const snapshot = projection.snapshot();
+  assert.equal(snapshot.claims.length, 1);
+  assert.equal(snapshot.claims[0]?.status, "superseded");
+  assert.equal(snapshot.items[0]?.status, "superseded");
+  assert.equal(snapshot.edges.length, 1);
+  assert.equal(snapshot.edges[0]?.current, false);
+});
+
+test("an archived memory leaves the current edge set but stays in the snapshot", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.apply(proposedEvent());
+  projection.apply(approvedEvent());
+  const result = projection.apply(
+    buildEvent({
+      eventId: "50000000-0000-4000-8000-00000000000d",
+      sequence: 3,
+      type: "memory.archived",
+      actor: userActor,
+      memoryId: MEMORY_A,
+      status: "archived",
+    }),
+  );
+  assert.equal(result.status, "ok");
+  const snapshot = projection.snapshot();
+  assert.equal(snapshot.items.length, 1);
+  assert.equal(snapshot.items[0]?.status, "archived");
+  assert.equal(snapshot.edges.length, 1);
+  assert.equal(snapshot.edges[0]?.current, false);
+});
+
+test("a private scope event is rejected", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  const result = projection.apply(proposedEvent({ scope: "user_private" }));
+  assert.equal(result.status, "rejected");
+  assert.equal(result.status === "rejected" ? result.code : "", "private_scope");
+  assert.equal(projection.snapshot().items.length, 0);
+});
+
+test("events after a sequence returns the later events only", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.apply(proposedEvent());
+  projection.apply(approvedEvent());
+  projection.apply(
+    buildEvent({
+      eventId: "50000000-0000-4000-8000-00000000000e",
+      sequence: 3,
+      type: "memory.cursor_acknowledged",
+      actor: userActor,
+      cursorSequence: 2,
+    }),
+  );
+  const later = projection.eventsAfter(1);
+  assert.equal(later.length, 2);
+  assert.deepEqual(
+    later.map((event) => event.sequence),
+    [2, 3],
+  );
+});
+
+test("a refreshed event creates a successor item and stales its predecessor", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.apply(proposedEvent());
+  projection.apply(approvedEvent());
+  const result = projection.apply(
+    buildEvent({
+      eventId: "50000000-0000-4000-8000-00000000000f",
+      sequence: 3,
+      type: "memory.refreshed",
+      actor: userActor,
+      memoryId: MEMORY_B,
+      status: "refreshed",
+      supersedesMemoryId: MEMORY_A,
+    }),
+  );
+  assert.equal(result.status, "ok");
+  const snapshot = projection.snapshot();
+  assert.equal(snapshot.items.length, 2);
+  const successor = snapshot.items.find((item) => item.id === MEMORY_B);
+  const predecessor = snapshot.items.find((item) => item.id === MEMORY_A);
+  assert.equal(successor?.status, "refreshed");
+  assert.equal(successor?.supersedesMemoryId, MEMORY_A);
+  assert.equal(predecessor?.id, MEMORY_A);
+  const staleClaim = snapshot.claims.find((claim) => claim.memoryId === MEMORY_A);
+  assert.equal(staleClaim?.status, "stale");
+});
+
+test("a conflict resolution records the accepted memory", () => {
+  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
+  projection.apply(proposedEvent());
+  projection.apply(
+    proposedEvent({
+      eventId: "50000000-0000-4000-8000-000000000010",
+      sequence: 2,
+      memoryId: MEMORY_B,
+      claims: [ESLINT_CLAIM],
+    }),
+  );
+  const opened = projection.apply(
+    buildEvent({
+      eventId: "50000000-0000-4000-8000-000000000011",
+      sequence: 3,
+      type: "memory.conflict_opened",
+      actor: userActor,
+      memoryId: MEMORY_A,
+      status: "proposed",
+    }),
+  );
+  assert.equal(opened.status, "ok");
+  const openedConflict = projection.snapshot().conflicts[0];
+  assert.equal(openedConflict?.status, "open");
+  assert.equal(openedConflict?.memoryIds.length, 2);
+
+  const resolved = projection.apply(
+    buildEvent({
+      eventId: "50000000-0000-4000-8000-000000000012",
+      sequence: 4,
+      type: "memory.conflict_resolved",
+      actor: userActor,
+      memoryId: MEMORY_A,
+      status: "approved",
+      conflictSetId: openedConflict?.conflictSetId,
+      acceptedMemoryId: MEMORY_B,
+    }),
+  );
+  assert.equal(resolved.status, "ok");
+  const resolvedConflict = projection.snapshot().conflicts[0];
+  assert.equal(resolvedConflict?.status, "resolved");
+  assert.equal(resolvedConflict?.acceptedMemoryId, MEMORY_B);
+});

