import { afterEach, describe, expect, it } from "vitest";
import { renderToHtml, renderToText } from "./render.tsx";
import { NotificationRow, Notifications, ackRow } from "../src/pages/account/Notifications.tsx";
import { NotificationsPopover } from "../src/ui/NotificationsPopover.tsx";
import { AckRefusal } from "../src/ui/notification-card.tsx";
import { applyRead } from "../src/lib/notifications.ts";
import { SessionError, type NotificationRecord } from "../src/lib/api.ts";
import { describe as describeError } from "../src/lib/session.ts";

/**
 * The two notification surfaces, on real rows.
 *
 * Both used to paint a baked-in list — the popover a snapshot request, a comment
 * from Grace Hopper and a memory proposal; the account page three "example"
 * cards. Every one of those named a thing the server had never said, and a
 * person who acted on them was chasing a row that did not exist. A notification
 * carries an id and a kind and nothing else, so what these pages may say is
 * exactly: something of this kind is waiting, and here is when.
 */

const now = (minutesAgo: number): string => new Date(Date.now() - minutesAgo * 60_000).toISOString();

const unread = (over: Partial<NotificationRecord> = {}): NotificationRecord => ({
  notificationId: "8c1f2b3a-4d5e-4f6a-9b8c-1d2e3f4a5b6c",
  workspaceId: "w-1",
  recipientId: "u-1",
  kind: "memory.review",
  eventId: "e-1",
  subjectId: "6f2a4c31-9d5b-4e7a-8c10-2b3d4e5f6a7b",
  createdAt: now(12),
  readAt: null,
  ...over,
});

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as { document?: unknown }).document;
});

interface Call {
  readonly url: string;
  readonly method: string;
}

/** Records every call and answers per-call, for the write flow. */
const stubFetchCalls = (
  answer: (call: Call) => { readonly status: number; readonly body?: unknown },
): Call[] => {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call: Call = { url: String(input), method: init.method ?? "GET" };
    calls.push(call);
    const result = answer(call);
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return calls;
};

/** A page with a readable CSRF cookie, so a write does not ask for one first. */
const withCsrfCookie = (): void => {
  (globalThis as { document?: unknown }).document = { cookie: "ch_csrf=test-token" };
};

describe("a notification row", () => {
  it("says what is waiting, and when", () => {
    const text = renderToText(
      <NotificationRow notification={unread()} workspaceId="w-1" onRead={() => {}} />,
    );
    expect(text).toMatch(/proposal/i);
    expect(text).toMatch(/12m/);
  });

  it("offers the ack only while the row is unread", () => {
    const open = renderToHtml(<NotificationRow notification={unread()} workspaceId="w-1" onRead={() => {}} />);
    expect(open).toContain("Mark read");

    const read = renderToHtml(
      <NotificationRow notification={unread({ readAt: now(1) })} workspaceId="w-1" onRead={() => {}} />,
    );
    expect(read).not.toContain("Mark read");
    expect(
      renderToText(<NotificationRow notification={unread({ readAt: now(1) })} workspaceId="w-1" onRead={() => {}} />),
    ).toMatch(/read/i);
  });

  it("does not print the ids it was given", () => {
    // `subjectId` names a memory this list is not authorized to read, and a
    // recipient id is a person. Neither is a thing the surface needs to show.
    const html = renderToHtml(<NotificationRow notification={unread()} workspaceId="w-1" onRead={() => {}} />);
    expect(html).not.toContain(unread().subjectId);
    expect(html).not.toContain(unread().recipientId);
    expect(html).not.toMatch(/@[a-z0-9.-]+\.[a-z]{2,}/i);
  });
});

describe("the account notifications page", () => {
  it("lists the rows it was given, not the examples it used to carry", () => {
    const html = renderToHtml(<Notifications initial={{ workspaceId: "w-1", rows: [unread()] }} />);
    expect(html).toContain("Mark read");
    // The deleted `SAMPLE`.
    expect(html).not.toContain("web-client");
    expect(html).not.toContain("refactor-auth");
    expect(html).not.toContain("can you check the token rotation");
  });

  it("says there is nothing when the server sent nothing", () => {
    const text = renderToText(<Notifications initial={{ workspaceId: "w-1", rows: [] }} />);
    expect(text).toMatch(/nothing is waiting/i);
  });

  it("keeps saying the preferences have no route, while the rows above it do", () => {
    // The two halves of this page are different truths: the list is read from the
    // server, the switches have no route at all. The page must not let one imply
    // the other.
    const html = renderToHtml(<Notifications initial={{ workspaceId: "w-1", rows: [] }} />);
    expect(html).toContain("no route");
    expect(html).toMatch(/<button[^>]*role="switch"[^>]*disabled/);
  });
});

describe("the title-bar bell", () => {
  it("counts unread rows it actually read", () => {
    const html = renderToHtml(
      <NotificationsPopover
        initial={{ workspaceId: "w-1", rows: [unread(), unread({ notificationId: "n-2" }), unread({ notificationId: "n-3", readAt: now(30) })] }}
      />,
    );
    expect(html).toMatch(/aria-label="Notifications, 2 unread"/);
    // The positive control for the test below: the dot is the same element that
    // used to be unconditional, so asserting it is absent means something only
    // because it is present here.
    expect(html).toMatch(/bg-violet-500/);
  });

  it("shows no dot at all when every row is read", () => {
    const html = renderToHtml(
      <NotificationsPopover initial={{ workspaceId: "w-1", rows: [unread({ readAt: now(30) })] }} />,
    );
    expect(html).toMatch(/aria-label="Notifications"/);
    // The mock bell carried an unconditional violet dot: a permanent "you have
    // news" that was true or false by luck.
    expect(html).not.toMatch(/bg-violet-500/);
  });

  it("paints nothing until it is opened", () => {
    const html = renderToHtml(<NotificationsPopover initial={{ workspaceId: "w-1", rows: [unread()] }} />);
    expect(html).not.toMatch(/aria-label="Memory:/);
  });
});

/**
 * The ack as one path, not two halves.
 *
 * Fix round 1, finding 2: the POST was proven at `api.ts` and a read row was
 * proven at a rendered list, but nothing ran the glue — the row's own
 * `notificationId` reaching the call, the server's `readAt` coming back out of
 * it, and the merge landing on exactly that row in both surfaces. `ackRow` is
 * what the "Mark read" button calls, `applyRead` is what its `onRead` does;
 * run together against a stubbed fetch, they are the whole flow without a DOM.
 */
describe("the ack write flow, start to finish", () => {
  it("acks the clicked row's own path, and the server's read time lands in both surfaces", async () => {
    withCsrfCookie();
    const target = unread({ notificationId: "n-1", createdAt: now(30) });
    const waiting = unread({ notificationId: "n-2", createdAt: now(5) });
    // A read time only the server could have set, distinct from both rows'
    // `createdAt`s: whatever reaches the list must be this, not a local time.
    const serverReadAt = "2026-12-01T08:30:00.000Z";
    const calls = stubFetchCalls(() => ({
      status: 200,
      body: { notification: { ...target, readAt: serverReadAt } },
    }));

    let rows: readonly NotificationRecord[] = [waiting, target];
    await ackRow({
      notification: target,
      workspaceId: "w-1",
      onRead: (id, readAt) => {
        rows = applyRead(rows, id, readAt);
      },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/notifications/n-1/read");

    // The merge touched exactly this row, with the server's time.
    expect(rows.find((row) => row.notificationId === "n-1")?.readAt).toBe(serverReadAt);
    expect(rows.find((row) => row.notificationId === "n-2")?.readAt).toBeNull();

    const page = renderToHtml(<Notifications initial={{ workspaceId: "w-1", rows }} />);
    // The acked row shows the server's state; the other still offers the ack.
    expect(page).toContain(">Read<");
    expect(page).toContain("Mark read");
    expect(renderToText(<Notifications initial={{ workspaceId: "w-1", rows }} />)).toMatch(/1 unread/);
    // The bell counts from the same merged list — one copy of the rows, both
    // surfaces reading it.
    expect(renderToHtml(<NotificationsPopover initial={{ workspaceId: "w-1", rows }} />)).toMatch(
      /aria-label="Notifications, 1 unread"/,
    );
  });

  it("flips nothing when the server refuses the ack, and says so", async () => {
    withCsrfCookie();
    stubFetchCalls(() => ({
      status: 404,
      body: { code: "not_found", message: "the requested resource is not available" },
    }));

    let reports = 0;
    const refusal = await ackRow({
      notification: unread(),
      workspaceId: "w-1",
      onRead: () => {
        reports += 1;
      },
    }).catch((reason: unknown) => reason);

    // A refused ack reports nothing, so no surface merges it.
    expect(reports).toBe(0);
    expect(refusal).toBeInstanceOf(SessionError);
    expect((refusal as SessionError).code).toBe("not_found");

    const pageText = renderToText(<Notifications initial={{ workspaceId: "w-1", rows: [unread()] }} />);
    expect(pageText).toContain("Mark read");
    expect(pageText).toMatch(/1 unread/);
    // No surface merges a refused ack: the row shows no read state anywhere.
    expect(renderToHtml(<Notifications initial={{ workspaceId: "w-1", rows: [unread()] }} />)).not.toContain(
      ">Read<",
    );

    // What both surfaces render when they catch this: `setAckError(describe(reason))`
    // / `setError(describe(reason))` into the shared line, the server's mapped
    // sentence under a fixed prefix.
    const line = renderToText(<AckRefusal message={describeError(refusal)} />);
    expect(line).toContain("Still unread — the server refused the ack:");
    expect(line).toMatch(/no longer exists/);
  });
});
