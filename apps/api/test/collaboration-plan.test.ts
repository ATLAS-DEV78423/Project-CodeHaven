import assert from "node:assert/strict";
import test from "node:test";
import type {
  PlanStepId,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import { createMemoryMembershipPort, membershipKey } from "../src/adapters/memory.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryPlanPort } from "../src/adapters/memory-plan.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createAuditRecorder } from "../src/audit.ts";
import { createCollaborationPlanService, type PlanRef } from "../src/collaboration-plan.ts";
import { createCollaborationSessionService } from "../src/collaboration-sessions.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const COMMENTER = "33333333-3333-4333-8333-333333333333" as UserId;
const VIEWER = "44444444-4444-4444-8444-444444444444" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const SESSION = "66666666-6666-4666-8666-666666666666" as SessionId;
const OTHER_SESSION = "77777777-7777-4777-8777-777777777777" as SessionId;
const STEP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as PlanStepId;
const STEP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as PlanStepId;
const STEP_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as PlanStepId;
const STEP_D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as PlanStepId;
const BASE_COMMIT = "a".repeat(40);
const START = "2026-01-01T00:00:00.000Z";

const setup = () => {
  let clock = new Date(START);
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const plan = createMemoryPlanPort();
  const memberships = createMemoryMembershipPort();
  const audit = createMemoryAuditPort();

  const sessionService = createCollaborationSessionService({
    sessions,
    lanes,
    memberships,
    audit: createAuditRecorder({ port: audit, now: () => clock }),
    now: () => clock,
  });
  const planService = createCollaborationPlanService({
    plan,
    sessions,
    memberships,
    now: () => clock,
  });

  const join = (userId: UserId, role: WorkspaceRole, removedAt?: string): void => {
    memberships.memberships.set(membershipKey(userId, WORKSPACE), {
      userId,
      workspaceId: WORKSPACE,
      role,
      ...(removedAt === undefined ? {} : { removedAt }),
    });
  };

  const advance = (ms: number): void => {
    clock = new Date(clock.getTime() + ms);
  };

  return { sessionService, planService, sessions, plan, memberships, join, advance };
};

type Fixture = ReturnType<typeof setup>;

const ref = (actorUserId: UserId, sessionId: SessionId = SESSION): PlanRef => ({
  actorUserId,
  workspaceId: WORKSPACE,
  sessionId,
});

/** A workspace with all four roles and one open session, owned by OWNER. */
const seeded = async () => {
  const fixture = setup();
  fixture.join(OWNER, "owner");
  fixture.join(EDITOR, "editor");
  fixture.join(COMMENTER, "commenter");
  fixture.join(VIEWER, "viewer");
  const created = await fixture.sessionService.createSession({
    ...ref(OWNER),
    sessionId: SESSION,
    goal: "ship CP3",
    baseCommit: BASE_COMMIT,
  });
  assert.ok(created.ok, "the fixture session must be created");
  return fixture;
};

const addStep = (fixture: Fixture, stepId: PlanStepId, title: string, actor: UserId = OWNER) =>
  fixture.planService.createStep({ ...ref(actor), stepId, title });

test("a viewer and a commenter may read a plan but not change it", async () => {
  const fixture = await seeded();

  assert.ok((await addStep(fixture, STEP_A, "first")).ok);

  for (const reader of [VIEWER, COMMENTER]) {
    const read = await fixture.planService.readPlan(ref(reader));
    assert.ok(read.ok, `${reader} must be able to read the plan`);
    assert.equal(read.value.steps.length, 1);
  }

  // `plan.update` is owner-and-editor. A commenter can comment; they cannot
  // decide what the session is going to do.
  const denied = await addStep(fixture, STEP_B, "second", COMMENTER);
  assert.equal(denied.ok === false && denied.reason, "forbidden");

  const viewerDenied = await addStep(fixture, STEP_B, "second", VIEWER);
  assert.equal(viewerDenied.ok === false && viewerDenied.reason, "forbidden");
  assert.equal(fixture.plan.steps.size, 1);
});

test("a removed member cannot read the plan", async () => {
  const fixture = await seeded();
  fixture.join(EDITOR, "editor", "2025-12-31T00:00:00.000Z");

  const result = await fixture.planService.readPlan(ref(EDITOR));

  assert.equal(result.ok === false && result.reason, "forbidden");
});

test("steps are appended in order and start pending at version 1", async () => {
  const fixture = await seeded();

  const first = await addStep(fixture, STEP_A, "first");
  assert.ok(first.ok);
  assert.equal(first.value.ordinal, 0);
  assert.equal(first.value.state, "pending");
  assert.equal(first.value.version, 1);

  fixture.advance(1000);
  const second = await addStep(fixture, STEP_B, "second");
  assert.ok(second.ok);
  assert.equal(second.value.ordinal, 1, "an appended step goes after the highest ordinal");

  const explicit = await fixture.planService.createStep({
    ...ref(OWNER),
    stepId: STEP_C,
    title: "inserted",
    ordinal: 0,
  });
  assert.ok(explicit.ok);
  assert.equal(explicit.value.ordinal, 0);

  const read = await fixture.planService.readPlan(ref(OWNER));
  assert.ok(read.ok);
  // Two steps share ordinal 0 and the order is still total: `(ordinal, id)`.
  assert.deepEqual(
    read.value.steps.map((step) => step.stepId),
    [STEP_A, STEP_C, STEP_B],
  );
});

test("a duplicate step id and a closed session are refused", async () => {
  const fixture = await seeded();
  assert.ok((await addStep(fixture, STEP_A, "first")).ok);

  const duplicate = await addStep(fixture, STEP_A, "again");
  assert.equal(duplicate.ok === false && duplicate.reason, "already_exists");

  await fixture.sessionService.endSession(ref(OWNER));
  const closed = await addStep(fixture, STEP_B, "after the end");
  assert.equal(closed.ok === false && closed.reason, "session_closed");

  // Reading a closed session's plan still works: ending is not deleting.
  assert.ok((await fixture.planService.readPlan(ref(OWNER))).ok);
});

test("an update with the current version wins and bumps the version", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");

  fixture.advance(1000);
  const updated = await fixture.planService.updateStep({
    ...ref(EDITOR),
    stepId: STEP_A,
    expectedVersion: 1,
    state: "in_progress",
  });

  assert.ok(updated.ok);
  assert.equal(updated.value.state, "in_progress");
  assert.equal(updated.value.version, 2);
  assert.equal(updated.value.updatedAt, "2026-01-01T00:00:01.000Z");
});

test("a stale update is refused AND told what won — never a silent overwrite", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");

  // Two clients read version 1 at the same moment.
  const winner = await fixture.planService.updateStep({
    ...ref(OWNER),
    stepId: STEP_A,
    expectedVersion: 1,
    title: "first, as the owner wrote it",
  });
  assert.ok(winner.ok);

  const loser = await fixture.planService.updateStep({
    ...ref(EDITOR),
    stepId: STEP_A,
    expectedVersion: 1,
    title: "first, as the editor wrote it",
  });

  assert.equal(loser.ok === false && loser.reason, "version_conflict");
  // The whole point of the conflict response: the loser learns what is actually
  // stored, so it can merge rather than re-read and guess. A bare 409 would
  // satisfy the letter of "no silent overwrite" and not its purpose.
  assert.ok(loser.ok === false && loser.current !== undefined);
  assert.equal(loser.ok === false && loser.current?.version, 2);
  assert.equal(loser.ok === false && loser.current?.title, "first, as the owner wrote it");

  // And the losing write did not land.
  const read = await fixture.planService.readPlan(ref(OWNER));
  assert.ok(read.ok);
  assert.equal(read.value.steps[0]?.title, "first, as the owner wrote it");
  assert.equal(read.value.steps[0]?.version, 2);
});

test("an update that changes nothing is refused rather than bumping the version", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");

  const empty = await fixture.planService.updateStep({
    ...ref(OWNER),
    stepId: STEP_A,
    expectedVersion: 1,
  });

  // A no-op update would still increment the version and invalidate every other
  // client's token for no change at all.
  assert.equal(empty.ok === false && empty.reason, "invalid");

  const read = await fixture.planService.readPlan(ref(OWNER));
  assert.ok(read.ok);
  assert.equal(read.value.steps[0]?.version, 1, "the version must not have moved");
});

test("an unknown state and an unknown version are both refused", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");

  const badState = await fixture.planService.updateStep({
    ...ref(OWNER),
    stepId: STEP_A,
    expectedVersion: 1,
    state: "nearly-done",
  });
  assert.equal(badState.ok === false && badState.reason, "invalid");

  const badVersion = await fixture.planService.updateStep({
    ...ref(OWNER),
    stepId: STEP_A,
    expectedVersion: 0,
    state: "done",
  });
  assert.equal(badVersion.ok === false && badVersion.reason, "invalid");

  const missing = await fixture.planService.updateStep({
    ...ref(OWNER),
    stepId: STEP_D,
    expectedVersion: 1,
    state: "done",
  });
  assert.equal(missing.ok === false && missing.reason, "not_found");
});

test("a step is retired by abandoning it, not by deleting it", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");

  const abandoned = await fixture.planService.updateStep({
    ...ref(OWNER),
    stepId: STEP_A,
    expectedVersion: 1,
    state: "abandoned",
  });

  assert.ok(abandoned.ok);
  assert.equal(abandoned.value.state, "abandoned");
  // The row survives: a plan records what was intended and then not done.
  assert.equal(fixture.plan.steps.size, 1);
});

test("dependencies are recorded in one direction and removed idempotently", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");
  await addStep(fixture, STEP_B, "second");

  const added = await fixture.planService.addDependency({
    ...ref(OWNER),
    stepId: STEP_B,
    dependsOnStepId: STEP_A,
  });
  assert.ok(added.ok);
  assert.equal(added.value.stepId, STEP_B);
  assert.equal(added.value.dependsOnStepId, STEP_A);

  const read = await fixture.planService.readPlan(ref(OWNER));
  assert.ok(read.ok);
  assert.equal(read.value.dependencies.length, 1);

  const removed = await fixture.planService.removeDependency({
    ...ref(OWNER),
    stepId: STEP_B,
    dependsOnStepId: STEP_A,
  });
  assert.ok(removed.ok);
  assert.deepEqual(removed.value.dependencies, []);

  // Removing an edge that is not there is already what the caller asked for.
  const again = await fixture.planService.removeDependency({
    ...ref(OWNER),
    stepId: STEP_B,
    dependsOnStepId: STEP_A,
  });
  assert.ok(again.ok);
});

test("a self-dependency and a duplicate edge are refused", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");

  const self = await fixture.planService.addDependency({
    ...ref(OWNER),
    stepId: STEP_A,
    dependsOnStepId: STEP_A,
  });
  assert.equal(self.ok === false && self.reason, "cycle");

  await addStep(fixture, STEP_B, "second");
  assert.ok(
    (
      await fixture.planService.addDependency({
        ...ref(OWNER),
        stepId: STEP_B,
        dependsOnStepId: STEP_A,
      })
    ).ok,
  );
  const duplicate = await fixture.planService.addDependency({
    ...ref(OWNER),
    stepId: STEP_B,
    dependsOnStepId: STEP_A,
  });
  assert.equal(duplicate.ok === false && duplicate.reason, "already_exists");
});

test("a direct cycle is refused", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");
  await addStep(fixture, STEP_B, "second");
  assert.ok(
    (
      await fixture.planService.addDependency({
        ...ref(OWNER),
        stepId: STEP_B,
        dependsOnStepId: STEP_A,
      })
    ).ok,
  );

  // B waits for A. Making A wait for B closes the loop and neither could ever
  // start.
  const cycle = await fixture.planService.addDependency({
    ...ref(OWNER),
    stepId: STEP_A,
    dependsOnStepId: STEP_B,
  });

  assert.equal(cycle.ok === false && cycle.reason, "cycle");
  assert.equal(fixture.plan.dependencies.size, 1, "the refused edge must not be stored");
});

test("a transitive cycle is refused", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");
  await addStep(fixture, STEP_B, "second");
  await addStep(fixture, STEP_C, "third");

  // A waits for B, B waits for C. C waiting for A is a three-step loop, which a
  // check that only compared the two ends of the new edge would miss.
  for (const [stepId, dependsOnStepId] of [
    [STEP_A, STEP_B],
    [STEP_B, STEP_C],
  ] as const) {
    assert.ok(
      (await fixture.planService.addDependency({ ...ref(OWNER), stepId, dependsOnStepId })).ok,
    );
  }

  const cycle = await fixture.planService.addDependency({
    ...ref(OWNER),
    stepId: STEP_C,
    dependsOnStepId: STEP_A,
  });

  assert.equal(cycle.ok === false && cycle.reason, "cycle");
  assert.equal(fixture.plan.dependencies.size, 2);
});

test("a dependency may not name a step from another session", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");
  assert.ok(
    (
      await fixture.sessionService.createSession({
        ...ref(OWNER),
        sessionId: OTHER_SESSION,
        goal: "another session",
        baseCommit: BASE_COMMIT,
      })
    ).ok,
  );
  assert.ok(
    (
      await fixture.planService.createStep({
        ...ref(OWNER, OTHER_SESSION),
        stepId: STEP_D,
        title: "belongs elsewhere",
      })
    ).ok,
  );

  const crossed = await fixture.planService.addDependency({
    ...ref(OWNER),
    stepId: STEP_A,
    dependsOnStepId: STEP_D,
  });

  // A step in another session is not found from here — which also keeps this
  // from being a way to probe another session's contents.
  assert.equal(crossed.ok === false && crossed.reason, "not_found");
});

test("a dependency requires plan.update", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");
  await addStep(fixture, STEP_B, "second");

  const denied = await fixture.planService.addDependency({
    ...ref(VIEWER),
    stepId: STEP_B,
    dependsOnStepId: STEP_A,
  });

  assert.equal(denied.ok === false && denied.reason, "forbidden");
  assert.equal(fixture.plan.dependencies.size, 0);
});

test("a plan step from a session the caller cannot see is not found", async () => {
  const fixture = await seeded();
  await addStep(fixture, STEP_A, "first");

  const result = await fixture.planService.readPlan(ref(OWNER, OTHER_SESSION));

  assert.equal(result.ok === false && result.reason, "not_found");
});
