import { markNotificationRead, type NotificationKind, type NotificationRecord } from "./api.ts";

/**
 * What a notification row says, written once.
 *
 * Two surfaces paint the same rows — the title-bar bell and the account page —
 * and a notification arrives as an address and a kind with no description
 * attached: `subjectId` names a memory whose statement is behind the route that
 * authorizes reading it, and the contract says so on purpose. So the sentence
 * belongs to this front end, and it must be one decision, in one file. Two
 * copies would mean the bell and the page disagree about what the same row is
 * asking for.
 */
const SENTENCES: Readonly<Record<NotificationKind, { app: string; title: string; body: string }>> = {
  "memory.review": {
    app: "Memory",
    title: "A proposal needs a decision",
    body: "It is waiting in the memory review queue.",
  },
};

/**
 * A kind this build has no sentence for.
 *
 * The wire's enum is closed, so reaching here means the contract moved ahead of
 * the page. A row that rendered blank would read as "nothing waiting", which is
 * the opposite of the truth, so this branch says what happened instead.
 */
const UNRECOGNISED = {
  app: "CodeHaven",
  title: "Unrecognised notification",
  body: "This row is a kind this page does not know. Open the review queue.",
};

export const notificationSentence = (
  row: NotificationRecord,
): { readonly app: string; readonly title: string; readonly body: string } =>
  SENTENCES[row.kind] ?? UNRECOGNISED;

/**
 * A row's age, short enough to sit beside a title.
 *
 * `""` for a timestamp that cannot be read. A fabricated fallback would put a
 * time on the screen that no server sent, which is the failure this whole page
 * used to be.
 */
export const notificationTime = (iso: string): string => {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const seconds = Math.floor((Date.now() - at.getTime()) / 1000);
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return at.toLocaleDateString("en", { month: "short", day: "numeric" });
};

/** Unread first, then newest — the order a person acts on. */
export const byUnreadThenNewest = (
  a: NotificationRecord,
  b: NotificationRecord,
): number => {
  if ((a.readAt === null) !== (b.readAt === null)) return a.readAt === null ? -1 : 1;
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
};

/**
 * Merge an acked row into a surface's list, carrying the server's `readAt`.
 *
 * Both surfaces hold a list and both must fold an ack into it identically: a
 * row read on the page and unread in the bell is the same lost-notification
 * failure the ack design exists to prevent. Pure and exported so the write
 * flow can be run and asserted without a DOM.
 */
export const applyRead = (
  rows: readonly NotificationRecord[],
  notificationId: string,
  readAt: string | null,
): readonly NotificationRecord[] =>
  rows.map((row) => (row.notificationId === notificationId ? { ...row, readAt } : row));

/**
 * The ack, as one callable flow: `POST …/notifications/:id/read`, then report
 * the row the server marked.
 *
 * This used to be written twice — once in the account page's row, once inline
 * in the popover's dismiss, near-verbatim. One copy now, and it is the copy
 * the test runs: what reaches `onRead` is the id and `readAt` **from the
 * answer**, never a local "clicked" flag, because a row that looks read on one
 * screen and unread on the next is a notification that got lost. The flow
 * throws when the server refuses, and the caller reports it — nothing is
 * reported to `onRead` on a refusal.
 */
export const ackNotification = async (
  workspaceId: string,
  notificationId: string,
  onRead: (notificationId: string, readAt: string | null) => void,
): Promise<NotificationRecord> => {
  const read = await markNotificationRead(workspaceId, notificationId);
  onRead(read.notificationId, read.readAt);
  return read;
};
