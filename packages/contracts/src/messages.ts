import { z } from "zod";
import { eventIdSchema, laneIdSchema, sessionIdSchema, userIdSchema, workspaceIdSchema } from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

/**
 * The most characters one message body may carry.
 *
 * A message is prose between two agents, not a payload: a body longer than
 * this is a file that was pasted in, and the answer to that is a path, not a
 * larger column.
 */
export const MESSAGE_BODY_MAX_LENGTH = 2000;

/**
 * How long an undelivered message waits before it expires.
 *
 * Expiry is visible rather than silent: a message nobody read is still
 * evidence that somebody said it, and a lane that comes back after a day
 * should be told the message lapsed rather than quietly missing it.
 */
export const MESSAGE_TTL_MS = 24 * 60 * 60 * 1000;

/** The most messages one list answers at most. A larger `limit` is clamped. */
export const MESSAGE_PAGE_LIMIT = 50;

/** The most ids one receipt may name. */
export const MESSAGE_RECEIPT_LIMIT = 50;

export const messageBodySchema = z.string().min(1).max(MESSAGE_BODY_MAX_LENGTH);

/**
 * Who a message comes from.
 *
 * A lane is durable and an agent process is not: the lane is the thing that
 * owns a thread across a restart, so the sender is recorded as a lane and
 * never as the bridge's per-process agent id.
 */
export const messageSenderSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("lane"), laneId: laneIdSchema }),
  z.strictObject({ kind: z.literal("human"), userId: userIdSchema }),
]);

/**
 * Who a message is addressed to.
 *
 * `session` addresses every lane in one session: a broadcast inside a session
 * is a fact about that session's work, and crossing a session boundary is a
 * different question that this increment does not answer.
 */
export const messageRecipientSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("lane"), laneId: laneIdSchema }),
  z.strictObject({ kind: z.literal("session"), sessionId: sessionIdSchema }),
  z.strictObject({ kind: z.literal("human") }),
]);

/**
 * The state a message is in.
 *
 * `pending` is written and not yet handed to the recipient's agent,
 * `delivered` was handed over once, `consumed` was read by the model, and
 * `expired` was never handed over in time. The states are one another's
 * history, so the receipt route only ever moves a message forward.
 */
export const messageStatusSchema = z.enum(["pending", "delivered", "consumed", "expired"]);

/**
 * One message.
 *
 * The body is here and not in the activity event that announces it: the event
 * log is a durable index of what happened and stays lean, while the body is
 * read through the route that authorizes the read.
 */
export const messageSchema = z.strictObject({
  messageId: eventIdSchema,
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  from: messageSenderSchema,
  to: messageRecipientSchema,
  body: messageBodySchema,
  status: messageStatusSchema,
  createdAt: isoTimestampSchema,
  expiresAt: isoTimestampSchema,
  /**
   * The key that makes a retry safe. It is required rather than optional: a
   * chat message is the one payload where a doubled send is visible to a
   * reader, so the key is the only thing standing between a timeout and two
   * copies of the same sentence.
   */
  idempotencyKey: z.string().min(1).max(200),
});

export const messageSendPayloadSchema = z.strictObject({
  body: messageBodySchema,
  to: messageRecipientSchema,
  idempotencyKey: z.string().min(1).max(200),
});

export const messageSendResultSchema = z.strictObject({
  message: messageSchema,
  /** `true` when the same key had already been used and nothing new was written. */
  deduplicated: z.boolean(),
});

export const messageListQuerySchema = z.strictObject({
  sessionId: sessionIdSchema.optional(),
  /** A lane's own inbox: messages addressed to it, or sent by it. */
  laneId: laneIdSchema.optional(),
  limit: z.number().int().min(1).max(MESSAGE_PAGE_LIMIT).optional(),
});

export const messageListResultSchema = z.strictObject({
  messages: z.array(messageSchema).max(MESSAGE_PAGE_LIMIT),
});

/**
 * A receipt moves messages forward.
 *
 * `delivered` means the message was handed to the recipient's agent once;
 * `consumed` means that agent read it. Both name exact ids, and a receipt for
 * a message the caller did not receive is refused rather than recorded.
 */
export const messageReceiptPayloadSchema = z.strictObject({
  messageIds: z.array(eventIdSchema).min(1).max(MESSAGE_RECEIPT_LIMIT),
  state: z.enum(["delivered", "consumed"]),
});

export const messageReceiptResultSchema = z.strictObject({
  messages: z.array(messageSchema).max(MESSAGE_RECEIPT_LIMIT),
});

/**
 * What the live stream announces about a message.
 *
 * Ids and states only. The body travels behind the route that authorizes the
 * read, so a stream frame cannot carry a workspace's words to a subscriber
 * that is only entitled to the fact that a message exists.
 */
export const messageSignalSchema = z.strictObject({
  messageId: eventIdSchema,
  sessionId: sessionIdSchema,
  from: messageSenderSchema,
  to: messageRecipientSchema,
  status: messageStatusSchema,
  createdAt: isoTimestampSchema,
});

/**
 * A lane-scoped capability.
 *
 * This is what lets an agent reach the message routes without holding a
 * person's access token: it names one lane and expires, so the worst it can
 * do is speak as that lane until it lapses. It is deliberately not a workspace
 * ticket — a ticket is minted for a device reading a stream, and reusing that
 * shape here would make a read credential able to write.
 */
export const laneCapabilitySchema = z.strictObject({
  token: z.string().min(1).max(4096),
  laneId: laneIdSchema,
  workspaceId: workspaceIdSchema,
  expiresAt: isoTimestampSchema,
});

export const laneCapabilityResultSchema = z.strictObject({
  capability: laneCapabilitySchema,
});

export type MessageBody = z.infer<typeof messageBodySchema>;
export type MessageSender = z.infer<typeof messageSenderSchema>;
export type MessageRecipient = z.infer<typeof messageRecipientSchema>;
export type MessageStatus = z.infer<typeof messageStatusSchema>;
export type Message = z.infer<typeof messageSchema>;
export type MessageSendPayload = z.infer<typeof messageSendPayloadSchema>;
export type MessageSendResult = z.infer<typeof messageSendResultSchema>;
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;
export type MessageListResult = z.infer<typeof messageListResultSchema>;
export type MessageReceiptPayload = z.infer<typeof messageReceiptPayloadSchema>;
export type MessageReceiptResult = z.infer<typeof messageReceiptResultSchema>;
export type MessageSignal = z.infer<typeof messageSignalSchema>;
export type LaneCapability = z.infer<typeof laneCapabilitySchema>;
export type LaneCapabilityResult = z.infer<typeof laneCapabilityResultSchema>;
