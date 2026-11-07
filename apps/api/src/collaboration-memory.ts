import { randomUUID } from "node:crypto";
import { createRoleMemoryPolicy } from "@codehaven/collaboration-domain";
import {
  type AgentStartMemoryPackage,
  buildAgentStartMemoryPackage,
} from "@codehaven/context-core";
import type {
  LaneId,
  MemoryActorRef,
  MemoryAnchor,
  MemoryClaimInput,
  MemoryEvent,
  MemoryId,
  MemoryItem,
  MemoryKind,
  MemoryScope,
  MemorySourceRef,
  SessionId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { createMemoryProjection, type FreshnessResult } from "@codehaven/memory-core";
import { resolveLiveActor, type ServiceActor } from "./authorization.ts";
import type {
  ActivityPort,
  MembershipPort,
  MemoryEventDraft,
  MemoryPort,
  MemoryStoreRejection,
} from "./ports.ts";

/**
 * The memory service: propose, settle, refresh, read.
 *
 * ONE AUTHORIZATION RULE, AND IT IS NOT THIS FILE'S
 *
 * Every operation asks `createRoleMemoryPolicy` — the single production answer
 * to "who may read, propose, approve or archive a memory in this scope" — after
 * resolving the caller's live membership. This file contributes no rule of its
 * own, which is the point: wave C deleted a role-blind default policy that let a
 * viewer approve workspace memory, and the way that comes back is a service that
 * decides "just this once" that a check is not needed.
 *
 * WHY PRIVATE SCOPES ARE REFUSED HERE
 *
 * The fabric has three private scopes and two shared ones. A private memory
 * never leaves its owner, and this store is workspace-scoped and replayed by
 * every member — so accepting one here would not be storing a private memory, it
 * would be publishing it. The event contract already refuses it
 * (`private_scope`), and this service refuses it earlier with an answer a client
 * can act on: private memory is a client-side concern, and the API is the shared
 * record.
 *
 * WHY SETTLING READS THE LOG
 *
 * `memory.approved` carries the full content payload, including the claim
 * inputs. Those are the proposal's, and the projection keeps the derived claims
 * rather than the inputs — so the service reads the last content event for the
 * memory and re-sends what it said. The alternative was storing the inputs a
 * second time and hoping the two copies stayed equal.
 *
 * WHAT A REFRESH IS
 *
 * A new memory that supersedes an old one. It needs both rules: `canPropose` for
 * the content it is creating, and `canApprove` on the memory it retires —
 * because replacing what every agent in the workspace will be given next is a
 * settlement, not a suggestion.
 */

/** Why the service refused. */
export type MemoryRejection = "forbidden" | "not_found" | "invalid";

/** The service's answer, in the shape the rest of the API uses. */
export type MemoryOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: MemoryRejection }
  | {
      readonly ok: false;
      readonly reason: "store_refused";
      readonly code: MemoryStoreRejection;
      readonly message: string;
    };

/** The content fields a proposal, an approval and a refresh all carry. */
type MemoryContent = {
  readonly scope: MemoryScope;
  readonly kind: MemoryKind;
  readonly statement: string;
  readonly claims: readonly MemoryClaimInput[];
  readonly anchors: readonly MemoryAnchor[];
  readonly sourceRefs: readonly MemorySourceRef[];
  readonly confidence: number;
};

export type ProposeMemoryInput = ServiceActor &
  MemoryContent & {
    readonly memoryId: MemoryId;
    readonly sessionId?: SessionId;
    readonly reasonCode: string;
  };

export type SettleMemoryInput = ServiceActor & {
  readonly memoryId: MemoryId;
  readonly decision: "approve" | "reject" | "archive";
  readonly reasonCode: string;
};

export type RefreshMemoryInput = ServiceActor &
  MemoryContent & {
    /** The new memory. */
    readonly memoryId: MemoryId;
    /** The memory this one replaces. */
    readonly supersedesMemoryId: MemoryId;
    readonly sessionId?: SessionId;
    readonly reasonCode: string;
  };

export type ListMemoryInput = ServiceActor & { readonly sessionId?: SessionId };

/**
 * What a client asks for when its agent starts.
 *
 * `freshness` comes from the caller because it is the only party that can see the
 * checkout: the server holds anchors (a path and a content hash) but not the
 * working tree, so it cannot answer "has this drifted". An approved memory with
 * anchors and no freshness result is excluded as stale — that rule lives in
 * `selectMemoryForContext` and this service does not soften it.
 *
 * `removedMemoryIds` is the person's exclusions from the preview. The reduction
 * itself is `buildAgentStartMemoryPackage`'s; this input only carries the list.
 */
export type AgentStartMemoryInput = ServiceActor & {
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly userPrompt: string;
  readonly sessionGoal?: string;
  readonly freshness: readonly FreshnessResult[];
  readonly removedMemoryIds?: readonly MemoryId[];
};

export type CollaborationMemoryService = {
  readonly propose: (input: ProposeMemoryInput) => Promise<MemoryOutcome<MemoryItem>>;
  readonly settle: (input: SettleMemoryInput) => Promise<MemoryOutcome<MemoryItem>>;
  readonly refresh: (input: RefreshMemoryInput) => Promise<MemoryOutcome<MemoryItem>>;
  readonly list: (input: ListMemoryInput) => Promise<MemoryOutcome<readonly MemoryItem[]>>;
  readonly agentStart: (
    input: AgentStartMemoryInput,
  ) => Promise<MemoryOutcome<AgentStartMemoryPackage>>;
};

export type CollaborationMemoryServiceOptions = {
  readonly memory: MemoryPort;
  readonly memberships: MembershipPort;
  /**
   * The log a proposal is published to. Its `append` also writes the outbox
   * row, so this is the queue the notification drain reads — see `enqueue`.
   */
  readonly activity: ActivityPort;
};

const ok = <T>(value: T): MemoryOutcome<T> => ({ ok: true, value });
const refuse = <T>(reason: MemoryRejection): MemoryOutcome<T> => ({ ok: false, reason });

/** The two scopes this store accepts. Private memory is the client's. */
const SHARED_SCOPES: readonly MemoryScope[] = ["workspace_shared", "session_shared"];

/**
 * The caller, as the policy's actor reference.
 *
 * A request is authenticated as a user, so the reference is a `user` actor that
 * owns itself. An agent actor arrives later, through the bridge, and it will
 * carry its lane — the policy compares the owning user either way.
 */
const actorRefOf = (actor: ServiceActor): MemoryActorRef => ({
  actorId: actor.actorUserId,
  kind: "user",
  ownerUserId: actor.actorUserId,
});

/** The last content event for a memory, which is what a settlement re-sends. */
const lastContentEvent = (
  events: readonly MemoryEvent[],
  memoryId: MemoryId,
):
  | Extract<
      MemoryEvent,
      { type: "memory.proposed" | "memory.approved" | "memory.edited" | "memory.refreshed" }
    >
  | undefined =>
  events
    .filter(
      (
        event,
      ): event is Extract<
        MemoryEvent,
        { type: "memory.proposed" | "memory.approved" | "memory.edited" | "memory.refreshed" }
      > =>
        (event.type === "memory.proposed" ||
          event.type === "memory.approved" ||
          event.type === "memory.edited" ||
          event.type === "memory.refreshed") &&
        event.payload.memoryId === memoryId,
    )
    .at(-1);

/** Map the store's answer into the service's, or hand back the item it produced. */
const afterAppend = async (
  memory: MemoryPort,
  workspaceId: ServiceActor["workspaceId"],
  memoryId: MemoryId,
  result: Awaited<ReturnType<MemoryPort["append"]>>,
): Promise<MemoryOutcome<MemoryItem>> => {
  if (result.status === "rejected") {
    return {
      ok: false,
      reason: "store_refused",
      code: result.code,
      message: result.message,
    };
  }
  const items = await memory.items(workspaceId);
  const item = items.find((candidate) => candidate.id === memoryId);
  return item === undefined ? refuse("not_found") : ok(item);
};

/**
 * Publish a memory event to the durable log, which is what enqueues it.
 *
 * Used by `propose` and `settle`; the type it carries is the draft's own, so a
 * decision is queued exactly as a proposal is. Nothing else calls the activity
 * log from this service, and nothing else may — the queue and the event are one
 * write, which is what `ActivityPort.append` is for.
 *
 * WHY SESSION-LESS
 *
 * `activity_events` carries `check ((session_id is null) = (session_sequence is
 * null))`, and a session-bound event must carry the engine's next number for
 * that session. Reading that number here and writing it back is a race the port
 * would have to resolve, and the cursor belongs to the engine that owns the
 * session — not to the memory route. A proposal is a workspace-level fact, so
 * it travels without a session and takes only a `workspace_sequence`. A
 * decision does too, and it does so even when the memory itself is
 * session-scoped: the memory store keeps the session-bound copy, but the queue
 * row is the workspace's announcement, and `enqueue` cannot supply the session
 * number the table would demand for a session-bound row.
 *
 * WHY THE MEMORY EVENT'S ID
 *
 * The two rows describe one event, and the same id makes the linkage obvious
 * rather than a join. `activity_events.id` is its own primary key in its own
 * table, so nothing collides, and a repeated append of the same id is the
 * port's `duplicate` — which is exactly the answer a retry wants.
 */
const enqueue = async (
  activity: ActivityPort,
  workspaceId: WorkspaceId,
  actorId: UserId,
  draft: MemoryEventDraft,
): Promise<void> => {
  const queued = await activity.append({
    outboxId: randomUUID(),
    eventId: draft.eventId,
    workspaceId,
    actorId,
    type: draft.type,
    schemaVersion: 1,
    // The memory log's own payload, not a reconstruction: the queue and the log
    // describe one event, so a second copy could disagree with the first and
    // only `memoryContentPayloadSchema` would notice.
    payload: draft.payload,
    occurredAt: draft.occurredAt,
  });
  // `appended` and `duplicate` are both success: a duplicate means the row is
  // already there and the queue already has its work.
  if (queued.status === "event-id-reused" || queued.status === "session-sequence") {
    // Neither is reachable from a freshly minted id with no session, so one of
    // them means this code is wrong. Throwing is better than an event that
    // reports success and notifies nobody.
    throw new Error(`${draft.type} could not be queued: ${queued.status}`);
  }
};

export const createCollaborationMemoryService = (
  options: CollaborationMemoryServiceOptions,
): CollaborationMemoryService => {
  const { memory, memberships, activity } = options;

  /** The caller and the policy built for them, or nothing when there is no membership. */
  const callerOf = async (
    input: ServiceActor,
  ): Promise<
    | {
        readonly caller: NonNullable<Awaited<ReturnType<typeof resolveLiveActor>>>;
        readonly ref: MemoryActorRef;
        readonly policy: ReturnType<typeof createRoleMemoryPolicy>;
      }
    | undefined
  > => {
    const caller = await resolveLiveActor(memberships, input);
    if (caller === undefined) {
      return undefined;
    }
    return {
      caller,
      ref: actorRefOf(input),
      policy: createRoleMemoryPolicy({ actor: caller }),
    };
  };

  const propose = async (input: ProposeMemoryInput): Promise<MemoryOutcome<MemoryItem>> => {
    const resolved = await callerOf(input);
    if (resolved === undefined) {
      return refuse("forbidden");
    }
    // A private scope would be refused by the event contract one layer down.
    // Saying so here is the difference between "the server is broken" and "that
    // memory is not this store's to keep".
    if (!SHARED_SCOPES.includes(input.scope)) {
      return refuse("invalid");
    }
    if (!resolved.policy.canPropose(resolved.ref, input.scope)) {
      return refuse("forbidden");
    }

    const draft: MemoryEventDraft = {
      eventId: randomUUID() as MemoryEventDraft["eventId"],
      workspaceId: input.workspaceId,
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      actorId: input.actorUserId,
      idempotencyKey: `propose:${input.memoryId}:1`,
      occurredAt: new Date().toISOString(),
      schemaVersion: 1,
      type: "memory.proposed",
      payload: {
        memoryId: input.memoryId,
        scope: input.scope,
        status: "proposed",
        kind: input.kind,
        statement: input.statement,
        claims: [...input.claims],
        anchors: [...input.anchors],
        sourceRefs: [...input.sourceRefs],
        confidence: input.confidence,
        revision: 1,
        actor: resolved.ref,
        reasonCode: input.reasonCode,
      },
    };

    const result = await memory.append(draft);
    // MEMORY FIRST, THEN THE QUEUE, and the order is the decision.
    //
    // The two writes cannot share a transaction: `MemoryPort.append` and
    // `ActivityPort.append` each own theirs. So one of them can succeed alone,
    // and the order decides which failure is possible.
    //
    // Memory first (chosen): if the enqueue fails, the proposal is stored and
    // nobody is told — but the request throws, so the caller sees a failure
    // rather than a false success.
    //
    // Enqueue first (rejected): if the memory write then fails, the queue holds
    // an event whose proposal does not exist, and the drain notifies the owners
    // about a memory that is not there. A notification for nothing is worse
    // than a missing notification, because the owner will act on it.
    //
    // THE RESIDUAL GAP, stated rather than papered over: a failed enqueue is
    // NOT repaired by retrying the request. `propose` mints a fresh `eventId`
    // per call, so a retry is a second proposal rather than a replay of the
    // first. Closing that means deriving `eventId` from the `idempotencyKey`
    // (`propose:${memoryId}:1`), which the log does not dedupe on today. That is
    // the follow-up, not this slice.
    if (result.status !== "rejected") {
      await enqueue(activity, input.workspaceId, input.actorUserId, draft);
    }
    return afterAppend(memory, input.workspaceId, input.memoryId, result);
  };

  const settle = async (input: SettleMemoryInput): Promise<MemoryOutcome<MemoryItem>> => {
    const resolved = await callerOf(input);
    if (resolved === undefined) {
      return refuse("forbidden");
    }

    const items = await memory.items(input.workspaceId);
    const item = items.find((candidate) => candidate.id === input.memoryId);
    if (item === undefined) {
      return refuse("not_found");
    }

    // Rejecting and archiving are settlements too: both change what every agent
    // in the workspace is given next, so both go through the approval rule.
    const permitted =
      input.decision === "archive"
        ? resolved.policy.canArchive(resolved.ref, item)
        : resolved.policy.canApprove(resolved.ref, item);
    if (!permitted) {
      return refuse("forbidden");
    }

    const events = await memory.events(input.workspaceId);
    const content = lastContentEvent(events, input.memoryId);
    if (content === undefined) {
      // An item exists only because a content event created it. No content event
      // means the row is not one this service produced.
      return refuse("not_found");
    }
    const revision = content.payload.revision + 1;
    const occurredAt = new Date().toISOString();
    const idempotencyKey = `settle:${input.memoryId}:${input.decision}:${revision}`;

    const draft: MemoryEventDraft =
      input.decision === "approve"
        ? {
            eventId: randomUUID() as MemoryEventDraft["eventId"],
            workspaceId: input.workspaceId,
            // The item's session, not the request's: an approval of a
            // session-scoped memory must keep it session-scoped, and the
            // projection takes the envelope's session id as the item's.
            ...(item.sessionId === undefined ? {} : { sessionId: item.sessionId }),
            actorId: input.actorUserId,
            idempotencyKey,
            occurredAt,
            schemaVersion: 1,
            type: "memory.approved",
            payload: {
              memoryId: input.memoryId,
              scope: item.scope,
              status: "approved",
              kind: item.kind,
              statement: item.statement,
              claims: [...content.payload.claims],
              anchors: [...item.anchors],
              sourceRefs: [...item.sourceRefs],
              confidence: item.confidence,
              revision,
              actor: resolved.ref,
              reasonCode: input.reasonCode,
            },
          }
        : {
            eventId: randomUUID() as MemoryEventDraft["eventId"],
            workspaceId: input.workspaceId,
            ...(item.sessionId === undefined ? {} : { sessionId: item.sessionId }),
            actorId: input.actorUserId,
            idempotencyKey,
            occurredAt,
            schemaVersion: 1,
            type: input.decision === "archive" ? "memory.archived" : "memory.rejected",
            payload: {
              memoryId: input.memoryId,
              scope: item.scope,
              status: input.decision === "archive" ? "archived" : "rejected",
              revision,
              actor: resolved.ref,
              reasonCode: input.reasonCode,
            },
          };

    const result = await memory.append(draft);
    // MEMORY FIRST, THEN THE QUEUE — the decision argued at the `propose`
    // call site applies here unchanged, and is not re-litigated: the two
    // writes cannot share a transaction, and a queue row for a decision the
    // memory store refused would tell owners about a settlement that does not
    // exist. A store rejection therefore enqueues nothing.
    //
    // THE RESIDUAL GAP, extended rather than repeated: as in `propose`, a
    // failed enqueue is not repaired by retrying the request, because a fresh
    // `eventId` is minted per call. For `settle` the gap is wider and stated
    // plainly: the memory store does not refuse a second decision on the same
    // memory (unlike a second proposal, which `memory_id_reuse` blocks), so a
    // retried or repeated decision lands as a new event at the next revision —
    // and now queues a second pending row with it. `settle`'s
    // `idempotencyKey` names the revision it targets, not the request, so the
    // log does not dedupe the retry either. Same follow-up as `propose`'s —
    // derive `eventId` from the idempotencyKey — not this slice's fix.
    if (result.status !== "rejected") {
      await enqueue(activity, input.workspaceId, input.actorUserId, draft);
    }
    return afterAppend(memory, input.workspaceId, input.memoryId, result);
  };

  const refresh = async (input: RefreshMemoryInput): Promise<MemoryOutcome<MemoryItem>> => {
    const resolved = await callerOf(input);
    if (resolved === undefined) {
      return refuse("forbidden");
    }
    if (!SHARED_SCOPES.includes(input.scope)) {
      return refuse("invalid");
    }

    const items = await memory.items(input.workspaceId);
    const superseded = items.find((candidate) => candidate.id === input.supersedesMemoryId);
    if (superseded === undefined) {
      return refuse("not_found");
    }
    // Two rules, because a refresh is two acts: it authors content and it
    // retires a memory. The stricter of the two decides.
    if (
      !resolved.policy.canPropose(resolved.ref, input.scope) ||
      !resolved.policy.canApprove(resolved.ref, superseded)
    ) {
      return refuse("forbidden");
    }

    const events = await memory.events(input.workspaceId);
    const content = lastContentEvent(events, input.supersedesMemoryId);
    const revision = (content?.payload.revision ?? 0) + 1;

    const draft: MemoryEventDraft = {
      eventId: randomUUID() as MemoryEventDraft["eventId"],
      workspaceId: input.workspaceId,
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      actorId: input.actorUserId,
      idempotencyKey: `refresh:${input.memoryId}:${input.supersedesMemoryId}`,
      occurredAt: new Date().toISOString(),
      schemaVersion: 1,
      type: "memory.refreshed",
      payload: {
        memoryId: input.memoryId,
        scope: input.scope,
        status: "refreshed",
        kind: input.kind,
        statement: input.statement,
        claims: [...input.claims],
        anchors: [...input.anchors],
        sourceRefs: [...input.sourceRefs],
        confidence: input.confidence,
        revision,
        actor: resolved.ref,
        reasonCode: input.reasonCode,
        supersedesMemoryId: input.supersedesMemoryId,
      },
    };

    const result = await memory.append(draft);
    return afterAppend(memory, input.workspaceId, input.memoryId, result);
  };

  const list = async (input: ListMemoryInput): Promise<MemoryOutcome<readonly MemoryItem[]>> => {
    const resolved = await callerOf(input);
    if (resolved === undefined) {
      return refuse("forbidden");
    }
    const items = await memory.items(input.workspaceId);
    // The policy is the filter, not a convenience: a member who may not read a
    // memory must not learn that it exists, and the same call answers that for
    // every scope without a second rule per scope.
    return ok(
      items.filter(
        (item) =>
          resolved.policy.canRead(resolved.ref, item) &&
          (input.sessionId === undefined || item.sessionId === input.sessionId),
      ),
    );
  };

  /**
   * The agent-start package for one lane.
   *
   * The package is assembled from the store's own replay, filtered by the
   * caller's policy, and rendered by `context-core`. Nothing here decides what a
   * memory means: the projection decides what exists, the policy decides who may
   * read it, and the package builder decides what fits.
   *
   * `localIndexHits` is empty on purpose. Retrieval is CP4's, and it is local —
   * the server has no index of the caller's repository and should not pretend
   * to.
   */
  const agentStart = async (
    input: AgentStartMemoryInput,
  ): Promise<MemoryOutcome<AgentStartMemoryPackage>> => {
    const resolved = await callerOf(input);
    if (resolved === undefined) {
      return refuse("forbidden");
    }
    const events = await memory.events(input.workspaceId);
    const snapshot = createMemoryProjection({ workspaceId: input.workspaceId }).rebuild(events);

    return ok(
      buildAgentStartMemoryPackage({
        actor: resolved.ref,
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: input.laneId,
        userPrompt: input.userPrompt,
        ...(input.sessionGoal === undefined ? {} : { sessionGoal: input.sessionGoal }),
        ...(input.removedMemoryIds === undefined
          ? {}
          : { removedMemoryIds: input.removedMemoryIds }),
        // The policy is the one production rule, not a fresh one written for
        // this path: a memory the caller may not read never reaches the prompt.
        memoryPolicy: { scopePolicy: resolved.policy },
        memoryItems: snapshot.items,
        freshness: input.freshness,
        localIndexHits: [],
      }),
    );
  };

  return { propose, settle, refresh, list, agentStart };
};
