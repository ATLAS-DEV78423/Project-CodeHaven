import assert from "node:assert/strict";
import test from "node:test";
import {
  NOTIFICATION_PAGE_LIMIT,
  notificationListResultSchema,
  notificationReadResultSchema,
  notificationSchema,
} from "../src/notifications.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

const NOTIFICATION = {
  notificationId: UUID,
  workspaceId: UUID,
  recipientId: UUID,
  kind: "memory.review",
  eventId: UUID,
  subjectId: "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  createdAt: "2026-10-31T10:00:00.000Z",
  readAt: null,
};

test("a notification carries who, about what, and whether it was read", () => {
  assert.equal(notificationSchema.safeParse(NOTIFICATION).success, true);
  // Unread is `null`, not absent: the server always knows the answer, and a
  // client that had to treat absent and null alike would paint two states.
  assert.equal(notificationSchema.safeParse({ ...NOTIFICATION, readAt: undefined }).success, false);
  assert.equal(
    notificationSchema.safeParse({ ...NOTIFICATION, readAt: "2026-10-31T11:00:00.000Z" }).success,
    true,
  );
});

test("a notification refuses a kind it does not define and a field it does not name", () => {
  assert.equal(
    notificationSchema.safeParse({ ...NOTIFICATION, kind: "memory.digest" }).success,
    false,
  );
  // A title or a body would be content on the wire. The row names a subject and
  // lets the reader fetch it under its own authorization.
  assert.equal(
    notificationSchema.safeParse({ ...NOTIFICATION, statement: "a secret" }).success,
    false,
  );
});

test("a list is bounded and a read answer is one row", () => {
  assert.equal(
    notificationListResultSchema.safeParse({ notifications: [NOTIFICATION] }).success,
    true,
  );
  assert.equal(notificationListResultSchema.safeParse({ notifications: [] }).success, true);
  // The bound is exercised rather than named: a schema that accepts any length
  // would pass the two assertions above, and the page limit would then live
  // only in the route that fills the array.
  assert.equal(
    notificationListResultSchema.safeParse({
      notifications: Array.from({ length: NOTIFICATION_PAGE_LIMIT }, () => NOTIFICATION),
    }).success,
    true,
  );
  assert.equal(
    notificationListResultSchema.safeParse({
      notifications: Array.from({ length: NOTIFICATION_PAGE_LIMIT + 1 }, () => NOTIFICATION),
    }).success,
    false,
  );
  assert.equal(
    notificationReadResultSchema.safeParse({ notification: NOTIFICATION }).success,
    true,
  );
  assert.equal(
    notificationReadResultSchema.safeParse({ notification: { ...NOTIFICATION, readAt: null } })
      .success,
    true,
  );
});
