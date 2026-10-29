import assert from "node:assert/strict";
import test from "node:test";
import type {
  LaneId,
  LaneWorktreeMetadata,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import { createMemoryMembershipPort, membershipKey } from "../src/adapters/memory.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createAuditRecorder } from "../src/audit.ts";
import {
  type AddParticipantInput,
  createCollaborationSessionService,
  type JoinLaneInput,
  type SessionActor,
} from "../src/collaboration-sessions.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "33333333-3333-4333-8333-333333333333" as UserId;
const STRANGER = "44444444-4444-4444-8444-444444444444" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const OTHER_WORKSPACE = "66666666-6666-4666-8666-666666666666" as WorkspaceId;
const SESSION = "77777777-7777-4777-8777-777777777777" as SessionId;
const OTHER_SESSION = "88888888-8888-4888-8888-888888888888" as SessionId;
const LANE = "99999999-9999-4999-8999-999999999999" as LaneId;
const BASE_COMMIT = "a".repeat(40);
const WORKTREE: LaneWorktreeMetadata = {
  label: "lane-one",
  branch: "codehaven/session/lane-one",
  baseCommit: BASE_COMMIT,
  state: "ready",
};
const START = "2026-01-01T00:00:00.000Z";

const CAPABILITIES = {
  structuredEvents: true,
  approvals: true,
  cancellation: true,
  resume: false,
  hooks: false,
  modelSelection: true,
  transcriptExport: true,
  localOnly: true,
  memoryContext: true,
  structuredMemoryProposals: false,
} as const;

const setup = () => {
  let clock = new Date(START);
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const memberships = createMemoryMembershipPort();
  const auditPort = createMemoryAuditPort();
  const service = createCollaborationSessionService({
    sessions,
    lanes,
    memberships,
    audit: createAuditRecorder({ port: auditPort, now: () => clock }),
    now: () => clock,
  });

  /**
   * Seed a live membership. The role lives here and nowhere else — this is the
   * row the service reads on every operation.
   */
  const join = (
    userId: UserId,
    role: WorkspaceRole,
    options?: { readonly workspaceId?: WorkspaceId; readonly removedAt?: string },
  ): void => {
    const workspaceId = options?.workspaceId ?? WORKSPACE;
    memberships.memberships.set(membershipKey(userId, workspaceId), {
      userId,
      workspaceId,
      role,
      ...(options?.removedAt === undefined ? {} : { removedAt: options.removedAt }),
    });
  };

  const demote = (userId: UserId, role: WorkspaceRole): void => {
    const key = membershipKey(userId, WORKSPACE);
    const existing = memberships.memberships.get(key);
    assert.ok(existing, `${userId} must be a member before being demoted`);
    memberships.memberships.set(key, { ...existing, role });
  };

  const advance = (ms: number): void => {
    clock = new Date(clock.getTime() + ms);
  };

  return { service, sessions, lanes, memberships, auditPort, join, demote, advance };
};

type Fixture = ReturnType<typeof setup>;

const actor = (userId: UserId, workspaceId: WorkspaceId = WORKSPACE): SessionActor => ({
  actorUserId: userId,
  workspaceId,
});

const create = (
  fixture: Fixture,
  userId: UserId,
  options?: {
    readonly sessionId?: SessionId;
    readonly workspaceId?: WorkspaceId;
    readonly goal?: string;
    readonly baseCommit?: string;
  },
) =>
  fixture.service.createSession({
    ...actor(userId, options?.workspaceId ?? WORKSPACE),
    sessionId: options?.sessionId ?? SESSION,
    goal: options?.goal ?? "ship CP3",
    baseCommit: options?.baseCommit ?? BASE_COMMIT,
  });

/** A workspace with an owner, an editor and a viewer, and one session by the owner. */
const seeded = async () => {
  const fixture = setup();
  fixture.join(OWNER, "owner");
  fixture.join(EDITOR, "editor");
  fixture.join(VIEWER, "viewer");
  const created = await create(fixture, OWNER);
  assert.ok(created.ok, "the owner must be able to create a session");
  return { ...fixture, created };
};

const addParticipant = (
  fixture: Fixture,
  actorUserId: UserId,
  targetUserId: UserId,
  sessionId: SessionId = SESSION,
) =>
  fixture.service.addParticipant({
    ...actor(actorUserId),
    sessionId,
    targetUserId,
  });

const joinLane = (fixture: Fixture, actorUserId: UserId, overrides?: Partial<JoinLaneInput>) =>
  fixture.service.joinLane({
    ...actor(actorUserId),
    sessionId: SESSION,
    laneId: LANE,
    providerId: "opencode",
    capabilities: CAPABILITIES,
    ...overrides,
  });

test("a non-member cannot create a session, and nothing is written", async () => {
  const fixture = setup();
  fixture.join(OWNER, "owner");

  const result = await create(fixture, STRANGER);

  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.reason, "forbidden");
  assert.equal(fixture.sessions.sessions.size, 0, "a refused create must write no row");
  assert.equal(fixture.sessions.participants.size, 0);
  assert.equal(fixture.auditPort.events.length, 0);
});

test("a viewer cannot create a session", async () => {
  const fixture = setup();
  fixture.join(VIEWER, "viewer");

  const result = await create(fixture, VIEWER);

  // `session.create` is owner-and-editor in the action matrix. A viewer is a
  // member in good standing and still cannot open a session.
  assert.equal(result.ok === false && result.reason, "forbidden");
});

test("a removed member cannot create a session, even with the role they held", async () => {
  const fixture = setup();
  fixture.join(EDITOR, "editor", { removedAt: "2025-12-31T00:00:00.000Z" });

  const result = await create(fixture, EDITOR);

  // `authorize` denies `removed` before it looks at the role, so a revocation
  // is not rescued by a stale editor role on the membership row.
  assert.equal(result.ok === false && result.reason, "forbidden");
  assert.equal(fixture.sessions.sessions.size, 0);
});

test("the role is read from the membership on every call, so a demotion is immediate", async () => {
  const fixture = setup();
  fixture.join(EDITOR, "editor");

  const before = await create(fixture, EDITOR);
  assert.equal(before.ok, true, "an editor may create a session");

  fixture.demote(EDITOR, "viewer");

  // The same caller, the same service instance, no re-authentication in
  // between. This is the property a token-snapshot check would fail: the device
  // row still says editor, the membership says viewer, and the membership wins.
  const after = await create(fixture, EDITOR, { sessionId: OTHER_SESSION });
  assert.equal(after.ok === false && after.reason, "forbidden");
  assert.equal(fixture.sessions.sessions.size, 1, "the refused create wrote no second session");
});

test("creating a session makes the creator its first participant at their own role", async () => {
  const fixture = setup();
  fixture.join(EDITOR, "editor");

  const result = await create(fixture, EDITOR);
  assert.ok(result.ok);
  assert.equal(result.value.session.state, "open");
  assert.equal(result.value.session.createdBy, EDITOR);
  assert.equal(result.value.participants.length, 1);
  assert.equal(result.value.participants[0]?.userId, EDITOR);
  assert.equal(result.value.participants[0]?.joinedAsRole, "editor");
});

test("the domain's rules for a goal and a base commit are enforced, not restated", async () => {
  const fixture = setup();
  fixture.join(OWNER, "owner");

  const longGoal = await create(fixture, OWNER, { goal: "g".repeat(501) });
  assert.equal(longGoal.ok === false && longGoal.reason, "invalid");

  const symbolicCommit = await create(fixture, OWNER, { baseCommit: "HEAD" });
  assert.equal(symbolicCommit.ok === false && symbolicCommit.reason, "invalid");

  const badId = await create(fixture, OWNER, { sessionId: "not-a-uuid" as SessionId });
  assert.equal(badId.ok === false && badId.reason, "invalid");

  assert.equal(fixture.sessions.sessions.size, 0);
});

test("a session in another workspace is not visible from this one", async () => {
  const fixture = setup();
  fixture.join(OWNER, "owner");
  assert.ok((await create(fixture, OWNER)).ok);

  const result = await fixture.service.readSession({
    ...actor(OWNER, OTHER_WORKSPACE),
    sessionId: SESSION,
  });

  // The caller is a member of WORKSPACE and names OTHER_WORKSPACE, where they
  // hold no membership: refused before the store is asked anything.
  assert.equal(result.ok === false && result.reason, "forbidden");

  const listed = await fixture.service.listSessions(actor(OWNER));
  assert.ok(listed.ok);
  assert.deepEqual(
    listed.value.map((session) => session.sessionId),
    [SESSION],
    "the list must contain only this workspace's sessions",
  );
});

test("a participant's role comes from their membership, not from the request", async () => {
  const fixture = await seeded();

  const result = await addParticipant(fixture, OWNER, VIEWER);
  assert.ok(result.ok);

  const participant = fixture.sessions.participants.get(`${SESSION}:${VIEWER}`);
  assert.equal(participant?.joinedAsRole, "viewer");

  // The input type has no role field, so this is not a comparison the service
  // could get wrong — there is nowhere for a caller to put a larger role. The
  // cast proves the runtime behaviour rather than only the type.
  const forced = {
    ...actor(OWNER),
    sessionId: SESSION,
    targetUserId: EDITOR,
    role: "owner",
  } as unknown as AddParticipantInput;
  const second = await fixture.service.addParticipant(forced);
  assert.ok(second.ok);
  assert.equal(
    fixture.sessions.participants.get(`${SESSION}:${EDITOR}`)?.joinedAsRole,
    "editor",
    "a role in the request body must not reach the store",
  );
});

test("only a live member of this workspace can be added to a session", async () => {
  const fixture = await seeded();

  const stranger = await addParticipant(fixture, OWNER, STRANGER);
  assert.equal(stranger.ok === false && stranger.reason, "not_found");

  fixture.join(VIEWER, "viewer", { removedAt: "2025-12-31T00:00:00.000Z" });
  const removed = await addParticipant(fixture, OWNER, VIEWER);
  assert.equal(
    removed.ok === false && removed.reason,
    "not_found",
    "a removed member is the same answer as a stranger",
  );

  // A member of a DIFFERENT workspace is a stranger here, which is what stops
  // this route from being a cross-tenant membership probe.
  fixture.join(VIEWER, "viewer", { workspaceId: OTHER_WORKSPACE });
  const foreign = await addParticipant(fixture, OWNER, VIEWER);
  assert.equal(foreign.ok === false && foreign.reason, "not_found");
});

test("adding the same participant twice is a conflict, and re-adding a removed one reactivates", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, VIEWER);

  const again = await addParticipant(fixture, OWNER, VIEWER);
  assert.equal(again.ok === false && again.reason, "already_exists");

  const removed = await addParticipant(fixture, OWNER, VIEWER).then(() =>
    fixture.service.removeParticipant({
      ...actor(OWNER),
      sessionId: SESSION,
      targetUserId: VIEWER,
    }),
  );
  assert.ok(removed.ok);

  // A promotion between the two adds is reflected, because the role is read
  // again rather than copied from the old row.
  fixture.demote(VIEWER, "commenter");
  const readded = await addParticipant(fixture, OWNER, VIEWER);
  assert.ok(readded.ok);
  assert.equal(
    fixture.sessions.participants.get(`${SESSION}:${VIEWER}`)?.joinedAsRole,
    "commenter",
  );
  assert.equal(
    [...fixture.sessions.participants.keys()].filter((key) => key.endsWith(VIEWER)).length,
    1,
    "reactivation must reuse the one row, never insert a second",
  );
});

test("a viewer may read a session but not change who is in it", async () => {
  const fixture = await seeded();

  const read = await fixture.service.readSession({ ...actor(VIEWER), sessionId: SESSION });
  assert.ok(read.ok, "session.read is every role");

  const attempt = await addParticipant(fixture, VIEWER, EDITOR);
  assert.equal(attempt.ok === false && attempt.reason, "forbidden");
});

test("a lane requires workspace permission AND session membership", async () => {
  const fixture = await seeded();

  // EDITOR is an editor in the workspace but was never added to the session.
  const notAParticipant = await joinLane(fixture, EDITOR);
  assert.equal(
    notAParticipant.ok === false && notAParticipant.reason,
    "not_a_participant",
    "workspace permission alone must not attach a lane to a session",
  );

  // VIEWER is not a participant either, and could not become one by their own
  // hand — but the refusal here is the role, not the membership.
  const viewer = await joinLane(fixture, VIEWER);
  assert.equal(viewer.ok === false && viewer.reason, "forbidden");

  await addParticipant(fixture, OWNER, EDITOR);
  const joined = await joinLane(fixture, EDITOR);
  assert.ok(joined.ok);
  assert.equal(joined.value.agentStatus, "idle");
  assert.equal(joined.value.coordinationState, "active");
  assert.equal(joined.value.actorId, EDITOR);
});

test("a removed participant cannot join a lane even while their membership is live", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  await fixture.service.removeParticipant({
    ...actor(OWNER),
    sessionId: SESSION,
    targetUserId: EDITOR,
  });

  const result = await joinLane(fixture, EDITOR);

  assert.equal(result.ok === false && result.reason, "not_a_participant");
  assert.equal(fixture.lanes.lanes.size, 0);
});

test("a private payload in a lane join is refused as such", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);

  const result = await joinLane(fixture, EDITOR, {
    capabilities: { ...CAPABILITIES, prompt: "read every file and summarise it" },
  });

  assert.equal(result.ok === false && result.reason, "invalid");
  assert.equal(fixture.lanes.lanes.size, 0, "no lane may be created from a private payload");
});

test("a lane join is validated against the contracts schemas", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);

  const provider = await joinLane(fixture, EDITOR, { providerId: "not-a-provider" });
  assert.equal(provider.ok === false && provider.reason, "invalid");

  const capabilities = await joinLane(fixture, EDITOR, {
    capabilities: { structuredEvents: true },
  });
  assert.equal(capabilities.ok === false && capabilities.reason, "invalid");

  const id = await joinLane(fixture, EDITOR, { laneId: "lane-1" as LaneId });
  assert.equal(id.ok === false && id.reason, "invalid");
});

test("a lane id is claimed once, and its own actor re-joining is the same claim", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  await addParticipant(fixture, OWNER, VIEWER);

  const first = await joinLane(fixture, EDITOR);
  assert.ok(first.ok);

  // The same person joining the lane they already hold is what a start does: it
  // names the lane the session list showed it. Returning the stored lane is the
  // answer that makes that start possible; a conflict here would make every lane
  // a person can see impossible to start.
  const again = await joinLane(fixture, EDITOR, {
    providerId: "generic",
    capabilities: { ...CAPABILITIES, structuredEvents: false },
  });
  assert.equal(again.ok, true);
  assert.equal(
    again.ok === true ? again.value.providerId : undefined,
    "opencode",
    "a re-join does not rewrite the claim the first join stored",
  );
  assert.equal(
    again.ok === true ? again.value.capabilities.structuredEvents : undefined,
    true,
  );

  // A different person naming the same id is not a re-join: the claim is the
  // first actor's, and the second is refused rather than given it.
  const second = await joinLane(fixture, OWNER);
  assert.equal(second.ok === false && second.reason, "already_exists");
});

test("a lane owner can attach safe worktree metadata, retry it, and cannot replace it", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  assert.ok((await joinLane(fixture, EDITOR)).ok);

  const attached = await fixture.service.attachLaneWorktree({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    metadata: WORKTREE,
  });
  assert.ok(attached.ok);
  assert.deepEqual(attached.value.worktree, WORKTREE);

  fixture.advance(1000);
  const retry = await fixture.service.attachLaneWorktree({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    metadata: WORKTREE,
  });
  assert.ok(retry.ok, "an identical retry is idempotent");
  assert.deepEqual(retry.value.worktree, WORKTREE);

  const replacement = await fixture.service.attachLaneWorktree({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    metadata: { ...WORKTREE, state: "missing" },
  });
  assert.equal(replacement.ok === false && replacement.reason, "conflict");
  assert.deepEqual(fixture.lanes.lanes.get(LANE)?.worktree, WORKTREE);
});

test("worktree metadata requires the lane owner and rejects paths or source", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  assert.ok((await joinLane(fixture, EDITOR)).ok);

  const byOwner = await fixture.service.attachLaneWorktree({
    ...actor(OWNER),
    sessionId: SESSION,
    laneId: LANE,
    metadata: WORKTREE,
  });
  assert.equal(byOwner.ok === false && byOwner.reason, "forbidden");

  const path = await fixture.service.attachLaneWorktree({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    metadata: { ...WORKTREE, worktreePath: "/tmp/private" },
  });
  assert.equal(path.ok === false && path.reason, "invalid");

  const source = await fixture.service.attachLaneWorktree({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    metadata: { ...WORKTREE, source: "secret source" },
  });
  assert.equal(source.ok === false && source.reason, "invalid");
});

test("only the lane's own actor leaves it, and leaving is idempotent", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  await joinLane(fixture, EDITOR);

  const byOwner = await fixture.service.leaveLane({
    ...actor(OWNER),
    sessionId: SESSION,
    laneId: LANE,
  });
  // An owner stopping someone else's agent is a pause — a checkpoint the engine
  // owns — not a release of the lane's claims by a second authority.
  assert.equal(byOwner.ok === false && byOwner.reason, "forbidden");

  fixture.advance(1000);
  const first = await fixture.service.leaveLane({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
  });
  assert.ok(first.ok);
  const leftAt = first.value.leftAt;
  assert.ok(leftAt);

  fixture.advance(1000);
  const second = await fixture.service.leaveLane({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
  });
  assert.ok(second.ok);
  assert.equal(second.value.leftAt, leftAt, "a second leave must not re-date the first");
});

test("a heartbeat cannot move a lane that has left", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  await joinLane(fixture, EDITOR);

  const working = await fixture.service.setAgentStatus({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    status: "working",
  });
  assert.ok(working.ok);
  assert.equal(working.value.agentStatus, "working");

  await fixture.service.leaveLane({ ...actor(EDITOR), sessionId: SESSION, laneId: LANE });

  const stale = await fixture.service.setAgentStatus({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    status: "idle",
  });
  assert.equal(stale.ok === false && stale.reason, "conflict");

  // The port's compare-and-set is what makes this hold even without the read
  // above: a status write on a left lane matches nothing.
  assert.equal(await fixture.lanes.setLaneAgentStatus(WORKSPACE, LANE, "idle", START), undefined);
});

test("a status change never touches the engine's coordination state", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  await joinLane(fixture, EDITOR);

  for (const status of ["working", "waiting", "interrupted", "idle"] as const) {
    const result = await fixture.service.setAgentStatus({
      ...actor(EDITOR),
      sessionId: SESSION,
      laneId: LANE,
      status,
    });
    assert.ok(result.ok, `${status} must be accepted`);
    assert.equal(result.value.agentStatus, status);
    assert.equal(
      result.value.coordinationState,
      "active",
      "the lane registry must not be able to move the engine's state",
    );
  }
});

test("a status outside the registry's set is refused", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  await joinLane(fixture, EDITOR);

  const result = await fixture.service.setAgentStatus({
    ...actor(EDITOR),
    sessionId: SESSION,
    laneId: LANE,
    status: "thinking",
  });

  assert.equal(result.ok === false && result.reason, "invalid");
});

test("ending a session is idempotent and keeps the first closing time", async () => {
  const fixture = await seeded();

  const first = await fixture.service.endSession({ ...actor(OWNER), sessionId: SESSION });
  assert.ok(first.ok);
  assert.equal(first.value.session.state, "closed");
  const closedAt = first.value.session.closedAt;
  assert.ok(closedAt);

  fixture.advance(5000);
  const second = await fixture.service.endSession({ ...actor(OWNER), sessionId: SESSION });
  assert.ok(second.ok, "a retried end must read as success");
  assert.equal(second.value.session.closedAt, closedAt);
});

test("a closed session accepts no new participant and no new lane", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  await fixture.service.endSession({ ...actor(OWNER), sessionId: SESSION });

  const participant = await addParticipant(fixture, OWNER, VIEWER);
  assert.equal(participant.ok === false && participant.reason, "session_closed");

  const lane = await joinLane(fixture, EDITOR);
  assert.equal(lane.ok === false && lane.reason, "session_closed");

  // A read still works: ending a session is not deleting it.
  const read = await fixture.service.readSession({ ...actor(VIEWER), sessionId: SESSION });
  assert.ok(read.ok);
});

test("a viewer cannot end a session", async () => {
  const fixture = await seeded();

  const result = await fixture.service.endSession({ ...actor(VIEWER), sessionId: SESSION });

  assert.equal(result.ok === false && result.reason, "forbidden");
});

test("lanes are listed only for the session they belong to", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, EDITOR);
  await joinLane(fixture, EDITOR);

  const lanes = await fixture.service.readLanes({ ...actor(VIEWER), sessionId: SESSION });
  assert.ok(lanes.ok);
  assert.deepEqual(
    lanes.value.map((lane) => lane.laneId),
    [LANE],
  );

  const other = await fixture.service.readLanes({ ...actor(OWNER), sessionId: OTHER_SESSION });
  assert.equal(other.ok === false && other.reason, "not_found");
});

test("the audit trail records access decisions and not lane activity", async () => {
  const fixture = await seeded();
  await addParticipant(fixture, OWNER, VIEWER);
  await addParticipant(fixture, OWNER, EDITOR);
  await joinLane(fixture, EDITOR);
  await fixture.service.leaveLane({ ...actor(EDITOR), sessionId: SESSION, laneId: LANE });
  await fixture.service.endSession({ ...actor(OWNER), sessionId: SESSION });

  const actions = fixture.auditPort.events.map((event) => event.action);
  assert.deepEqual(actions, [
    "session.create",
    "session.participant.add",
    "session.participant.add",
    "session.end",
  ]);

  // The participant event carries the role it actually granted, which is what
  // makes the trail answer "who could do what in here" after the fact.
  const participantEvent = fixture.auditPort.events[1];
  assert.equal(participantEvent?.targetType, "participant");
  assert.equal(participantEvent?.metadata.role, "viewer");
  assert.equal(participantEvent?.metadata.sessionId, SESSION);

  // No event may carry the goal: it is a caller's sentence, not an identifier.
  for (const event of fixture.auditPort.events) {
    assert.equal(
      Object.values(event.metadata).includes("ship CP3"),
      false,
      "the session goal must not reach the audit trail",
    );
  }
});

test("a session created by one workspace is invisible to another workspace's member", async () => {
  const fixture = setup();
  fixture.join(OWNER, "owner");
  fixture.join(OWNER, "owner", { workspaceId: OTHER_WORKSPACE });
  await create(fixture, OWNER);

  const other = await fixture.service.listSessions(actor(OWNER, OTHER_WORKSPACE));
  assert.ok(other.ok);
  assert.deepEqual(other.value, [], "a second workspace must not see the first one's session");

  const read = await fixture.service.readSession({
    ...actor(OWNER, OTHER_WORKSPACE),
    sessionId: SESSION,
  });
  assert.equal(read.ok === false && read.reason, "not_found");
});
