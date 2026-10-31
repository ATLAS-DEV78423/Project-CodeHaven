import { memoryContentPayloadSchema, type UserId } from "@codehaven/contracts";

/** The one kind this projection produces. The contract's enum is the authority. */
export type NotificationKind = "memory.review";

export type NotificationRecipient = {
  readonly recipientId: UserId;
  readonly kind: NotificationKind;
  readonly subjectId: string;
};

/**
 * Who must be told about one durable event.
 *
 * PURE, AND TOTAL OVER THE EVENT VOCABULARY
 *
 * The durable log's `eventTypeSchema` is an open dotted string, so this function
 * will be handed types it has never heard of. It must answer "nobody" for all of
 * them rather than throwing: a throw becomes a failed delivery, a failed
 * delivery is retried, and one unrecognised event type would then occupy the
 * drain forever while every event behind it waited. Totality is not defensive
 * style here, it is the difference between an unknown event costing nothing and
 * costing the queue.
 *
 * WHY THE OWNERS ARE AN ARGUMENT
 *
 * The payload names the proposer and the scope, never the recipients: who may
 * approve a shared memory is a property of the workspace's memberships, not of
 * the event. Passing them in keeps this function pure and keeps the query in the
 * consumer, where the tenant context lives.
 *
 * WHY NO PRIVATE-SCOPE BRANCH
 *
 * `memoryContentPayloadSchema` refuses a private scope, so a payload that parses
 * here is always shared. A second copy of the rule would drift from that one.
 *
 * WHY `memory.approved` NOTIFIES NOBODY YET
 *
 * The approved payload carries the approver as `actor`, not the proposer, so
 * telling the proposer their memory landed needs the proposal's author — a
 * lookup this slice does not do. Recorded as a gap rather than guessed at: an
 * approval notification sent to the wrong person is worse than none.
 */
export const projectEvent = (input: {
  readonly type: string;
  readonly payload: unknown;
  readonly actorId: UserId;
  readonly owners: readonly UserId[];
}): readonly NotificationRecipient[] => {
  if (input.type !== "memory.proposed") {
    return [];
  }
  const parsed = memoryContentPayloadSchema.safeParse(input.payload);
  if (!parsed.success) {
    return [];
  }
  const memory = parsed.data;
  return input.owners
    .filter((ownerId) => ownerId !== input.actorId)
    .map((recipientId) => ({
      recipientId,
      kind: "memory.review" as const,
      subjectId: memory.memoryId,
    }));
};
