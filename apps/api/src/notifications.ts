import { randomUUID } from "node:crypto";
import { projectEvent, retryDelayMs } from "@codehaven/collaboration-domain";
import type { EventId, NotificationId, UserId, WorkspaceId } from "@codehaven/contracts";
import type {
  ActivityPort,
  MembershipPort,
  NotificationPort,
  StoredNotification,
} from "./ports.ts";

/** How many rows one drain takes. Small on purpose: a read triggers it. */
export const DRAIN_LIMIT = 20;

/** After this many failed attempts a row is abandoned rather than retried. */
export const MAX_ATTEMPTS = 5;

/**
 * How long one drain holds a row it claimed.
 *
 * The lease covers the window between `claimPending` committing and the row
 * being marked. It is short because the work is short — a lookup and an insert
 * per recipient — and a lease that outlived a crashed consumer would delay the
 * retry it exists to allow.
 */
export const DRAIN_LEASE_MS = 30_000;

/** What one drain did. Counts, not rows: the caller logs the shape of the pass. */
export type DrainResult = {
  /** Rows the queue handed this drain. Zero means the workspace was caught up. */
  readonly claimed: number;
  /** Rows marked delivered, which is one per event successfully projected. */
  readonly delivered: number;
  /**
   * Recipients projected across the batch.
   *
   * A retry after a crash between the write and the mark projects the same
   * people again and counts them again — `append`'s `"duplicate"` answer is what
   * makes that harmless. So this is "people this pass addressed", not "rows this
   * pass created".
   */
  readonly notified: number;
  /** Rows rescheduled with a backoff. */
  readonly failed: number;
  /** Rows given up on: too many failures, or an event that no longer exists. */
  readonly abandoned: number;
};

export type NotificationListInput = {
  readonly recipientId: UserId;
  readonly workspaceId: WorkspaceId;
  readonly limit: number;
};

export type NotificationReadInput = {
  readonly recipientId: UserId;
  readonly notificationId: NotificationId;
  /**
   * The workspace the route named. Required, and enforced on the row.
   *
   * The table's select policy is the recipient predicate, so a lookup that
   * ignored this would still find the caller's own row in another tenant — and
   * authorization has already approved the request against the workspace in the
   * URL. The result would be a write to a workspace the route never named. A row
   * outside this workspace is `not_found`, exactly like a row that does not
   * exist: the two must be indistinguishable, or the answer tells the caller
   * where somebody else's notification lives.
   */
  readonly workspaceId: WorkspaceId;
};

/**
 * `not_found` covers absent, another workspace, and another person's row. Those
 * three collapse on purpose: a caller must not be able to tell a row that is
 * not theirs from a row that does not exist, because the difference is
 * information about somebody else's list.
 */
export type NotificationReadOutcome =
  | { readonly ok: true; readonly value: StoredNotification }
  | { readonly ok: false; readonly reason: "not_found" };

export type NotificationService = {
  readonly drain: (input: {
    readonly workspaceId: WorkspaceId;
    readonly limit: number;
  }) => Promise<DrainResult>;
  readonly list: (input: NotificationListInput) => Promise<readonly StoredNotification[]>;
  readonly markRead: (input: NotificationReadInput) => Promise<NotificationReadOutcome>;
};

export type NotificationServiceOptions = {
  readonly notifications: NotificationPort;
  readonly activity: ActivityPort;
  readonly memberships: MembershipPort;
  readonly now?: () => Date;
};

/**
 * The outbox's first consumer.
 *
 * WHY A READ TRIGGERS IT
 *
 * `outbox_events` is under `force row level security` and every read needs a
 * workspace id up front. There is no `BYPASSRLS`, no `security definer`, and no
 * way to enumerate tenants — ADR-0002 rejected all three — so a background loop
 * cannot ask "which workspaces have pending rows". The honest trigger is
 * therefore someone in the workspace asking for their notifications, which is
 * also the only moment a notification is worth delivering.
 *
 * The consequence is stated rather than hidden: a workspace nobody touches
 * accumulates pending rows, and they are delivered the next time anyone in it
 * reads. That is a delivery latency, not a loss.
 *
 * WHY A FAILED DRAIN DOES NOT FAIL THE READ
 *
 * The person asked for their list, not for a delivery. A drain that threw would
 * cost them the list, and the failure is already recorded on the row as
 * `last_error_code` — which is more durable than a 500. The route wraps the
 * drain; this service records per-row failures rather than propagating them.
 *
 * WHY A THROW IS A CODE AND NOT A MESSAGE
 *
 * `last_error_code` is bounded, greppable and safe to show to whoever is on
 * call. An error's message is none of those things — it can carry a statement,
 * a host, or a value from a row — so the drain records `consumer_threw` and
 * does not record the message at all.
 *
 * The message is dropped rather than logged, and that is a deliberate gap
 * rather than a claim that logging happens elsewhere: this service has no
 * logger, and the API has none to hand it. Diagnosing one of these starts from
 * the outbox row — its `eventId` and `attempts` are enough to replay the
 * projection — rather than from a stack trace. If a logger is ever threaded
 * through, the field to record is the error's name and the `outboxId`, never
 * `error.message`.
 */
export const createNotificationService = (
  options: NotificationServiceOptions,
): NotificationService => {
  const { notifications, activity, memberships } = options;
  const now = options.now ?? ((): Date => new Date());

  const drain = async (input: {
    readonly workspaceId: WorkspaceId;
    readonly limit: number;
  }): Promise<DrainResult> => {
    const { workspaceId } = input;
    const claimed = await activity.claimPending(
      workspaceId,
      input.limit,
      new Date(now().getTime() + DRAIN_LEASE_MS).toISOString(),
    );
    if (claimed.length === 0) {
      // The common case — a person refreshing a list with nothing queued. It
      // must not cost a second query for owners nobody is going to be told
      // about.
      return { claimed: 0, delivered: 0, notified: 0, failed: 0, abandoned: 0 };
    }

    // Once per drain, not once per row. The owners of a workspace do not change
    // inside one batch, and this read is a query inside a transaction — doing it
    // per row would make a 20-row drain issue 20 identical queries every time
    // somebody opens their notification list.
    const owners = await memberships.listOwners(workspaceId);

    let delivered = 0;
    let notified = 0;
    let failed = 0;
    let abandoned = 0;

    for (const row of claimed) {
      try {
        const event = await activity.findEvent(workspaceId, row.eventId);
        if (event === undefined) {
          // The outbox row references an event that is gone. It cannot be
          // delivered and cannot be retried into existence, so it is abandoned
          // rather than looping.
          await activity.markAbandoned(workspaceId, row.outboxId, "event_missing");
          abandoned += 1;
          continue;
        }
        const recipients = projectEvent({
          type: event.type,
          payload: event.payload,
          actorId: event.actorId,
          owners,
        });
        for (const recipient of recipients) {
          await notifications.append({
            notificationId: randomUUID() as NotificationId,
            workspaceId,
            recipientId: recipient.recipientId,
            kind: recipient.kind,
            eventId: event.eventId as EventId,
            subjectId: recipient.subjectId,
            createdAt: now().toISOString(),
          });
        }
        await activity.markDelivered(workspaceId, row.outboxId, now().toISOString());
        delivered += 1;
        notified += recipients.length;
      } catch {
        // One bad row must not stop the batch: every row behind it would wait
        // for the next read, and a read is not guaranteed to come.
        if (row.attempts + 1 >= MAX_ATTEMPTS) {
          await activity.markAbandoned(workspaceId, row.outboxId, "consumer_threw");
          abandoned += 1;
        } else {
          await activity.markFailed(
            workspaceId,
            row.outboxId,
            "consumer_threw",
            new Date(now().getTime() + retryDelayMs(row.attempts)).toISOString(),
          );
          failed += 1;
        }
      }
    }

    return { claimed: claimed.length, delivered, notified, failed, abandoned };
  };

  const list = async (input: NotificationListInput): Promise<readonly StoredNotification[]> =>
    notifications.listForRecipient(input.workspaceId, input.recipientId, input.limit);

  const markRead = async (input: NotificationReadInput): Promise<NotificationReadOutcome> => {
    // One workspace value for the whole call: the lookup, the write and the
    // read-back all name the workspace the route named. A row that lives
    // elsewhere is `not_found` — the recipient predicate would happily find it,
    // which is exactly why the workspace has to be part of the lookup.
    const found = await notifications.findForRecipient(
      input.workspaceId,
      input.recipientId,
      input.notificationId,
    );
    if (found === undefined) {
      return { ok: false, reason: "not_found" };
    }
    const moved = await notifications.markRead(
      input.workspaceId,
      input.recipientId,
      input.notificationId,
      now().toISOString(),
    );
    if (!moved) {
      return { ok: false, reason: "not_found" };
    }
    // Read back rather than echo `found`: the row's `readAt` is now the FIRST
    // acknowledgement, and a second call must answer with that timestamp rather
    // than with the one this call tried to write.
    const stored = await notifications.findForRecipient(
      input.workspaceId,
      input.recipientId,
      input.notificationId,
    );
    return stored === undefined
      ? { ok: false, reason: "not_found" }
      : { ok: true, value: stored };
  };

  return { drain, list, markRead };
};
