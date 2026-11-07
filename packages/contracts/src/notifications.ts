import { z } from "zod";
import { eventIdSchema, notificationIdSchema, userIdSchema, workspaceIdSchema } from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

/** The page a notification list answers at most. A larger `limit` is clamped. */
export const NOTIFICATION_PAGE_LIMIT = 50;

/**
 * What a notification is asking for.
 *
 * One member today, and a closed enum rather than a free string: a client
 * branches on this to decide the sentence it paints, so an unknown kind must be
 * a contract error rather than a row that renders as nothing.
 */
export const notificationKindSchema = z.enum(["memory.review"]);

/**
 * One thing a person has to act on, addressed to them alone.
 *
 * `subjectId` names the thing to look at and carries no content: the memory's
 * statement, its claims and its anchors stay behind the route that authorizes a
 * read of them. A notification that carried the text would leak a workspace
 * record to a notification list that only checks the recipient.
 *
 * `eventId` is the dedupe key's other half. The table's unique
 * `(recipient_id, event_id)` is what makes a consumer's retry safe: the same
 * event delivered twice writes one row, so a crash between the write and the
 * queue's `delivered` mark cannot double a notification.
 */
export const notificationSchema = z.strictObject({
  notificationId: notificationIdSchema,
  workspaceId: workspaceIdSchema,
  recipientId: userIdSchema,
  kind: notificationKindSchema,
  eventId: eventIdSchema,
  subjectId: z.string().min(1).max(64),
  createdAt: isoTimestampSchema,
  /** `null` while unread. Required-nullable, because "unread" is a known state. */
  readAt: isoTimestampSchema.nullable(),
});

export const notificationListResultSchema = z.strictObject({
  notifications: z.array(notificationSchema).max(NOTIFICATION_PAGE_LIMIT),
});

export const notificationReadResultSchema = z.strictObject({
  notification: notificationSchema,
});

export type NotificationKind = z.infer<typeof notificationKindSchema>;
export type Notification = z.infer<typeof notificationSchema>;
export type NotificationListResult = z.infer<typeof notificationListResultSchema>;
export type NotificationReadResult = z.infer<typeof notificationReadResultSchema>;
