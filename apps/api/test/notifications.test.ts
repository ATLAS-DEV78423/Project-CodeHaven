import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { EventId, NotificationId, UserId, WorkspaceId } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  type MemoryMembershipPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import {
  createMemoryActivityPort,
  type MemoryActivityPort,
} from "../src/adapters/memory-activity.ts";
import { createMemoryNotificationPort } from "../src/adapters/memory-notifications.ts";
import { createNotificationService, MAX_ATTEMPTS } from "../src/notifications.ts";
import type {
  ActivityPort,
  MembershipPort,
  NotificationPort,
  StoredNotification,
} from "../src/ports.ts";

/**
 * The consumer, against the memory adapters and one wrapper that records what
 * the queue was asked to do.
 *
 * The wrapper is not a second implementation: `fakeActivity` runs the real
 * `MemoryActivityPort` and only observes the three marks, so the claim, the
 * retry schedule and the terminal states are the same code the Postgres adapter
 * is measured against. What is recorded is the calls themselves, because the
 * interesting assertions are "was this row failed or abandoned" and "which
 * event was delivered" — facts the queue row stops carrying once it moves.
 *
 * The event fixtures are exact on purpose. `projectEvent` answers "nobody" for
 * a payload it cannot parse, so a fixture with a wrong enum value would satisfy
 * every "no notification" assertion for the wrong reason — the totality rule
 * silently turning a broken fixture into a green test. These are the shapes
 * `memoryContentPayloadSchema` accepts.
 */

const PROPOSER = "11111111-1111-4111-8111-111111111111" as UserId;
const OWNER = "22222222-2222-4222-8222-222222222222" as UserId;
const OTHER_OWNER = "33333333-3333-4333-8333-333333333333" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const OTHER_WORKSPACE = "99999999-9999-4999-8999-999999999999" as WorkspaceId;
const EVENT_ID = "66666666-6666-4666-8666-666666666666";
const OUTBOX_ID = "77777777-7777-4777-8777-777777777777";
const MEMORY_ID = "88888888-8888-4888-8888-888888888888";

const START = new Date("2026-10-31T00:00:00.000Z");
const fixedClock = (): Date => START;

type EventSeed = {
  readonly eventId: string;
  readonly outboxId: string;
  readonly type: string;
  readonly payload: unknown;
  readonly actorId: UserId;
};

/** A shared proposal: the one event type that notifies anybody today. */
const proposalEvent = (scope: string): EventSeed => ({
  eventId: EVENT_ID,
  outboxId: OUTBOX_ID,
  type: "memory.proposed",
  actorId: PROPOSER,
  payload: {
    memoryId: MEMORY_ID,
    scope,
    status: "proposed",
    kind: "fact",
    statement: "the deploy step needs a clean tree",
    claims: [],
    anchors: [],
    sourceRefs: [],
    confidence: 0.9,
    revision: 1,
    actor: { actorId: PROPOSER, kind: "user", ownerUserId: PROPOSER },
    reasonCode: "observed",
  },
});

/** An event the projection has never heard of. It must cost nothing. */
const unknownEvent = (): EventSeed => ({
  eventId: EVENT_ID,
  outboxId: OUTBOX_ID,
  type: "session.update",
  actorId: PROPOSER,
  payload: { goal: "ship the drain" },
});

/**
 * Write the event and its queue row straight into the memory store.
 *
 * Written rather than appended because `append` assigns the sequence and the
 * stamp from the clock, and these tests need the ids the assertions name. The
 * two maps are the adapter's own state, which is why the memory adapter exposes
 * them — the alternative is a second store that agrees with itself.
 */
const seed = (activity: MemoryActivityPort, events: readonly EventSeed[]): void => {
  events.forEach((event, index) => {
    activity.events.set(event.eventId, {
      eventId: event.eventId,
      workspaceId: WORKSPACE,
      actorId: event.actorId,
      type: event.type,
      schemaVersion: 1,
      workspaceSequence: index + 1,
      payload: event.payload,
      occurredAt: START.toISOString(),
      recordedAt: START.toISOString(),
    });
    activity.outbox.set(event.outboxId, {
      outboxId: event.outboxId,
      workspaceId: WORKSPACE,
      eventId: event.eventId,
      status: "pending",
      attempts: 0,
      availableAt: START.toISOString(),
      createdAt: START.toISOString(),
    });
  });
};

const seedOwners = (memberships: MemoryMembershipPort, owners: readonly UserId[]): void => {
  for (const ownerId of owners) {
    memberships.memberships.set(membershipKey(ownerId, WORKSPACE), {
      userId: ownerId,
      workspaceId: WORKSPACE,
      role: "owner",
    });
  }
};

type NotificationPorts = {
  readonly notifications: NotificationPort;
  readonly activity: ActivityPort;
  readonly memberships: MembershipPort;
};

type FakeActivity = {
  readonly ports: NotificationPorts;
  /** The notification store's rows, live: read after a drain. */
  readonly stored: readonly StoredNotification[];
  /** Event ids the drain marked delivered, in order. */
  readonly delivered: readonly string[];
  readonly failed: readonly { readonly outboxId: string; readonly code: string }[];
  readonly abandoned: readonly { readonly outboxId: string; readonly code: string }[];
  readonly setAttempts: (outboxId: string, attempts: number) => void;
  /** Put a delivered row back in the queue, as a crash between write and mark would. */
  readonly requeue: (eventId: string) => void;
};

const fakeActivity = (options: {
  readonly events: readonly EventSeed[];
  readonly owners: readonly UserId[];
}): FakeActivity => {
  const activity = createMemoryActivityPort({ now: fixedClock });
  const notifications = createMemoryNotificationPort();
  const memberships = createMemoryMembershipPort();
  seedOwners(memberships, options.owners);
  seed(activity, options.events);

  const delivered: string[] = [];
  const failed: { outboxId: string; code: string }[] = [];
  const abandoned: { outboxId: string; code: string }[] = [];

  // Spread first, overrides second: the observation wraps the real methods
  // rather than replacing them, so `claimPending` and the lease still run.
  const observed: ActivityPort = {
    ...activity,
    markDelivered: async (workspaceId, outboxId, at) => {
      const eventId = activity.outbox.get(outboxId)?.eventId;
      const moved = await activity.markDelivered(workspaceId, outboxId, at);
      if (moved && eventId !== undefined) {
        delivered.push(eventId);
      }
      return moved;
    },
    markFailed: async (workspaceId, outboxId, code, availableAt) => {
      const moved = await activity.markFailed(workspaceId, outboxId, code, availableAt);
      if (moved) {
        failed.push({ outboxId, code });
      }
      return moved;
    },
    markAbandoned: async (workspaceId, outboxId, code) => {
      const moved = await activity.markAbandoned(workspaceId, outboxId, code);
      if (moved) {
        abandoned.push({ outboxId, code });
      }
      return moved;
    },
  };

  return {
    ports: { notifications, activity: observed, memberships },
    stored: notifications.rows,
    delivered,
    failed,
    abandoned,
    setAttempts: (outboxId, attempts) => {
      const row = activity.outbox.get(outboxId);
      if (row !== undefined) {
        activity.outbox.set(outboxId, { ...row, attempts });
      }
    },
    requeue: (eventId) => {
      for (const [outboxId, row] of activity.outbox) {
        if (row.eventId !== eventId) {
          continue;
        }
        // `deliveredAt` goes too: a `pending` row carrying a delivery stamp is
        // a state the table's paired check refuses, and the crash this models
        // never reached the mark in the first place.
        const {
          claimedUntil: _lease,
          deliveredAt: _delivered,
          lastErrorCode: _code,
          ...rest
        } = row;
        activity.outbox.set(outboxId, {
          ...rest,
          status: "pending",
          availableAt: START.toISOString(),
        });
      }
    },
  };
};

/** The real memory adapters, with one shared proposal and two owners. */
const memoryPorts = (): NotificationPorts => {
  const activity = createMemoryActivityPort({ now: fixedClock });
  const memberships = createMemoryMembershipPort();
  seedOwners(memberships, [OWNER, OTHER_OWNER]);
  seed(activity, [proposalEvent("workspace_shared")]);
  return { notifications: createMemoryNotificationPort(), activity, memberships };
};

test("a shared proposal notifies the owners and the row is delivered once", async () => {
  const activity = fakeActivity({ events: [proposalEvent("workspace_shared")], owners: [OWNER] });
  const service = createNotificationService({ ...activity.ports, now: fixedClock });

  const first = await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.equal(first.delivered, 1);
  assert.equal(first.notified, 1);
  assert.deepEqual(activity.delivered, [EVENT_ID]);

  // Draining again finds nothing: the row is delivered, so it is not claimed.
  const second = await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.equal(second.claimed, 0);
});

test("the same event twice writes one notification", async () => {
  // The consumer crashed after writing and before marking, so the row comes
  // back. The unique (recipient_id, event_id) is what makes the retry a no-op
  // instead of a second notification for the same proposal.
  const activity = fakeActivity({ events: [proposalEvent("workspace_shared")], owners: [OWNER] });
  const service = createNotificationService({ ...activity.ports, now: fixedClock });

  await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  activity.requeue(EVENT_ID);
  const again = await service.drain({ workspaceId: WORKSPACE, limit: 10 });

  assert.equal(again.delivered, 1);
  assert.equal(activity.stored.length, 1);
});

test("a projection that throws is a failed delivery with a backoff, not a crash", async () => {
  const activity = fakeActivity({ events: [proposalEvent("workspace_shared")], owners: [OWNER] });
  const activityPorts = {
    ...activity.ports,
    activity: {
      ...activity.ports.activity,
      findEvent: async () => {
        throw new Error("store is down");
      },
    },
  };
  const service = createNotificationService({ ...activityPorts, now: fixedClock });

  const result = await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.equal(result.failed, 1);
  // `consumer_threw` is a code, not a message: the log rule applies to the queue.
  assert.deepEqual(activity.failed, [{ outboxId: OUTBOX_ID, code: "consumer_threw" }]);
});

test("an event that keeps failing is abandoned rather than retried forever", async () => {
  const activity = fakeActivity({ events: [proposalEvent("workspace_shared")], owners: [OWNER] });
  activity.setAttempts(OUTBOX_ID, MAX_ATTEMPTS - 1);
  // The failure has to be there for this to be about failing at all. Without
  // it the row projects cleanly on its fifth attempt and is delivered — which
  // is correct, and is why the brief's version of this test (which set the
  // attempts and injected no throw) asserted an abandonment the drain had no
  // reason to perform. The rule under test is "a throw at the last attempt is
  // the last failure": attempts goes 4 → 5, which is MAX_ATTEMPTS.
  const activityPorts = {
    ...activity.ports,
    activity: {
      ...activity.ports.activity,
      findEvent: async () => {
        throw new Error("store is down");
      },
    },
  };
  const service = createNotificationService({ ...activityPorts, now: fixedClock });

  await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.deepEqual(activity.abandoned, [{ outboxId: OUTBOX_ID, code: "consumer_threw" }]);
  // Abandoned, not rescheduled: a row that is retried here would be retried
  // forever, because every attempt from now on is over the cap.
  assert.deepEqual(activity.failed, []);
});

test("an unknown event type is delivered with no notification", async () => {
  const activity = fakeActivity({ events: [unknownEvent()], owners: [OWNER] });
  const service = createNotificationService({ ...activity.ports, now: fixedClock });

  const result = await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.equal(result.delivered, 1);
  assert.equal(result.notified, 0);
});

test("a list returns only the caller's notifications, newest first", async () => {
  // Two recipients, two rows. The query filters on recipient; the test is what
  // makes that filter a guarantee rather than a convention, because the table's
  // policies isolate tenants and not people.
  const service = createNotificationService({ ...memoryPorts(), now: fixedClock });
  await service.drain({ workspaceId: WORKSPACE, limit: 10 });

  const mine = await service.list({ recipientId: OWNER, workspaceId: WORKSPACE, limit: 10 });
  assert.equal(mine.length, 1);
  const theirs = await service.list({
    recipientId: OTHER_OWNER,
    workspaceId: WORKSPACE,
    limit: 10,
  });
  assert.equal(theirs.length, 1);
  assert.notEqual(mine[0]?.notificationId, theirs[0]?.notificationId);
});

test("marking read is idempotent and refuses another person's row", async () => {
  const service = createNotificationService({ ...memoryPorts(), now: fixedClock });
  await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  const [row] = await service.list({ recipientId: OWNER, workspaceId: WORKSPACE, limit: 10 });
  assert.ok(row);

  const first = await service.markRead({
    recipientId: OWNER,
    notificationId: row.notificationId,
    workspaceId: WORKSPACE,
  });
  assert.equal(first.ok, true);
  const again = await service.markRead({
    recipientId: OWNER,
    notificationId: row.notificationId,
    workspaceId: WORKSPACE,
  });
  assert.equal(again.ok, true);
  // A second acknowledgement does not move the timestamp: the first read is the
  // fact, and a timestamp that moves on every refresh is not a fact.
  assert.equal(again.ok && again.value.readAt, first.ok && first.value.readAt);

  const stolen = await service.markRead({
    recipientId: OTHER_OWNER,
    notificationId: row.notificationId,
    workspaceId: WORKSPACE,
  });
  assert.equal(stolen.ok, false);
});

test("a read through the wrong workspace is refused, and the row is left unread", async () => {
  // The recipient predicate would find this row from any workspace, because the
  // policy is `recipient_id = codehaven.user_id` and nothing else. The route,
  // though, names a workspace and authorization has already approved the caller
  // against that one — so a lookup that ignored it would write to a tenant the
  // URL never named. The workspace has to be part of the lookup, and the refusal
  // has to leave the row exactly as it was.
  const ports = memoryPorts();
  const notificationId = randomUUID() as NotificationId;
  await ports.notifications.append({
    notificationId,
    workspaceId: OTHER_WORKSPACE,
    recipientId: OWNER,
    kind: "memory.review",
    eventId: randomUUID() as EventId,
    subjectId: MEMORY_ID,
    createdAt: START.toISOString(),
  });
  const service = createNotificationService({ ...ports, now: fixedClock });

  const wrong = await service.markRead({
    recipientId: OWNER,
    notificationId,
    workspaceId: WORKSPACE,
  });
  assert.deepEqual(wrong, { ok: false, reason: "not_found" });

  // Still unread: the refusal is a refusal, not a silent write followed by a
  // not-found answer.
  const [untouched] = await service.list({
    recipientId: OWNER,
    workspaceId: OTHER_WORKSPACE,
    limit: 10,
  });
  assert.ok(untouched);
  assert.equal(untouched.readAt, undefined);

  // Through the workspace it actually lives in, the same call succeeds — so the
  // refusal above was about the workspace, not about the row being missing.
  const right = await service.markRead({
    recipientId: OWNER,
    notificationId,
    workspaceId: OTHER_WORKSPACE,
  });
  assert.equal(right.ok, true);
});
