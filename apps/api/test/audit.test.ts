import assert from "node:assert/strict";
import test from "node:test";
import type { UserId, WorkspaceId } from "@codehaven/contracts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createAuditRecorder } from "../src/audit.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const USER_B = "99999999-9999-4999-8999-999999999999" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const START = "2026-01-01T00:00:00.000Z";

const setup = () => {
  let clock = new Date(START);
  const port = createMemoryAuditPort();
  let counter = 0;
  const recorder = createAuditRecorder({
    port,
    now: () => clock,
    nextId: () => {
      counter += 1;
      return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
    },
  });
  return {
    recorder,
    events: port.events,
    advance: (ms: number): void => {
      clock = new Date(clock.getTime() + ms);
    },
  };
};

test("record appends one event per call with actor, action, target and timestamp", async () => {
  const { recorder, events } = setup();

  await recorder.record({
    workspaceId: WORKSPACE,
    actorUserId: OWNER,
    action: "invite.create",
    targetType: "invitation",
    targetId: "33333333-3333-4333-8333-333333333333",
    metadata: { role: "editor" },
  });

  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    eventId: "00000000-0000-4000-8000-000000000001",
    workspaceId: WORKSPACE,
    actorUserId: OWNER,
    action: "invite.create",
    targetType: "invitation",
    targetId: "33333333-3333-4333-8333-333333333333",
    metadata: { role: "editor" },
    createdAt: START,
  });
});

test("events are append-only: a second record never touches the first", async () => {
  const { recorder, events } = setup();

  await recorder.record({
    workspaceId: WORKSPACE,
    actorUserId: OWNER,
    action: "invite.create",
    targetType: "invitation",
    targetId: "33333333-3333-4333-8333-333333333333",
  });
  const first = events[0];
  await recorder.record({
    workspaceId: WORKSPACE,
    actorUserId: OWNER,
    action: "member.remove",
    targetType: "member",
    targetId: USER_B,
  });

  assert.equal(events.length, 2);
  assert.equal(events[0], first);
  assert.equal(events[1]?.action, "member.remove");
  // No update shape exists: the recorded type has no revised copy to write.
  assert.equal("updatedAt" in (events[0] ?? {}), false);
});

test("metadata defaults to an empty object and the clock is injectable", async () => {
  const { recorder, events, advance } = setup();

  await recorder.record({
    workspaceId: WORKSPACE,
    actorUserId: OWNER,
    action: "invite.revoke",
    targetType: "invitation",
    targetId: "33333333-3333-4333-8333-333333333333",
  });
  assert.deepEqual(events[0]?.metadata, {});

  advance(60_000);
  await recorder.record({
    workspaceId: WORKSPACE,
    actorUserId: USER_B,
    action: "invite.accept",
    targetType: "invitation",
    targetId: "33333333-3333-4333-8333-333333333333",
    metadata: { role: "viewer" },
  });
  assert.equal(events[1]?.createdAt, "2026-01-01T00:01:00.000Z");
  assert.equal(events[0]?.createdAt, START);
});

test("the recorder stamps ids and never reuses one", async () => {
  const { recorder, events } = setup();

  for (let index = 0; index < 3; index += 1) {
    await recorder.record({
      workspaceId: WORKSPACE,
      actorUserId: OWNER,
      action: "invite.create",
      targetType: "invitation",
      targetId: `00000000-0000-4000-8000-00000000000${index}`,
    });
  }

  const ids = events.map((event) => event.eventId);
  assert.equal(new Set(ids).size, 3);
});

test("audit metadata carries identifiers and roles, never invite material", async () => {
  const { recorder, events } = setup();

  await recorder.record({
    workspaceId: WORKSPACE,
    actorUserId: OWNER,
    action: "invite.create",
    targetType: "invitation",
    targetId: "33333333-3333-4333-8333-333333333333",
    metadata: { role: "editor" },
  });

  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes("token"), false);
  assert.equal(serialized.includes("tokenHash"), false);
  // The whole story an auditor needs, and nothing that spends the invite.
  assert.deepEqual(Object.keys(events[0]?.metadata ?? {}), ["role"]);
});
