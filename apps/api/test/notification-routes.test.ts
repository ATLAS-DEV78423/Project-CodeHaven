import assert from "node:assert/strict";

// The identity-header sign-in seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import test, { type TestContext } from "node:test";
import type { MemoryId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import { notificationListResultSchema, notificationReadResultSchema } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryFabricPort } from "../src/adapters/memory-fabric.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryNotificationPort } from "../src/adapters/memory-notifications.ts";
import { createNotificationService } from "../src/notifications.ts";
import { createApiServer } from "../src/server.ts";

/**
 * The notification routes over HTTP.
 *
 * Seeded through the real producer, not by writing the queue by hand: Task 5b
 * made `POST …/memory` enqueue a `memory.proposed` activity event, so posting a
 * proposal is what puts work on the queue — and this suite then proves the whole
 * chain: proposal → queue → drain → notification → list. Hand-seeding the
 * outbox would skip the two links that were missing until 5b, and would pass
 * against a drain nobody's route ever triggers.
 *
 * What a route test proves that the service test cannot: the status codes, the
 * wire shape the contracts schemas produce (notably `readAt: null` for a row
 * the port leaves `undefined`), and that a row a caller cannot see is
 * indistinguishable from one that does not exist.
 *
 * The one activity instance is shared between `memoryPorts` and the
 * notification service. Two instances would publish a proposal into a queue the
 * drain never reads, and every list below would be empty for a reason no
 * assertion of the drain could see.
 */

const PROPOSER = "11111111-1111-4111-8111-111111111111" as UserId;
const OWNER = "22222222-2222-4222-8222-222222222222" as UserId;
const EDITOR = "33333333-3333-4333-8333-333333333333" as UserId;
const OUTSIDER = "44444444-4444-4444-8444-444444444444" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const OTHER_WORKSPACE = "99999999-9999-4999-8999-999999999999" as WorkspaceId;
const MEMORY = "66666666-6666-4666-8666-666666666666" as MemoryId;
/** A well-formed id no row carries: the "does not exist" half of the 404 case. */
const ABSENT_NOTIFICATION = "77777777-7777-4777-8777-777777777777";
const HASH = "a".repeat(64);
const START = "2026-01-01T00:00:00.000Z";

type JsonResponse = { readonly status: number; readonly body: unknown };

const readJson = async (response: Response): Promise<JsonResponse> => ({
  status: response.status,
  body: await response.json(),
});

const headersFor = (token?: string): Record<string, string> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return headers;
};

const post = (url: string, body: unknown, token?: string): Promise<JsonResponse> =>
  fetch(url, { method: "POST", headers: headersFor(token), body: JSON.stringify(body) }).then(
    readJson,
  );

const get = (url: string, token?: string): Promise<JsonResponse> =>
  fetch(url, { headers: headersFor(token) }).then(readJson);

const asObject = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === "object" && value !== null, "the body must be an object");
  return value as Record<string, unknown>;
};

/**
 * The memory route's body, which is NOT the event payload.
 *
 * The server derives `status`, `revision` and `actor` itself; the request
 * carries only the content. `memory-routes.test.ts`'s `content()` helper is the
 * reference, and `projectEvent` answers "nobody" for a payload it cannot parse
 * — so a wrong enum value here would satisfy every "empty list" assertion for
 * the wrong reason.
 */
const proposeBody = (): Record<string, unknown> => ({
  memoryId: MEMORY,
  scope: "workspace_shared",
  kind: "decision",
  statement: "the deploy runs from main",
  claims: [],
  anchors: [{ kind: "file", path: "apps/api/src/server.ts", contentHash: HASH }],
  sourceRefs: [{ kind: "user_confirmed", refId: "ref-1", capturedAt: START }],
  confidence: 0.6,
  reasonCode: "user_confirmed",
});

type Api = {
  readonly baseUrl: string;
  readonly notificationsUrl: string;
  readonly readUrl: (notificationId: string) => string;
  readonly propose: (token: string) => Promise<JsonResponse>;
  readonly signInAs: (
    userId: UserId,
    role: WorkspaceRole,
    workspaceId?: WorkspaceId,
  ) => Promise<string>;
  /** The audit trail, so an acknowledgement is asserted rather than assumed. */
  readonly audit: ReturnType<typeof createMemoryAuditPort>;
};

const startApi = async (t: TestContext): Promise<Api> => {
  const clock = new Date(START);
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const activity = createMemoryActivityPort({ now: () => clock });
  const memory = createMemoryFabricPort();
  const audit = createMemoryAuditPort();
  const notifications = createMemoryNotificationPort();

  // One instance of each: the proposal is published to the same queue the
  // drain claims from, and the drain's `listOwners` reads the same membership
  // store the sign-in seam writes.
  const service = createNotificationService({
    notifications,
    activity,
    memberships,
    now: () => clock,
  });

  const server = createApiServer({
    ports: { devices, memberships },
    memoryPorts: { memory, memberships, activity },
    notificationPorts: { service, audit },
    now: () => clock,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");

  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  const baseUrl = `http://127.0.0.1:${address.port}`;

  const signInAs = async (
    userId: UserId,
    role: WorkspaceRole,
    workspaceId: WorkspaceId = WORKSPACE,
  ): Promise<string> => {
    memberships.memberships.set(membershipKey(userId, workspaceId), {
      userId,
      workspaceId,
      role,
    });
    const result = await post(`${baseUrl}/v1/auth/fixture-session`, {
      userId,
      workspaceId,
      role,
    });
    assert.equal(result.status, 200, "the fixture sign-in must succeed");
    const token = asObject(result.body).accessToken;
    assert.ok(typeof token === "string");
    return token;
  };

  const notificationsUrl = `${baseUrl}/v1/workspaces/${WORKSPACE}/notifications`;
  return {
    baseUrl,
    notificationsUrl,
    readUrl: (notificationId) => `${notificationsUrl}/${notificationId}/read`,
    propose: (token) => post(`${baseUrl}/v1/workspaces/${WORKSPACE}/memory`, proposeBody(), token),
    signInAs,
    audit,
  };
};

// ---------------------------------------------------------------------------
// The list, which is also the delivery
// ---------------------------------------------------------------------------

test("the list drains the workspace and returns only the caller's rows", async (t) => {
  const api = await startApi(t);
  const proposer = await api.signInAs(PROPOSER, "owner");
  assert.equal((await api.propose(proposer)).status, 201);
  const owner = await api.signInAs(OWNER, "owner");

  const response = await get(api.notificationsUrl, owner);
  assert.equal(response.status, 200);
  const body = notificationListResultSchema.parse(response.body);
  assert.equal(body.notifications.length, 1);
  assert.equal(body.notifications[0]?.kind, "memory.review");
  // The port leaves `readAt` absent and the wire requires `null`: a parsed body
  // with `undefined` here would mean the conversion is missing, not that the
  // row is unread.
  assert.equal(body.notifications[0]?.readAt, null);
  assert.equal(body.notifications[0]?.recipientId, OWNER);

  // The proposer is an owner too, and is not notified about their own proposal.
  const theirs = await get(api.notificationsUrl, proposer);
  assert.equal(theirs.status, 200);
  assert.deepEqual(notificationListResultSchema.parse(theirs.body).notifications, []);
});

test("a same-tenant editor sees an empty list", async (t) => {
  // The policies isolate tenants, not people — a member of the workspace can
  // read the workspace. The per-person narrowing is the recipient predicate in
  // the query, and this is the assertion that makes it a guarantee rather than
  // a convention.
  const api = await startApi(t);
  const proposer = await api.signInAs(PROPOSER, "owner");
  assert.equal((await api.propose(proposer)).status, 201);
  const owner = await api.signInAs(OWNER, "owner");
  const editor = await api.signInAs(EDITOR, "editor");

  // The owner's read is what drains, so the editor's empty list is not an
  // artefact of nothing having been delivered yet.
  const delivered = await get(api.notificationsUrl, owner);
  assert.equal(notificationListResultSchema.parse(delivered.body).notifications.length, 1);

  const response = await get(api.notificationsUrl, editor);
  assert.equal(response.status, 200);
  assert.deepEqual(notificationListResultSchema.parse(response.body).notifications, []);
});

// ---------------------------------------------------------------------------
// The acknowledgement
// ---------------------------------------------------------------------------

test("the recipient acknowledges their own notification and another member gets not found", async (t) => {
  const api = await startApi(t);
  const proposer = await api.signInAs(PROPOSER, "owner");
  assert.equal((await api.propose(proposer)).status, 201);
  const owner = await api.signInAs(OWNER, "owner");
  const editor = await api.signInAs(EDITOR, "editor");

  const listed = await get(api.notificationsUrl, owner);
  const [row] = notificationListResultSchema.parse(listed.body).notifications;
  assert.ok(row);
  assert.equal(row.readAt, null);

  const acknowledged = await post(api.readUrl(row.notificationId), {}, owner);
  assert.equal(acknowledged.status, 200);
  const read = notificationReadResultSchema.parse(acknowledged.body).notification;
  assert.equal(typeof read.readAt, "string");
  assert.equal(read.notificationId, row.notificationId);

  // A second acknowledgement keeps the first timestamp: the row's `read_at` is
  // the first read, not a last-seen field wearing a read field's name.
  const again = await post(api.readUrl(row.notificationId), {}, owner);
  assert.equal(again.status, 200);
  assert.equal(notificationReadResultSchema.parse(again.body).notification.readAt, read.readAt);

  // A row they cannot see is indistinguishable from one that does not exist.
  const stolen = await post(api.readUrl(row.notificationId), {}, editor);
  assert.equal(stolen.status, 404);
  assert.equal(asObject(stolen.body).code, "not_found");
  const absent = await post(api.readUrl(ABSENT_NOTIFICATION), {}, editor);
  assert.equal(absent.status, 404);
  assert.deepEqual(asObject(absent.body), asObject(stolen.body));

  // The acknowledgement is audited as a kind, not as a subject or a statement.
  // Two rows, because the route records the request: the second call was a
  // no-op on the row, not on the decision to acknowledge it.
  const events = api.audit.events.filter((event) => event.action === "notification.read");
  assert.equal(events.length, 2);
  for (const event of events) {
    assert.deepEqual(event.metadata, { kind: "memory.review" });
    assert.equal(event.targetId, undefined);
  }
});

// ---------------------------------------------------------------------------
// The workspace in the path
// ---------------------------------------------------------------------------

test("a caller from another workspace is refused", async (t) => {
  const api = await startApi(t);
  const proposer = await api.signInAs(PROPOSER, "owner");
  assert.equal((await api.propose(proposer)).status, 201);
  const outsider = await api.signInAs(OUTSIDER, "owner", OTHER_WORKSPACE);

  // `authorize` denies `cross_workspace` before the store is asked anything, so
  // this is a 403 rather than an empty list: the caller is not a member here.
  const listed = await get(api.notificationsUrl, outsider);
  assert.equal(listed.status, 403);
  assert.equal(asObject(listed.body).code, "forbidden");

  const acknowledged = await post(api.readUrl(ABSENT_NOTIFICATION), {}, outsider);
  assert.equal(acknowledged.status, 403);
  assert.equal(asObject(acknowledged.body).code, "forbidden");
});
