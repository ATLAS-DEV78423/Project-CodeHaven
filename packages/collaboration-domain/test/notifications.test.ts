import assert from "node:assert/strict";
import test from "node:test";
import type { UserId } from "@codehaven/contracts";
import { projectEvent } from "../src/notifications.ts";

const PROPOSER = "11111111-1111-4111-8111-111111111111" as UserId;
const OWNER = "22222222-2222-4222-8222-222222222222" as UserId;
const OTHER_OWNER = "33333333-3333-4333-8333-333333333333" as UserId;

const proposal = (scope: string) => ({
  memoryId: "44444444-4444-4444-8444-444444444444",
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
});

test("a shared proposal reaches the owners who must approve it", () => {
  const recipients = projectEvent({
    type: "memory.proposed",
    payload: proposal("workspace_shared"),
    actorId: PROPOSER,
    owners: [PROPOSER, OWNER, OTHER_OWNER],
  });
  // The proposer is an owner here, and is not notified about their own
  // proposal: a notification that says "you did this" is noise.
  assert.deepEqual(
    recipients.map((entry) => entry.recipientId),
    [OWNER, OTHER_OWNER],
  );
  assert.equal(recipients[0]?.kind, "memory.review");
  assert.equal(recipients[0]?.subjectId, "44444444-4444-4444-8444-444444444444");
});

test("a private-scope payload is refused by the contract, so it notifies nobody", () => {
  // Not a rule this module implements: `memoryContentPayloadSchema` refuses a
  // private scope outright, so a `memory.proposed` payload that parses is always
  // shared. This pins the reliance — if that refine is ever relaxed, this test
  // fails and the projection has to learn the rule rather than silently start
  // notifying people about somebody's private note.
  for (const scope of ["agent_private", "user_private", "portable_user"]) {
    assert.deepEqual(
      projectEvent({
        type: "memory.proposed",
        payload: proposal(scope),
        actorId: PROPOSER,
        owners: [OWNER],
      }),
      [],
    );
  }
});

test("an event type the projection does not know is zero recipients, never a throw", () => {
  // Totality is load-bearing. A throw here becomes a failed delivery, and a
  // failed delivery is retried: one unrecognised event type would occupy the
  // drain forever, and every event behind it would wait.
  assert.deepEqual(
    projectEvent({
      type: "memory.refreshed",
      payload: proposal("workspace_shared"),
      actorId: PROPOSER,
      owners: [OWNER],
    }),
    [],
  );
  assert.deepEqual(
    projectEvent({
      type: "claim.requested",
      payload: { claimId: "x" },
      actorId: PROPOSER,
      owners: [OWNER],
    }),
    [],
  );
  assert.deepEqual(
    projectEvent({
      type: "invented.by_a_future_writer",
      payload: {},
      actorId: PROPOSER,
      owners: [OWNER],
    }),
    [],
  );
});

test("a payload that does not parse is zero recipients, not a crash", () => {
  // A malformed payload is a fact about one event, not a reason to stop
  // draining. The row is still delivered; only the notification is missing.
  assert.deepEqual(
    projectEvent({
      type: "memory.proposed",
      payload: { memoryId: "not-a-uuid" },
      actorId: PROPOSER,
      owners: [OWNER],
    }),
    [],
  );
  assert.deepEqual(
    projectEvent({ type: "memory.proposed", payload: null, actorId: PROPOSER, owners: [OWNER] }),
    [],
  );
});

test("a workspace with no owners notifies nobody, and does not invent one", () => {
  assert.deepEqual(
    projectEvent({
      type: "memory.proposed",
      payload: proposal("workspace_shared"),
      actorId: PROPOSER,
      owners: [],
    }),
    [],
  );
});
