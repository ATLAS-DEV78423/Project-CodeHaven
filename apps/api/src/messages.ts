import { randomUUID } from "node:crypto";
import type { WorkspaceAction } from "@codehaven/collaboration-domain";
import {
  type EventId,
  type LaneCapabilityResult,
  type LaneId,
  MESSAGE_PAGE_LIMIT,
  MESSAGE_TTL_MS,
  type Message,
  type MessageListResult,
  type MessageReceiptResult,
  type MessageRecipient,
  type MessageSender,
  type MessageSendResult,
  type MessageSignal,
  messageListQuerySchema,
  messageReceiptPayloadSchema,
  messageSendPayloadSchema,
  messageSignalSchema,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import { allowedFor } from "./authorization.ts";
import { mintLaneCapability, verifyLaneCapability } from "./lane-capability.ts";
import type {
  ActivityPort,
  LanePort,
  MembershipPort,
  MessagePort,
  StoredMessage,
} from "./ports.ts";

/**
 * The message service: the agent-to-agent message plane (increment I7).
 *
 * WHAT AUTHORIZES WHAT
 *
 * There are two callers and they are not the same kind of thing:
 *
 * - a PERSON, authorized against the caller's LIVE membership. `session.update`
 *   for a send and for a receipt, `session.read` for a list. A message reaches
 *   an agent's next prompt, so only a role that may change a session's work
 *   may put one there; a viewer may read the workspace's traffic and may not
 *   write into it.
 * - a LANE, holding a signed capability. It is not a membership and carries no
 *   role: what it may do is speak as its own lane, in its own workspace. The
 *   lane is read LIVE on every call, so a capability minted for a lane that
 *   has gone stops working at once.
 *
 * The two never mix: a capability cannot widen itself, and a person cannot
 * speak as a lane.
 *
 * WHY THE IDEMPOTENCY KEY IS THE DEDUPE, AND WHY THE SENDER IS CHECKED
 *
 * The unique constraint `(workspace_id, idempotency_key)` is what makes a
 * retried send one row. The constraint cannot know who the key belongs to,
 * though, so the service does: a key another sender already used is a
 * collision, and answering with that sender's message would be a way to read
 * it. A collision is refused, not answered.
 *
 * WHY EXPIRY IS CORRECTED AT READ TIME
 *
 * There is no reaper in this repository. A row whose `expires_at` has passed
 * reads as `expired`, and the stored status is corrected in the same write
 * that reports it — so the correction happens whenever somebody looks, and
 * the row is never deleted: a message nobody read is still evidence that
 * somebody said it.
 *
 * WHY THE STATUS ONLY MOVES FORWARD
 *
 * `pending` → `delivered` → `consumed`, and `expired` is terminal. The guard
 * is in the statement that moves the row, not in a check the caller made
 * first: a check-then-write is a race, and two readers could both see
 * `pending` and both write. A receipt that does not advance the row — a
 * repeat, a step backwards, or an expired row — is refused with `conflict`,
 * and a receipt for a row that was never delivered to the caller is refused
 * with `not_found`.
 *
 * WHY A REFUSAL NEVER NAMES A VALUE
 *
 * The outcomes carry a reason code and the route sends a fixed sentence. A
 * message id, a lane id and a body are all things a caller must not be able
 * to read out of an error.
 */

/** Why the service refused. The route turns each into a fixed envelope. */
export type MessageRejection = "forbidden" | "not_found" | "invalid" | "conflict";

/** A refusal, or the value the operation produced. */
export type MessageOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: MessageRejection };

/**
 * Who is asking.
 *
 * A person is a membership; a lane is a capability. The two are separate
 * because they are authorized differently, and a caller that could be both
 * would let one credential act with the other's authority.
 */
export type MessageCaller =
  | { readonly kind: "person"; readonly userId: UserId }
  | { readonly kind: "lane"; readonly laneId: LaneId };

export type SendMessageInput = {
  readonly caller: MessageCaller;
  readonly workspaceId: WorkspaceId;
  /** The body as it arrived. Validated here, so the route holds no rule. */
  readonly payload: unknown;
};

export type ListMessagesInput = {
  readonly caller: MessageCaller;
  readonly workspaceId: WorkspaceId;
  /** The query as it arrived. Validated here, so the route holds no rule. */
  readonly query: unknown;
};

export type ReceiptMessageInput = {
  readonly caller: MessageCaller;
  readonly workspaceId: WorkspaceId;
  /** The receipt as it arrived. Validated here, so the route holds no rule. */
  readonly payload: unknown;
};

export type MintLaneCapabilityInput = {
  readonly actorUserId: UserId;
  readonly workspaceId: WorkspaceId;
  readonly laneId: LaneId;
};

/** What the service needs to know about the caller, once it has resolved it. */
type ResolvedCaller = {
  /** The sender the message records. */
  readonly sender: MessageSender;
  /** The user the activity event is attributed to. */
  readonly actorUserId: UserId;
  /** The caller's lane, when the caller is one. */
  readonly laneId?: LaneId;
  /** The session the caller's lane belongs to, when the caller is one. */
  readonly sessionId?: SessionId;
};

export type MessageService = {
  readonly send: (input: SendMessageInput) => Promise<MessageOutcome<MessageSendResult>>;
  readonly list: (input: ListMessagesInput) => Promise<MessageOutcome<MessageListResult>>;
  readonly receipt: (input: ReceiptMessageInput) => Promise<MessageOutcome<MessageReceiptResult>>;
  readonly mintCapability: (
    input: MintLaneCapabilityInput,
  ) => Promise<MessageOutcome<LaneCapabilityResult>>;
  /**
   * Check a presented capability.
   *
   * The signature and the expiry are the signer's business; the lane's
   * continued existence is a LIVE read, because a capability minted for a
   * lane that was deleted must not work.
   */
  readonly verifyCapability: (input: {
    readonly token: string;
    readonly workspaceId: WorkspaceId;
  }) => Promise<
    | { readonly ok: true; readonly laneId: LaneId }
    | { readonly ok: false }
  >;
};

export type MessageServiceOptions = {
  readonly messages: MessagePort;
  /** The durable log the announcement rides on. */
  readonly activity: ActivityPort;
  readonly memberships: MembershipPort;
  /** The lane store: a capability names a lane, and a lane names a session. */
  readonly lanes: LanePort;
  /** The key capabilities are signed with. Never logged, never returned. */
  readonly secret: string;
  readonly now?: () => Date;
  readonly nextId?: () => string;
};

const ok = <T>(value: T): MessageOutcome<T> => ({ ok: true, value });
const refuse = <T>(reason: MessageRejection): MessageOutcome<T> => ({ ok: false, reason });

/**
 * The wire shape of one message.
 *
 * The port's row carries two timestamps the contract does not; the wire
 * carries exactly the contract's fields, and the route parses the result, so
 * an extra field here would fail the parse rather than ship.
 */
const toMessage = (row: StoredMessage): Message => ({
  messageId: row.messageId,
  workspaceId: row.workspaceId,
  sessionId: row.sessionId,
  from: row.from,
  to: row.to,
  body: row.body,
  status: row.status,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
  idempotencyKey: row.idempotencyKey,
});

/** Whether two senders are the same one. The idempotency key's owner. */
const sameSender = (a: MessageSender, b: MessageSender): boolean => {
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === "lane" && b.kind === "lane") {
    return a.laneId === b.laneId;
  }
  if (a.kind === "human" && b.kind === "human") {
    return a.userId === b.userId;
  }
  return false;
};

export const createMessageService = (options: MessageServiceOptions): MessageService => {
  const { messages, activity, memberships, lanes, secret } = options;
  const now = options.now ?? ((): Date => new Date());
  const nextId = options.nextId ?? randomUUID;

  /**
   * Resolve the caller into a sender, and authorize the call while doing it.
   *
   * A person is authorized against the live membership — the role cached on
   * the device is a snapshot, and a member demoted yesterday must not keep
   * yesterday's powers. A lane is not a membership at all: what it may do is
   * speak as itself, so the only thing to check is that the lane is still
   * there.
   */
  const resolve = async (
    caller: MessageCaller,
    workspaceId: WorkspaceId,
    action: WorkspaceAction,
  ): Promise<MessageOutcome<ResolvedCaller>> => {
    if (caller.kind === "person") {
      const allowed = await allowedFor(
        memberships,
        { actorUserId: caller.userId, workspaceId },
        action,
        "session",
      );
      if (!allowed) {
        return refuse("forbidden");
      }
      return ok({ sender: { kind: "human", userId: caller.userId }, actorUserId: caller.userId });
    }
    const lane = await lanes.findLane(workspaceId, caller.laneId);
    if (lane === undefined) {
      // The lane is gone, so the capability that named it names nothing. This
      // is a refusal and not a lookup failure: the caller must not be able to
      // tell a deleted lane from a lane in another workspace.
      return refuse("forbidden");
    }
    return ok({
      sender: { kind: "lane", laneId: lane.laneId },
      actorUserId: lane.actorId,
      laneId: lane.laneId,
      sessionId: lane.sessionId,
    });
  };

  /**
   * The session the message lives in.
   *
   * The sender's session wins, because that is where the conversation
   * happened. A person has no session of their own, so the recipient lane's
   * session is used instead. A message with no session at all — a person
   * writing to a person — has nowhere to live: the row's `session_id` is not
   * null, and a message is not a workspace-wide note.
   *
   * A broadcast to a session must be a broadcast INSIDE the sender's session:
   * crossing a session boundary is a different question this increment does
   * not answer.
   */
  const resolveSession = async (
    resolved: ResolvedCaller,
    to: MessageRecipient,
    workspaceId: WorkspaceId,
  ): Promise<MessageOutcome<SessionId>> => {
    let recipientSessionId: SessionId | undefined;
    if (to.kind === "lane") {
      const lane = await lanes.findLane(workspaceId, to.laneId);
      if (lane === undefined) {
        return refuse("not_found");
      }
      recipientSessionId = lane.sessionId;
    } else if (to.kind === "session") {
      recipientSessionId = to.sessionId;
    }
    if (
      to.kind === "session" &&
      resolved.sessionId !== undefined &&
      resolved.sessionId !== to.sessionId
    ) {
      return refuse("invalid");
    }
    const sessionId = resolved.sessionId ?? recipientSessionId;
    if (sessionId === undefined) {
      return refuse("invalid");
    }
    return ok(sessionId);
  };

  /**
   * Announce the message on the durable log.
   *
   * The payload is `messageSignalSchema`: ids and states, never the body. The
   * log is readable by every member of the workspace, and a body is content.
   *
   * The event id IS the message id. That makes the announcement idempotent: a
   * retried send re-announces the same event with the same content, and the
   * log recognises it instead of recording a second one. It also repairs the
   * case where the message was written and the announcement was lost.
   *
   * The event claims no session sequence. A session-scoped activity event must
   * carry the engine's next number for that session, and a message is not a
   * coordination event the engine replays — claiming that number would put a
   * message in the middle of the session's ordering. The session the message
   * belongs to travels in the payload.
   */
  const announce = async (message: StoredMessage, resolved: ResolvedCaller): Promise<void> => {
    const signal: MessageSignal = {
      messageId: message.messageId,
      sessionId: message.sessionId,
      from: message.from,
      to: message.to,
      status: message.status,
      createdAt: message.createdAt,
    };
    await activity.append({
      outboxId: nextId(),
      eventId: message.messageId,
      workspaceId: message.workspaceId,
      ...(resolved.laneId === undefined ? {} : { laneId: resolved.laneId }),
      actorId: resolved.actorUserId,
      type: "lane.message",
      schemaVersion: 1,
      payload: messageSignalSchema.parse(signal),
      occurredAt: message.createdAt,
    });
  };

  const send = async (input: SendMessageInput): Promise<MessageOutcome<MessageSendResult>> => {
    const parsed = messageSendPayloadSchema.safeParse(input.payload);
    if (!parsed.success) {
      return refuse("invalid");
    }
    const payload = parsed.data;

    const resolved = await resolve(input.caller, input.workspaceId, "session.update");
    if (!resolved.ok) {
      return refuse(resolved.reason);
    }
    const session = await resolveSession(resolved.value, payload.to, input.workspaceId);
    if (!session.ok) {
      return refuse(session.reason);
    }

    const createdAt = now().toISOString();
    const message: StoredMessage = {
      messageId: nextId() as EventId,
      workspaceId: input.workspaceId,
      sessionId: session.value,
      from: resolved.value.sender,
      to: payload.to,
      body: payload.body,
      status: "pending",
      createdAt,
      expiresAt: new Date(now().getTime() + MESSAGE_TTL_MS).toISOString(),
      idempotencyKey: payload.idempotencyKey,
    };

    const written = await messages.append(message);
    let stored = message;
    let deduplicated = false;
    if (written === "duplicate") {
      const existing = await messages.findByIdempotencyKey(
        input.workspaceId,
        payload.idempotencyKey,
      );
      if (existing === undefined) {
        // The key was taken a moment ago and the row is gone. There is no
        // honest answer here: refusing is the only one that cannot hand a
        // caller somebody else's message.
        return refuse("conflict");
      }
      if (!sameSender(existing.from, resolved.value.sender)) {
        // The key belongs to another sender. The constraint deduped the write;
        // it cannot decide who owns the key, and answering with the other
        // sender's message would be a way to read it.
        return refuse("conflict");
      }
      stored = existing;
      deduplicated = true;
    }

    // Announced on both paths. A duplicate send re-announces the same event,
    // which the log recognises; and a send whose announcement was lost gets
    // it here, because the retry is the only moment the message is seen again.
    await announce(stored, resolved.value);

    return ok({ message: toMessage(stored), deduplicated });
  };

  const list = async (input: ListMessagesInput): Promise<MessageOutcome<MessageListResult>> => {
    const parsed = messageListQuerySchema.safeParse(input.query);
    if (!parsed.success) {
      return refuse("invalid");
    }
    const query = parsed.data;

    const resolved = await resolve(input.caller, input.workspaceId, "session.read");
    if (!resolved.ok) {
      return refuse(resolved.reason);
    }

    const limit = Math.min(query.limit ?? MESSAGE_PAGE_LIMIT, MESSAGE_PAGE_LIMIT);
    // The expiry correction, before the read that reports it: a row whose time
    // has passed reads as `expired` and is stored that way.
    await messages.expireDue(input.workspaceId, now().toISOString());

    if (input.caller.kind === "lane") {
      // The credential is the lane, whatever the query says. A `laneId` in the
      // query is deliberately ignored rather than refused: ignoring it cannot
      // widen the answer (the recipient predicate below is the caller's own
      // lane), and refusing would let a caller distinguish which lane ids the
      // workspace has by the difference between a refusal and an empty inbox.
      const rows = await messages.list({
        workspaceId: input.workspaceId,
        limit,
        addressedLaneId: input.caller.laneId,
        ...(query.sessionId === undefined ? {} : { sessionId: query.sessionId }),
      });
      return ok({ messages: rows.map(toMessage) });
    }

    // A member sees the workspace's traffic: everything addressed to the lane
    // it asked about, and everything that lane sent.
    const rows = await messages.list({
      workspaceId: input.workspaceId,
      limit,
      ...(query.sessionId === undefined ? {} : { sessionId: query.sessionId }),
      ...(query.laneId === undefined ? {} : { laneId: query.laneId }),
    });
    return ok({ messages: rows.map(toMessage) });
  };

  /**
   * Whether the caller is the recipient of this message.
   *
   * A lane is the recipient of what was addressed to it, and of what was
   * addressed to the session it is in. A person is the recipient of what was
   * addressed to a human — the one kind that names no lane and no session.
   *
   * A row that is not the caller's is `not_found`, exactly like a row that
   * does not exist: the two must be indistinguishable, or the answer tells
   * the caller where somebody else's traffic lives.
   */
  const addressedTo = (row: StoredMessage, resolved: ResolvedCaller): boolean => {
    if (resolved.laneId === undefined) {
      return row.to.kind === "human";
    }
    if (row.to.kind === "lane") {
      return row.to.laneId === resolved.laneId;
    }
    if (row.to.kind === "session") {
      return row.to.sessionId === resolved.sessionId;
    }
    return false;
  };

  const receipt = async (input: ReceiptMessageInput): Promise<MessageOutcome<MessageReceiptResult>> => {
    const parsed = messageReceiptPayloadSchema.safeParse(input.payload);
    if (!parsed.success) {
      return refuse("invalid");
    }
    const payload = parsed.data;

    const resolved = await resolve(input.caller, input.workspaceId, "session.update");
    if (!resolved.ok) {
      return refuse(resolved.reason);
    }

    const at = now().toISOString();
    // The same correction the list makes: an expired message must be expired
    // before the receipt decides whether it may move.
    await messages.expireDue(input.workspaceId, at);

    const updated: StoredMessage[] = [];
    for (const messageId of payload.messageIds) {
      const row = await messages.find(input.workspaceId, messageId);
      if (row === undefined || !addressedTo(row, resolved.value)) {
        return refuse("not_found");
      }
      const moved =
        payload.state === "delivered"
          ? await messages.markDelivered(input.workspaceId, messageId, at)
          : await messages.markConsumed(input.workspaceId, messageId, at);
      if (moved === undefined) {
        // Nothing advanced. A receipt that does not advance is refused, not
        // answered as a no-op: it is either a repeat, a step backwards, or a
        // row that was never delivered (the `pending` guard in the port is
        // what makes all three indistinguishable). Status only ever moves
        // forward, and `conflict` is the one answer for every attempt that
        // did not move it.
        return refuse("conflict");
      }
      updated.push(moved);
    }
    return ok({ messages: updated.map(toMessage) });
  };

  const mintCapability = async (
    input: MintLaneCapabilityInput,
  ): Promise<MessageOutcome<LaneCapabilityResult>> => {
    // Only a person may mint one. An agent that could mint a capability could
    // mint one for ANOTHER lane, which is exactly the escalation the
    // capability exists to prevent.
    const allowed = await allowedFor(
      memberships,
      { actorUserId: input.actorUserId, workspaceId: input.workspaceId },
      "session.update",
      "session",
    );
    if (!allowed) {
      return refuse("forbidden");
    }
    const lane = await lanes.findLane(input.workspaceId, input.laneId);
    if (lane === undefined) {
      return refuse("not_found");
    }
    const minted = mintLaneCapability({
      claims: {
        capabilityId: nextId(),
        laneId: lane.laneId,
        workspaceId: input.workspaceId,
      },
      secret,
      now,
    });
    return ok({
      capability: {
        token: minted.token,
        laneId: lane.laneId,
        workspaceId: input.workspaceId,
        expiresAt: minted.expiresAt,
      },
    });
  };

  const verifyCapability = async (input: {
    readonly token: string;
    readonly workspaceId: WorkspaceId;
  }): Promise<{ readonly ok: true; readonly laneId: LaneId } | { readonly ok: false }> => {
    const verified = verifyLaneCapability({ token: input.token, secret, now });
    if (verified.status === "rejected") {
      return { ok: false };
    }
    // The capability names one workspace. A capability presented against
    // another workspace's URL is refused: the path is what the caller is
    // asking about, and the credential does not get to move it.
    if (verified.claims.workspaceId !== input.workspaceId) {
      return { ok: false };
    }
    // The live read. A capability minted for a lane that has since been
    // deleted must not work, and a signed token cannot say so.
    const lane = await lanes.findLane(input.workspaceId, verified.claims.laneId);
    if (lane === undefined) {
      return { ok: false };
    }
    return { ok: true, laneId: lane.laneId };
  };

  return { send, list, receipt, mintCapability, verifyCapability };
};
