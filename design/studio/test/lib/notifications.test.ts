import { describe, expect, it } from "vitest";
import { notificationSentence, notificationTime } from "../../src/lib/notifications.ts";
import type { NotificationRecord } from "../../src/lib/api.ts";

/**
 * What one notification says, in one place.
 *
 * Two surfaces paint a notification — the title-bar popover and the account
 * page — and the server sends an address, never a description: `subjectId` is
 * an id, `kind` is a closed enum, and the memory's statement stays behind the
 * route that authorizes reading it. So the sentence is the front end's to write,
 * and it must be written once or the two surfaces disagree about what the same
 * row means.
 */

const row = (over: Partial<NotificationRecord> = {}): NotificationRecord => ({
  notificationId: "n-1",
  workspaceId: "w-1",
  recipientId: "u-1",
  kind: "memory.review",
  eventId: "e-1",
  subjectId: "6f2a4c31-9d5b-4e7a-8c10-2b3d4e5f6a7b",
  createdAt: "2026-11-05T09:00:00.000Z",
  readAt: null,
  ...over,
});

describe("the sentence a notification row carries", () => {
  it("names the thing waiting, in words a person acts on", () => {
    const said = notificationSentence(row());
    expect(said.app).toBe("Memory");
    expect(said.title).toMatch(/proposal/i);
    expect(said.body).toMatch(/decision|review/i);
  });

  it("carries no content the route did not send", () => {
    // A notification is an address, not a record. Inventing a body from the
    // subject id would put memory content into a list that only checks the
    // recipient, so the sentence must name the *kind* and nothing else.
    const said = notificationSentence(row());
    expect(said.body).not.toContain(row().subjectId);
    expect(said.body).not.toMatch(/6f2a4c31/);
  });

  it("says what an unknown kind is rather than painting nothing", () => {
    // `kind` is a closed enum on the wire, so this is the defensive branch. A
    // row that rendered blank would look like there were no notifications.
    const said = notificationSentence(row({ kind: "lane.blocked" as never }));
    expect(said.title).toMatch(/unknown|unrecognised|no sentence/i);
  });
});

describe("the time a notification row shows", () => {
  const minutesAgo = (n: number): string => new Date(Date.now() - n * 60_000).toISOString();

  it("keeps a fresh row readable and an old one dated", () => {
    expect(notificationTime(minutesAgo(0))).toBe("now");
    expect(notificationTime(minutesAgo(12))).toBe("12m");
    expect(notificationTime(minutesAgo(60 * 3))).toBe("3h");
    expect(notificationTime(minutesAgo(60 * 24 * 3))).toMatch(/[A-Za-z]/);
  });

  it("does not print a time it could not read", () => {
    expect(notificationTime("not a timestamp")).toBe("");
  });
});
