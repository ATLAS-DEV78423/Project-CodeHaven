import assert from "node:assert/strict";
import test from "node:test";
import type {
  CommentId,
  EventId,
  PlanStepId,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import { createMemoryMembershipPort, membershipKey } from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryCommentPort } from "../src/adapters/memory-comments.ts";
import { createMemoryRepositoryLinkPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryPlanPort } from "../src/adapters/memory-plan.ts";
import { createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import {
  type CommentRef,
  createCollaborationCommentService,
} from "../src/collaboration-comments.ts";

/**
 * The comment service: what an anchor means, and who may say it.
 *
 * The interesting cases are all about TIME. A comment is a record of what
 * somebody said about something at a moment, so the questions worth asking are
 * "what happens when the step moves", "what happens when it is gone", and "does
 * a path comment notice that the file has moved on". Those are the three
 * `anchorState` values, and each has a test below.
 *
 * The second half is authorization: the matrix already says `comment.create` is
 * owner/editor/commenter and `comment.read` is everyone, so the tests assert that
 * the service actually goes through it rather than trusting the caller.
 */

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const COMMENTER = "33333333-3333-4333-8333-333333333333" as UserId;
const VIEWER = "44444444-4444-4444-8444-444444444444" as UserId;
const STRANGER = "55555555-5555-4555-8555-555555555555" as UserId;
const WORKSPACE = "66666666-6666-4666-8666-666666666666" as WorkspaceId;
const SESSION = "77777777-7777-4777-8777-777777777777" as SessionId;
const OTHER_SESSION = "88888888-8888-4888-8888-888888888888" as SessionId;
const STEP = "99999999-9999-4999-8999-999999999999" as PlanStepId;
const EVENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as EventId;
const COMMENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as CommentId;
const COMMENT_TWO = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as CommentId;
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const HEAD = "fedcba9876543210fedcba9876543210fedcba98";
const START = "2026-01-01T00:00:00.000Z";

const setup = () => {
  let clock = new Date(START);
  const sessions = createMemorySessionPort();
  const plan = createMemoryPlanPort();
  const activity = createMemoryActivityPort({ now: () => clock });
  const comments = createMemoryCommentPort();
  const memberships = createMemoryMembershipPort();
  const repositoryLinks = createMemoryRepositoryLinkPort();

  const service = createCollaborationCommentService({
    comments,
    sessions,
    memberships,
    plan,
    activity,
    repositoryLinks,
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

  const openSession = async (sessionId: SessionId = SESSION): Promise<void> => {
    await sessions.createSession(
      {
        sessionId,
        workspaceId: WORKSPACE,
        goal: "review the change",
        baseCommit: BASE_COMMIT,
        state: "open",
        createdBy: OWNER,
        createdAt: START,
      },
      {
        sessionId,
        workspaceId: WORKSPACE,
        userId: OWNER,
        joinedAsRole: "owner",
        joinedAt: START,
      },
    );
  };

  const addStep = async (version = 1, sessionId: SessionId = SESSION): Promise<void> => {
    await plan.createStep({
      stepId: STEP,
      workspaceId: WORKSPACE,
      sessionId,
      ordinal: 0,
      title: "write the adapter",
      state: "pending",
      version,
      createdBy: OWNER,
      createdAt: START,
      updatedAt: START,
    });
  };

  return {
    service,
    sessions,
    plan,
    activity,
    comments,
    memberships,
    repositoryLinks,
    join,
    advance,
    openSession,
    addStep,
  };
};

type Fixture = ReturnType<typeof setup>;

const ref = (userId: UserId, sessionId: SessionId = SESSION): CommentRef => ({
  actorUserId: userId,
  workspaceId: WORKSPACE,
  sessionId,
});

/** A fixture with one session, one step at version 1, and four live roles. */
const seeded = async (): Promise<Fixture> => {
  const fixture = setup();
  fixture.join(OWNER, "owner");
  fixture.join(EDITOR, "editor");
  fixture.join(COMMENTER, "commenter");
  fixture.join(VIEWER, "viewer");
  await fixture.openSession();
  await fixture.addStep(1);
  return fixture;
};

const say = (
  fixture: Fixture,
  userId: UserId,
  overrides: {
    readonly commentId?: CommentId;
    readonly body?: string;
    readonly anchor?: unknown;
    readonly sessionId?: SessionId;
  } = {},
) =>
  fixture.service.createComment({
    ...ref(userId, overrides.sessionId),
    commentId: overrides.commentId ?? COMMENT,
    body: overrides.body ?? "this step is wrong",
    anchor: overrides.anchor ?? { kind: "plan_step", stepId: STEP, stepVersion: 1 },
  });

// ---------------------------------------------------------------------------
// Anchors, and what time does to them
// ---------------------------------------------------------------------------

test("a comment on a plan step is anchored while the step is still that version", async () => {
  const fixture = await seeded();

  const created = await say(fixture, EDITOR);

  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(created.value.anchorState, "anchored");
  assert.equal(created.value.comment.body, "this step is wrong");
  assert.deepEqual(created.value.comment.anchor, {
    kind: "plan_step",
    stepId: STEP,
    stepVersion: 1,
  });

  const listed = await fixture.service.listComments(ref(VIEWER));
  assert.equal(listed.ok, true);
  if (!listed.ok) return;
  assert.equal(listed.value.length, 1);
  assert.equal(listed.value[0]?.anchorState, "anchored");
});

test("a comment written against an older version reads as outdated, immediately", async () => {
  const fixture = await seeded();
  await fixture.plan.replaceStep(
    {
      stepId: STEP,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      ordinal: 0,
      title: "write the adapter",
      state: "pending",
      version: 2,
      createdBy: OWNER,
      createdAt: START,
      updatedAt: START,
    },
    1,
  );

  const created = await say(fixture, EDITOR);

  // The client commented on version 1 while the step is at version 2. Saying so
  // on the first read is better than letting the comment appear to be about
  // code nobody has looked at.
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(created.value.anchorState, "outdated");
  assert.equal(
    created.value.comment.anchor.kind === "plan_step" && created.value.comment.anchor.stepVersion,
    1,
    "the anchor keeps the version it was written against",
  );
});

test("a comment whose step is gone reads as orphaned and is not deleted", async () => {
  const fixture = await seeded();
  assert.ok((await say(fixture, EDITOR)).ok);

  // The step is removed from the store entirely — the case a foreign key with
  // `on delete cascade` would have handled by deleting the comment too.
  fixture.plan.steps.delete(STEP);

  const listed = await fixture.service.listComments(ref(VIEWER));
  assert.equal(listed.ok, true);
  if (!listed.ok) return;
  assert.equal(listed.value.length, 1, "the comment survives the thing it was about");
  assert.equal(listed.value[0]?.anchorState, "orphaned");
});

test("an activity anchor is anchored while the event exists", async () => {
  const fixture = await seeded();
  const eventId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const appended = await fixture.activity.append({
    outboxId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    eventId,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    actorId: OWNER,
    type: "plan.step.updated",
    schemaVersion: 1,
    sessionSequence: 1,
    payload: { stepId: STEP },
    occurredAt: START,
  });
  assert.equal(appended.status, "appended");

  const created = await say(fixture, EDITOR, {
    anchor: { kind: "activity", eventId },
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(created.value.anchorState, "anchored");
});

test("an activity anchor naming an event that does not exist is not found", async () => {
  const fixture = await seeded();

  const refused = await say(fixture, EDITOR, { anchor: { kind: "activity", eventId: EVENT } });

  // Refused at creation rather than stored and later reported orphaned: an event
  // that never existed is a client bug, not a comment about something lost.
  assert.equal(refused.ok, false);
  if (refused.ok) return;
  assert.equal(refused.reason, "not_found");
});

test("a path comment is anchored at its commit and outdated once the head moves", async () => {
  const fixture = await seeded();
  await fixture.repositoryLinks.saveRepositoryLink({
    workspaceId: WORKSPACE,
    remoteUrl: "github.com/codehaven/haven",
    defaultBranch: "main",
    confirmedBy: OWNER,
    confirmedAt: START,
    confirmedHead: BASE_COMMIT,
  });

  const created = await say(fixture, EDITOR, {
    commentId: COMMENT_TWO,
    body: "this branch is never taken",
    anchor: { kind: "path", path: "src/index.ts", commit: BASE_COMMIT },
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(created.value.anchorState, "anchored");

  // The workspace's confirmed head moves on, which is the only signal this
  // service has that the file may have changed.
  await fixture.repositoryLinks.saveRepositoryLink({
    workspaceId: WORKSPACE,
    remoteUrl: "github.com/codehaven/haven",
    defaultBranch: "main",
    confirmedBy: OWNER,
    confirmedAt: START,
    confirmedHead: HEAD,
  });

  const listed = await fixture.service.listComments(ref(VIEWER));
  assert.equal(listed.ok, true);
  if (!listed.ok) return;
  assert.equal(listed.value[0]?.anchorState, "outdated");
});

test("a path comment on a workspace with no confirmed link stays anchored", async () => {
  const fixture = await seeded();

  const created = await say(fixture, EDITOR, {
    anchor: { kind: "path", path: "src/index.ts", commit: BASE_COMMIT },
  });

  // Nothing contradicts the anchor, so nothing is claimed. The alternative —
  // reporting `outdated` because a comparison could not be made — would make
  // every path comment stale in a workspace that never linked a repository.
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(created.value.anchorState, "anchored");
});

// ---------------------------------------------------------------------------
// The anchor must be in this session
// ---------------------------------------------------------------------------

test("a step from another session is not a valid anchor here", async () => {
  const fixture = await seeded();
  await fixture.openSession(OTHER_SESSION);
  // Move the step into the other session. The memory store keys steps by id, so
  // this is a delete and a re-add rather than an update.
  fixture.plan.steps.delete(STEP);
  await fixture.plan.createStep({
    stepId: STEP,
    workspaceId: WORKSPACE,
    sessionId: OTHER_SESSION,
    ordinal: 0,
    title: "elsewhere",
    state: "pending",
    version: 1,
    createdBy: OWNER,
    createdAt: START,
    updatedAt: START,
  });

  const refused = await say(fixture, EDITOR);

  // `not_found` rather than `forbidden`: from this session the step is not
  // visible, and saying which of the two it is would let a caller probe another
  // session's plan.
  assert.equal(refused.ok, false);
  if (refused.ok) return;
  assert.equal(refused.reason, "not_found");
});

test("a comment on an unknown session is not found", async () => {
  const fixture = await seeded();

  const refused = await say(fixture, EDITOR, { sessionId: OTHER_SESSION });

  assert.equal(refused.ok, false);
  if (refused.ok) return;
  assert.equal(refused.reason, "not_found");
});

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

test("a viewer may read comments and may not write one", async () => {
  const fixture = await seeded();
  assert.ok((await say(fixture, EDITOR)).ok);

  assert.equal((await fixture.service.listComments(ref(VIEWER))).ok, true);

  const refused = await say(fixture, VIEWER, { commentId: COMMENT_TWO });
  assert.equal(refused.ok, false);
  if (refused.ok) return;
  assert.equal(refused.reason, "forbidden");
});

test("a commenter may write one", async () => {
  const fixture = await seeded();

  const created = await say(fixture, COMMENTER);

  // `comment.create` is owner/editor/commenter: commenting is what the role
  // exists for, and a commenter who could not comment would be a role with no
  // purpose.
  assert.equal(created.ok, true);
});

test("a removed member and a stranger are both refused", async () => {
  const fixture = await seeded();
  fixture.join(EDITOR, "editor", "2026-01-02T00:00:00.000Z");

  const removed = await say(fixture, EDITOR);
  assert.equal(removed.ok, false);
  if (removed.ok) return;
  assert.equal(removed.reason, "forbidden");

  // STRANGER was never joined: no membership row at all, which is the same
  // answer as a removed one.
  const stranger = await say(fixture, STRANGER, { commentId: COMMENT_TWO });
  assert.equal(stranger.ok, false);
  if (stranger.ok) return;
  assert.equal(stranger.reason, "forbidden");
});

// ---------------------------------------------------------------------------
// Validation, resolution and listing
// ---------------------------------------------------------------------------

test("a body that says nothing and an anchor of the wrong shape are both invalid", async () => {
  const fixture = await seeded();

  const empty = await say(fixture, EDITOR, { body: "   " });
  assert.equal(empty.ok, false);
  if (empty.ok) return;
  assert.equal(empty.reason, "invalid");

  const badAnchor = await say(fixture, EDITOR, {
    commentId: COMMENT_TWO,
    anchor: { kind: "diff" },
  });
  assert.equal(badAnchor.ok, false);
  if (badAnchor.ok) return;
  assert.equal(badAnchor.reason, "invalid");
});

test("a comment body is trimmed before it is stored", async () => {
  const fixture = await seeded();

  const created = await say(fixture, EDITOR, { body: "  leading and trailing  " });

  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(created.value.comment.body, "leading and trailing");
});

test("a reused comment id is a conflict", async () => {
  const fixture = await seeded();
  assert.ok((await say(fixture, EDITOR)).ok);

  const again = await say(fixture, EDITOR, { body: "a different remark" });

  assert.equal(again.ok, false);
  if (again.ok) return;
  assert.equal(again.reason, "already_exists");
});

test("resolving is idempotent and keeps the first resolution", async () => {
  const fixture = await seeded();
  assert.ok((await say(fixture, EDITOR)).ok);

  const first = await fixture.service.resolveComment({ ...ref(EDITOR), commentId: COMMENT });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.value.comment.resolvedBy, EDITOR);
  assert.equal(first.value.comment.resolvedAt, START);

  fixture.advance(60_000);
  const second = await fixture.service.resolveComment({ ...ref(OWNER), commentId: COMMENT });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  // Who settled it, and when, is a fact: a second click does not re-date it or
  // claim it for whoever clicked.
  assert.equal(second.value.comment.resolvedBy, EDITOR);
  assert.equal(second.value.comment.resolvedAt, START);
});

test("a viewer may not resolve, and a comment from another session is not found", async () => {
  const fixture = await seeded();
  assert.ok((await say(fixture, EDITOR)).ok);

  const byViewer = await fixture.service.resolveComment({ ...ref(VIEWER), commentId: COMMENT });
  assert.equal(byViewer.ok, false);
  if (byViewer.ok) return;
  assert.equal(byViewer.reason, "forbidden");

  await fixture.openSession(OTHER_SESSION);
  const fromElsewhere = await fixture.service.resolveComment({
    ...ref(EDITOR, OTHER_SESSION),
    commentId: COMMENT,
  });
  assert.equal(fromElsewhere.ok, false);
  if (fromElsewhere.ok) return;
  assert.equal(fromElsewhere.reason, "not_found");
});

test("a list hides resolved comments unless asked, and filters by step", async () => {
  const fixture = await seeded();
  assert.ok((await say(fixture, EDITOR)).ok);
  assert.ok(
    (
      await say(fixture, EDITOR, {
        commentId: COMMENT_TWO,
        anchor: { kind: "path", path: "src/index.ts", commit: BASE_COMMIT },
      })
    ).ok,
  );
  assert.ok((await fixture.service.resolveComment({ ...ref(EDITOR), commentId: COMMENT })).ok);

  const open = await fixture.service.listComments(ref(VIEWER));
  assert.equal(open.ok, true);
  if (!open.ok) return;
  assert.deepEqual(
    open.value.map((entry) => entry.comment.commentId),
    [COMMENT_TWO],
  );

  const all = await fixture.service.listComments({ ...ref(VIEWER), includeResolved: true });
  assert.equal(all.ok, true);
  if (!all.ok) return;
  assert.equal(all.value.length, 2);

  const byStep = await fixture.service.listComments({
    ...ref(VIEWER),
    includeResolved: true,
    stepId: STEP,
  });
  assert.equal(byStep.ok, true);
  if (!byStep.ok) return;
  assert.deepEqual(
    byStep.value.map((entry) => entry.comment.commentId),
    [COMMENT],
  );
});

test("comments may be added after a session has ended", async () => {
  const fixture = await seeded();
  await fixture.sessions.closeSession(WORKSPACE, SESSION, "2026-01-02T00:00:00.000Z");

  const created = await say(fixture, EDITOR);

  // A review remark is exactly what the end of a session produces. Refusing it
  // would make the last thing anybody wants to say the one thing the product
  // will not record.
  assert.equal(created.ok, true);
});
