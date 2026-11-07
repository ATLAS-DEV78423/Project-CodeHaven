import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentCapabilities,
  LaneEventRecord,
  LaneId,
  PlanStepId,
  SessionId,
  UserId,
} from "@codehaven/contracts";
import { laneEventRecordSchema } from "@codehaven/contracts";
import {
  deriveMissionControl,
  type MissionControlLane,
  type MissionControlPlanStep,
  type MissionControlPresentation,
  type MissionControlRow,
  type MissionControlSnapshot,
  signedOutSnapshot,
} from "../src/session/mission-control.ts";
import {
  applyLaneChange,
  missionControlFromWire,
  projectLaneEvent,
} from "../src/session/mission-control-wire.ts";

const SESSION_ID = "11111111-1111-4111-8111-111111111111" as SessionId;
const OTHER_SESSION = "22222222-2222-4222-8222-222222222222" as SessionId;
const OWNER = "33333333-3333-4333-8333-333333333333" as UserId;
const EDITOR = "44444444-4444-4444-8444-444444444444" as UserId;
const GONE = "55555555-5555-4555-8555-555555555555" as UserId;
const LANE = "66666666-6666-4666-8666-666666666666" as LaneId;
const OTHER_LANE = "99999999-9999-4999-8999-999999999999" as LaneId;
const STEP_ONE = "77777777-7777-4777-8777-777777777777" as PlanStepId;
const STEP_TWO = "88888888-8888-4888-8888-888888888888" as PlanStepId;

const AT = "2026-10-24T15:00:00.000Z";
const SOON = "2026-10-24T15:00:20.000Z";
const PAST = "2026-10-24T14:59:00.000Z";
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";

const CAPABILITIES: AgentCapabilities = {
  structuredEvents: true,
  approvals: false,
  cancellation: false,
  resume: true,
  hooks: false,
  modelSelection: true,
  transcriptExport: false,
  localOnly: true,
  memoryContext: true,
  structuredMemoryProposals: false,
};

/** A stored lane event as the events route serves it: the envelope plus the server's two facts. */
const storedEvent = (
  laneSequence: number,
  type: "session_started" | "session_finished",
  agentState: "running" | "completed",
) => ({
  eventId: `aaaaaaaa-aaaa-4aaa-8aaa-${String(laneSequence).padStart(12, "0")}`,
  runId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  runSequence: laneSequence,
  laneSequence,
  type,
  agentState,
  occurredAt: AT,
  recordedAt: AT,
});

/**
 * The same row, as a stream frame carries it.
 *
 * Parsed through the real contract schema rather than cast, so the fixture can
 * only be a record the server could actually have stored.
 */
const frameEvent = (
  laneSequence: number,
  type: "session_started" | "session_finished",
  agentState: "running" | "completed",
): LaneEventRecord => laneEventRecordSchema.parse(storedEvent(laneSequence, type, agentState));

const FIRST_EVENT = storedEvent(1, "session_started", "running");
const LAST_EVENT = storedEvent(2, "session_finished", "completed");

/** The lane row the lanes route serves, before a replay is attached. */
const WIRE_LANE = {
  laneId: LANE,
  sessionId: SESSION_ID,
  actorId: EDITOR,
  providerId: "claude-code",
  agentState: "running",
  agentStatus: "working",
  coordinationState: "active",
};

/** One lane as the wire adapter builds it from one lane's replay page. */
const laneFromReplay = (
  page: unknown,
  lane: Record<string, unknown> = WIRE_LANE,
): MissionControlLane => {
  const result = missionControlFromWire({
    access: "editor",
    connection: "live",
    at: AT,
    lanes: { lanes: [lane] },
    laneEvents: { [LANE]: page },
  });
  assert.equal(result.ok, true, "the replay page was refused");
  if (!result.ok) {
    return assert.fail("the replay page was refused");
  }
  const built = result.snapshot.lanes[0];
  assert.ok(built);
  return built;
};

/**
 * A live snapshot with one idle lane and no replay yet: the surface a person is
 * looking at just before the first frame arrives.
 */
const idleLaneSnapshot = (): MissionControlSnapshot => {
  const result = missionControlFromWire({
    access: "editor",
    connection: "live",
    at: AT,
    session: {
      session: {
        sessionId: SESSION_ID,
        goal: "Watch the lane",
        state: "open",
        baseCommit: BASE_COMMIT,
      },
    },
    lanes: {
      lanes: [
        {
          laneId: LANE,
          actorId: EDITOR,
          providerId: "claude-code",
          agentStatus: "idle",
          coordinationState: "active",
        },
      ],
    },
  });
  assert.equal(result.ok, true, "the idle lane snapshot was refused");
  if (!result.ok) {
    return assert.fail("the idle lane snapshot was refused");
  }
  return result.snapshot;
};

/** The one lane row a presentation paints. */
const laneRow = (presentation: MissionControlPresentation): MissionControlRow => {
  const row = presentation.sections.find((section) => section.id === "lanes")?.rows[0];
  assert.ok(row, "the lanes section painted no row");
  return row;
};

/** A snapshot with everything settled, so each test can change one thing. */
const baseSnapshot = (): MissionControlSnapshot => ({
  access: "editor",
  connection: "live",
  at: AT,
  session: {
    sessionId: SESSION_ID,
    goal: "Land the presence checkpoint",
    state: "open",
    baseCommit: BASE_COMMIT,
  },
  participants: [
    { userId: OWNER, role: "owner", joinedAt: AT },
    { userId: EDITOR, role: "editor", joinedAt: AT },
  ],
  lanes: [
    {
      laneId: LANE,
      actorId: EDITOR,
      providerId: "claude-code",
      agentStatus: "working",
      coordinationState: "active",
    },
  ],
  plan: [
    {
      stepId: STEP_ONE,
      ordinal: 1,
      title: "Write the lease",
      state: "done",
      version: 3,
      dependsOn: [],
    },
    {
      stepId: STEP_TWO,
      ordinal: 2,
      title: "Wire the routes",
      state: "pending",
      version: 1,
      dependsOn: [STEP_ONE],
    },
  ],
  activity: [{ sequence: 1, type: "session.created", actorId: OWNER, at: AT }],
  comments: [],
  presence: [],
});

/** Every string the surface would paint, flattened. */
const renderedText = (presentation: MissionControlPresentation): string[] => {
  const texts: string[] = [presentation.title, presentation.subtitle, presentation.nextAction.text];
  for (const section of presentation.sections) {
    texts.push(section.title);
    for (const row of section.rows) {
      texts.push(row.id, row.label, row.description, row.tooltip);
    }
  }
  return texts;
};

/** An object with fields the type does not have, which the model must not read. */
const withExtras = <T>(base: T, extras: Record<string, unknown>): T =>
  ({ ...base, ...extras }) as T;

test("a signed-out editor is told to sign in, and nothing else", () => {
  const presentation = deriveMissionControl(signedOutSnapshot(AT));
  assert.equal(presentation.empty, true);
  assert.equal(presentation.nextAction.id, "sign-in");
  assert.equal(presentation.nextAction.commandId, "codehaven.signIn");
  assert.deepEqual(presentation.sections, []);
});

test("a revoked member is told to ask a human, not to check a permission", () => {
  const presentation = deriveMissionControl({ ...baseSnapshot(), access: "revoked" });
  assert.equal(presentation.nextAction.id, "access-revoked");
  assert.equal(presentation.nextAction.commandId, undefined);
  const session = presentation.sections.find((section) => section.id === "session");
  const access = session?.rows.find((row) => row.id === "session:access");
  assert.equal(access?.severity, "warning");
});

test("an offline control plane names the connect command, and says what is stale", () => {
  const presentation = deriveMissionControl({ ...baseSnapshot(), connection: "offline" });
  assert.equal(presentation.nextAction.id, "connection-offline");
  assert.equal(presentation.nextAction.commandId, "codehaven.connectBridge");
  const connection = presentation.sections
    .find((section) => section.id === "session")
    ?.rows.find((row) => row.id === "session:connection");
  assert.match(connection?.description ?? "", /last state the server confirmed/);
});

test("reconnecting is not offline: it says the state is the last confirmed one", () => {
  const presentation = deriveMissionControl({ ...baseSnapshot(), connection: "reconnecting" });
  assert.equal(presentation.nextAction.id, "connection-pending");
  assert.match(presentation.nextAction.text, /Reconnecting/);
});

test("a blocked step outranks a stale comment", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    plan: [
      {
        stepId: STEP_ONE,
        ordinal: 1,
        title: "Write the lease",
        state: "done",
        version: 3,
        dependsOn: [],
      },
      {
        stepId: STEP_TWO,
        ordinal: 2,
        title: "Wire the routes",
        state: "blocked",
        version: 2,
        dependsOn: [STEP_ONE],
      },
    ],
    comments: [
      {
        commentId: "c1",
        anchorState: "outdated",
        authorId: OWNER,
        body: "this line moved",
        resolved: false,
      },
    ],
  };
  const presentation = deriveMissionControl(snapshot);
  assert.equal(presentation.nextAction.id, "unblock-step");
  assert.match(presentation.nextAction.text, /step 2/);
  assert.match(presentation.nextAction.text, /Wire the routes/);
});

test("a stale comment outranks pending work, and the count is exact", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    comments: [
      { commentId: "c1", anchorState: "outdated", authorId: OWNER, body: "moved", resolved: false },
      { commentId: "c2", anchorState: "orphaned", authorId: OWNER, body: "gone", resolved: false },
      { commentId: "c3", anchorState: "anchored", authorId: OWNER, body: "fine", resolved: false },
    ],
  };
  const presentation = deriveMissionControl(snapshot);
  assert.equal(presentation.nextAction.id, "reanchor-comments");
  assert.match(presentation.nextAction.text, /^2 comments' anchors have moved/);
});

test("a closed session says so instead of offering plan work it would refuse", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    session: { sessionId: SESSION_ID, goal: "Ship it", state: "closed", baseCommit: BASE_COMMIT },
    plan: [
      {
        stepId: STEP_ONE,
        ordinal: 1,
        title: "Write the lease",
        state: "pending",
        version: 1,
        dependsOn: [],
      },
    ],
  };
  const presentation = deriveMissionControl(snapshot);
  // The plan work is refused by the service once a session is closed, so advice
  // to start the next step would be advice the user cannot take.
  assert.equal(presentation.nextAction.id, "session-closed");
  assert.match(presentation.nextAction.text, /closed/);
});

test("work in progress is named by ordinal, and pending work is what follows it", () => {
  const running: MissionControlSnapshot = {
    ...baseSnapshot(),
    plan: [
      {
        stepId: STEP_ONE,
        ordinal: 1,
        title: "Write the lease",
        state: "done",
        version: 1,
        dependsOn: [],
      },
      {
        stepId: STEP_TWO,
        ordinal: 2,
        title: "Wire the routes",
        state: "in_progress",
        version: 1,
        dependsOn: [],
      },
    ],
  };
  assert.equal(deriveMissionControl(running).nextAction.id, "inspect-progress");
  assert.match(deriveMissionControl(running).nextAction.text, /step 2/);

  const pending = baseSnapshot();
  assert.equal(deriveMissionControl(pending).nextAction.id, "start-next-step");
  assert.match(deriveMissionControl(pending).nextAction.text, /step 2/);
});

test("a settled plan says so rather than inventing an action", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    plan: [
      {
        stepId: STEP_ONE,
        ordinal: 1,
        title: "Write the lease",
        state: "done",
        version: 1,
        dependsOn: [],
      },
    ],
  };
  const presentation = deriveMissionControl(snapshot);
  assert.equal(presentation.nextAction.id, "nothing-pending");
  assert.match(presentation.nextAction.text, /Nothing needs attention/);
});

test("lane presentation shows owner, task, states, worktree, snapshot, and every capability", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    plan: [
      {
        stepId: STEP_ONE,
        ordinal: 1,
        title: "Write the lease",
        state: "in_progress",
        version: 1,
        laneId: LANE,
        dependsOn: [],
      },
    ],
    lanes: [
      {
        laneId: LANE,
        actorId: EDITOR,
        providerId: "opencode",
        task: "Write the lease",
        agentState: "running",
        agentStatus: "working",
        coordinationState: "active",
        worktree: { path: "/workspace/.worktrees/lane-1", state: "managed" },
        snapshotStatus: "published",
        capabilities: CAPABILITIES,
      },
    ],
  };

  const presentation = deriveMissionControl(snapshot);
  const lanes = presentation.sections.find((section) => section.id === "lanes");
  const text = renderedText(presentation).join("\n");

  assert.equal(lanes?.rows[0]?.label, `Lane ${LANE.slice(0, 8)} · working · active`);
  assert.match(text, /Provider: opencode/);
  assert.match(text, new RegExp(`Owner: ${EDITOR.slice(0, 8)}`));
  assert.match(text, /Task: Write the lease/);
  assert.match(text, /Agent state: running/);
  assert.match(text, /Coordination state: active/);
  assert.match(text, /Worktree: managed · \/workspace\/\.worktrees\/lane-1/);
  assert.match(text, /Snapshot: published/);
  assert.match(text, /Approvals: unavailable/);
  assert.match(text, /Resume: available/);
  assert.match(text, /Memory context: available/);
  assert.match(text, /Structured memory proposals: unavailable/);
});

test("interrupted or paused lanes outrank ordinary pending work", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    lanes: [
      {
        laneId: LANE,
        actorId: EDITOR,
        providerId: "opencode",
        agentStatus: "interrupted",
        coordinationState: "paused",
      },
    ],
  };

  const presentation = deriveMissionControl(snapshot);
  assert.equal(presentation.nextAction.id, "recover-lane");
  assert.match(presentation.nextAction.text, /interrupted|paused/);
});

test("provider cancellation and bridge termination remain distinct", () => {
  const baseLane = baseSnapshot().lanes[0];
  assert.ok(baseLane);
  const provider = deriveMissionControl({
    ...baseSnapshot(),
    lanes: [
      {
        ...baseLane,
        agentState: "cancelled",
        termination: "provider-cancelled",
      },
    ],
  });
  const bridge = deriveMissionControl({
    ...baseSnapshot(),
    lanes: [
      {
        ...baseLane,
        agentState: "cancelled",
        termination: "bridge-terminated",
      },
    ],
  });

  const providerText = renderedText(provider).join("\n");
  const bridgeText = renderedText(bridge).join("\n");
  assert.match(providerText, /provider cancellation/);
  assert.doesNotMatch(providerText, /bridge termination/);
  assert.match(bridgeText, /bridge termination/);
  assert.doesNotMatch(bridgeText, /provider cancellation/);
});

/** The lane row and the next action the surface builds for one lane. */
const presentLane = (lane: MissionControlLane) => {
  const presentation = deriveMissionControl({ ...baseSnapshot(), lanes: [lane] });
  const row = presentation.sections
    .find((section) => section.id === "lanes")
    ?.rows.find((candidate) => candidate.id === `lane:${lane.laneId}`);
  assert.ok(row);
  return {
    ending: row.ending,
    lastEvent: row.lastEvent,
    nextAction: presentation.nextAction.text,
    actionId: presentation.nextAction.id,
  };
};

test("the four endings are four different rows", () => {
  const lane = baseSnapshot().lanes[0];
  assert.ok(lane);
  const lanes: MissionControlLane[] = [
    { ...lane, agentState: "completed" },
    { ...lane, agentState: "failed" },
    { ...lane, agentState: "cancelled", termination: "provider-cancelled" },
    { ...lane, agentState: "cancelled", termination: "bridge-terminated" },
  ];

  const rows = lanes.map(presentLane);
  assert.deepEqual(
    rows.map((row) => row.ending),
    ["completed", "failed", "cancelled", "terminated"],
  );
  // The point of the distinction: each ending leads somewhere different.
  assert.equal(new Set(rows.map((row) => row.nextAction)).size, 4);
  assert.equal(new Set(rows.map((row) => row.actionId)).size, 4);
});

test("a cancellation with no termination is the provider's own ending", () => {
  const lane = baseSnapshot().lanes[0];
  assert.ok(lane);
  const row = presentLane({ ...lane, agentState: "cancelled" });
  assert.equal(row.ending, "cancelled");
});

test("a lane that has not stopped has no ending and no ending action", () => {
  const lane = baseSnapshot().lanes[0];
  assert.ok(lane);
  for (const agentState of ["queued", "running", "waiting-approval"] as const) {
    const row = presentLane({ ...lane, agentState });
    assert.equal(row.ending, undefined);
    assert.equal(row.actionId, "start-next-step");
  }
});

test("a lane's row shows the last durable event, and a replay after reconnect agrees", () => {
  const page = { events: [FIRST_EVENT, LAST_EVENT], nextCursor: 2, latest: 2, caughtUp: true };
  const row = laneFromReplay(page);

  // The row says what last happened, not what the registry last thought: the
  // lane's own `agentState` on the wire is stale ("running").
  assert.equal(row.lastEvent?.laneSequence, 2);
  assert.equal(row.lastEvent?.type, "session_finished");
  assert.equal(row.agentState, "completed");

  // The presented row carries the same fact, and E.1's ending follows it.
  const presented = presentLane(row);
  assert.deepEqual(presented.lastEvent, {
    type: "session_finished",
    agentState: "completed",
    occurredAt: AT,
    laneSequence: 2,
  });
  assert.equal(presented.ending, "completed");

  // A reconnect replays the page: one fact read twice, not two sources.
  const replay = laneFromReplay({
    events: [FIRST_EVENT, LAST_EVENT],
    nextCursor: 2,
    latest: 2,
    caughtUp: true,
  });
  assert.deepEqual(replay.lastEvent, row.lastEvent);

  // A page that arrives newest-first still reports the highest cursor.
  const unordered = laneFromReplay({
    events: [LAST_EVENT, FIRST_EVENT],
    nextCursor: 2,
    latest: 2,
    caughtUp: true,
  });
  assert.deepEqual(unordered.lastEvent, row.lastEvent);
});

test("a lane's last event is four facts, and no provider text rides along", () => {
  const SECRET = "PRIVATE_TOOL_OUTPUT_SENTINEL";
  const row = laneFromReplay({
    events: [{ ...LAST_EVENT, detail: SECRET, changedPaths: [`${SECRET}.log`] }],
    nextCursor: 2,
    latest: 2,
    caughtUp: true,
  });

  assert.deepEqual(Object.keys(row.lastEvent ?? {}).sort(), [
    "agentState",
    "laneSequence",
    "occurredAt",
    "type",
  ]);
  const texts = renderedText(deriveMissionControl({ ...baseSnapshot(), lanes: [row] }));
  assert.equal(
    texts.some((text) => text.includes(SECRET)),
    false,
  );
});

test("an empty replay adds no event and does not overwrite the lane's own state", () => {
  const row = laneFromReplay({ events: [], nextCursor: 0, latest: 0, caughtUp: true });
  // An empty page says "nothing durable at this cursor", not "the last event was
  // cleared": this adapter holds no previous answer to clear.
  assert.equal(row.lastEvent, undefined);
  assert.equal(row.agentState, "running");
});

test("a replay that is not caught up does not paint its last row as the last event", () => {
  const row = laneFromReplay({
    events: [LAST_EVENT],
    nextCursor: 2,
    latest: 7,
    caughtUp: false,
  });
  // Two events differ only by cursor. Painting #2 as "the last event" when the
  // lane's highest is #7 would be a wrong fact, not a partial one.
  assert.equal(row.lastEvent, undefined);
  assert.equal(row.browserActivity, undefined);
  assert.equal(row.agentState, "running");
});

test("a replay page this build cannot read refuses the surface rather than half-reading it", () => {
  const cases: readonly unknown[] = [
    // No `caughtUp`: the route always answers it.
    { events: [], nextCursor: 0, latest: 0 },
    // A cursor is a positive integer.
    { events: [{ ...LAST_EVENT, laneSequence: 0 }], nextCursor: 0, latest: 0, caughtUp: true },
    // A raw frame has no field in the record, so it cannot ride in.
    {
      events: [{ ...LAST_EVENT, payload: { frame: "raw" } }],
      nextCursor: 0,
      latest: 0,
      caughtUp: true,
    },
    // `events` is a list, not a string.
    { events: "none", nextCursor: 0, latest: 0, caughtUp: true },
  ];
  for (const page of cases) {
    const result = missionControlFromWire({
      access: "editor",
      connection: "live",
      at: AT,
      lanes: { lanes: [WIRE_LANE] },
      laneEvents: { [LANE]: page },
    });
    assert.equal(result.ok, false, `accepted ${JSON.stringify(page)}`);
  }
});

test("presence is a predicate: a lease stops counting when the clock passes it", () => {
  const live: MissionControlSnapshot = {
    ...baseSnapshot(),
    presence: [{ userId: EDITOR, path: "src/session/mission-control.ts", expiresAt: SOON }],
  };
  const people = deriveMissionControl(live).sections.find((section) => section.id === "people");
  assert.equal(people?.title, "People (2, 1 here now)");
  const editor = people?.rows.find((row) => row.id === `participant:${EDITOR}`);
  assert.match(editor?.label ?? "", /here now/);
  assert.match(editor?.description ?? "", /src\/session\/mission-control\.ts/);

  // The same lease, read one second later, is not presence — and nothing in the
  // snapshot changed except the clock.
  const expired = deriveMissionControl({ ...live, at: "2026-10-24T15:00:30.000Z" });
  const after = expired.sections.find((section) => section.id === "people");
  assert.equal(after?.title, "People (2, 0 here now)");
  assert.match(
    after?.rows.find((row) => row.id === `participant:${EDITOR}`)?.label ?? "",
    /^[0-9a-f]{8} · editor$/,
  );
});

test("presence alone does not invent a participant", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    presence: [{ userId: GONE, expiresAt: SOON }],
  };
  const people = deriveMissionControl(snapshot).sections.find((section) => section.id === "people");
  assert.equal(people?.rows.length, 2);
});

test("a removed participant is not shown, and a live lease does not bring them back", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    participants: [
      { userId: OWNER, role: "owner", joinedAt: AT },
      { userId: GONE, role: "editor", joinedAt: PAST, removedAt: PAST },
    ],
    presence: [{ userId: GONE, expiresAt: SOON }],
  };
  const people = deriveMissionControl(snapshot).sections.find((section) => section.id === "people");
  assert.deepEqual(
    people?.rows.map((row) => row.id),
    [`participant:${OWNER}`],
  );
});

test("the plan is read in ordinal order whatever order it arrives in", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    plan: [
      {
        stepId: STEP_TWO,
        ordinal: 2,
        title: "Second",
        state: "pending",
        version: 1,
        dependsOn: [STEP_ONE],
      },
      { stepId: STEP_ONE, ordinal: 1, title: "First", state: "done", version: 1, dependsOn: [] },
    ],
  };
  const plan = deriveMissionControl(snapshot).sections.find((section) => section.id === "plan");
  assert.deepEqual(
    plan?.rows.map((row) => row.id),
    [`plan:${STEP_ONE}`, `plan:${STEP_TWO}`],
  );
  assert.match(plan?.rows[0]?.description ?? "", /no dependencies/);
  assert.match(plan?.rows[1]?.description ?? "", /1 dependency · version 1/);
});

test("activity is newest first and bounded, and comments are bounded too", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    activity: Array.from({ length: 20 }, (_unused, index) => ({
      sequence: index + 1,
      type: "plan.step.updated",
      actorId: OWNER,
      at: AT,
    })),
    comments: Array.from({ length: 12 }, (_unused, index) => ({
      commentId: `c${String(index).padStart(2, "0")}`,
      anchorState: "anchored" as const,
      authorId: OWNER,
      body: "looks right",
      resolved: false,
    })),
  };
  const presentation = deriveMissionControl(snapshot);
  const activity = presentation.sections.find((section) => section.id === "activity");
  assert.equal(activity?.rows.length, 8);
  assert.equal(activity?.rows[0]?.label, "#20 plan.step.updated");
  const comments = presentation.sections.find((section) => section.id === "comments");
  assert.equal(comments?.rows.length, 5);
});

test("a long comment body is bounded and stays one line", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    comments: [
      {
        commentId: "c1",
        anchorState: "anchored",
        authorId: OWNER,
        body: "x".repeat(500),
        resolved: false,
      },
    ],
  };
  const description =
    deriveMissionControl(snapshot).sections.find((section) => section.id === "comments")?.rows[0]
      ?.description ?? "";
  assert.equal(description.length, 121);
  assert.match(description, /…$/);
});

test("private agent content cannot reach the surface, because no field carries it", () => {
  const SECRET = "PRIVATE_TRANSCRIPT_SENTINEL";
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    session: withExtras(
      { sessionId: SESSION_ID, goal: "Land it", state: "open", baseCommit: BASE_COMMIT },
      { transcript: SECRET, source: SECRET },
    ),
    lanes: [
      withExtras(
        {
          laneId: LANE,
          actorId: EDITOR,
          providerId: "claude-code",
          agentStatus: "working",
          coordinationState: "active",
        } satisfies MissionControlLane,
        { transcript: SECRET, lastOutput: SECRET, diff: SECRET, prompt: SECRET },
      ),
    ],
    activity: [
      withExtras(
        { sequence: 1, type: "lane.output", actorId: EDITOR, at: AT },
        { payload: SECRET, output: SECRET },
      ),
    ],
    plan: [
      withExtras(
        {
          stepId: STEP_ONE,
          ordinal: 1,
          title: "Write the lease",
          state: "pending",
          version: 1,
          dependsOn: [],
        } satisfies MissionControlPlanStep,
        { transcript: SECRET },
      ),
    ],
  };
  const texts = renderedText(deriveMissionControl(snapshot));
  assert.equal(
    texts.some((text) => text.includes(SECRET)),
    false,
    "a private field was rendered",
  );
});

test("the same snapshot and the same clock produce the same surface", () => {
  const snapshot: MissionControlSnapshot = {
    ...baseSnapshot(),
    presence: [{ userId: OWNER, expiresAt: SOON }],
  };
  assert.deepEqual(deriveMissionControl(snapshot), deriveMissionControl(snapshot));
});

test("a session with nothing in it still explains itself", () => {
  const snapshot: MissionControlSnapshot = {
    access: "viewer",
    connection: "live",
    at: AT,
    session: {
      sessionId: OTHER_SESSION,
      goal: "Read only",
      state: "open",
      baseCommit: BASE_COMMIT,
    },
    participants: [],
    lanes: [],
    plan: [],
    activity: [],
    comments: [],
    presence: [],
  };
  const presentation = deriveMissionControl(snapshot);
  assert.equal(presentation.empty, false);
  assert.deepEqual(
    presentation.sections.map((section) => section.id),
    ["session"],
  );
  assert.equal(presentation.nextAction.id, "nothing-pending");
});

test("the wire adapter reads the shapes the routes actually serve", () => {
  const result = missionControlFromWire({
    access: "editor",
    connection: "live",
    at: AT,
    session: {
      session: {
        sessionId: SESSION_ID,
        workspaceId: "99999999-9999-4999-8999-999999999999",
        goal: "Land the presence checkpoint",
        baseCommit: BASE_COMMIT,
        state: "open",
        createdBy: OWNER,
        createdAt: AT,
      },
      participants: [
        { userId: OWNER, role: "owner", joinedAt: AT },
        { userId: GONE, role: "editor", joinedAt: PAST, removedAt: PAST },
      ],
    },
    lanes: {
      lanes: [
        {
          laneId: LANE,
          sessionId: SESSION_ID,
          actorId: EDITOR,
          providerId: "claude-code",
          capabilities: ["structured-updates"],
          agentStatus: "working",
          coordinationState: "active",
          joinedAt: AT,
        },
      ],
    },
    plan: {
      steps: [
        {
          stepId: STEP_ONE,
          sessionId: SESSION_ID,
          ordinal: 1,
          title: "Write the lease",
          state: "done",
          version: 3,
          createdBy: OWNER,
          createdAt: AT,
          updatedAt: AT,
        },
        {
          stepId: STEP_TWO,
          sessionId: SESSION_ID,
          ordinal: 2,
          title: "Wire the routes",
          state: "pending",
          version: 1,
          createdBy: OWNER,
          createdAt: AT,
          updatedAt: AT,
        },
      ],
      dependencies: [{ stepId: STEP_TWO, dependsOnStepId: STEP_ONE, createdAt: AT }],
    },
    activity: {
      events: [
        {
          eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          actorId: OWNER,
          type: "session.created",
          schemaVersion: 1,
          workspaceSequence: 1,
          payload: { anything: true },
          occurredAt: AT,
          recordedAt: AT,
        },
      ],
      nextCursor: 1,
      latest: 1,
      caughtUp: true,
    },
    comments: {
      comments: [
        {
          commentId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          sessionId: SESSION_ID,
          anchor: { kind: "path", path: "src/session/mission-control.ts" },
          anchorState: "anchored",
          body: "this reads well",
          createdBy: OWNER,
          createdAt: AT,
        },
      ],
    },
    presence: {
      presence: [
        { userId: EDITOR, path: "src/session/mission-control.ts", seenAt: AT, expiresAt: SOON },
      ],
    },
  });

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }
  const snapshot = result.snapshot;
  assert.equal(snapshot.session?.goal, "Land the presence checkpoint");
  assert.equal(snapshot.participants.length, 2);
  assert.equal(snapshot.participants[1]?.removedAt, PAST);
  assert.deepEqual(snapshot.plan[1]?.dependsOn, [STEP_ONE]);
  assert.equal(snapshot.activity[0]?.sequence, 1);
  assert.equal(snapshot.comments[0]?.resolved, false);
  assert.equal(snapshot.presence[0]?.path, "src/session/mission-control.ts");

  const presentation = deriveMissionControl(snapshot);
  assert.equal(presentation.nextAction.id, "start-next-step");
  assert.equal(
    presentation.sections.find((section) => section.id === "people")?.title,
    "People (1, 1 here now)",
  );
});

test("the wire adapter preserves and validates the complete capability object", () => {
  const result = missionControlFromWire({
    access: "editor",
    connection: "live",
    at: AT,
    lanes: {
      lanes: [
        {
          laneId: LANE,
          actorId: EDITOR,
          providerId: "opencode",
          capabilities: CAPABILITIES,
          agentStatus: "idle",
          coordinationState: "active",
        },
      ],
    },
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.snapshot.lanes[0]?.capabilities, CAPABILITIES);

  const malformed = missionControlFromWire({
    access: "editor",
    connection: "live",
    at: AT,
    lanes: {
      lanes: [
        {
          laneId: LANE,
          actorId: EDITOR,
          providerId: "opencode",
          capabilities: { ...CAPABILITIES, approvals: "yes" },
          agentStatus: "idle",
          coordinationState: "active",
        },
      ],
    },
  });
  assert.equal(malformed.ok, false);
});

test("the wire adapter drops the activity payload, which is where content would be", () => {
  const SECRET = "PRIVATE_TRANSCRIPT_SENTINEL";
  const result = missionControlFromWire({
    access: "editor",
    connection: "live",
    at: AT,
    activity: {
      events: [
        {
          eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          actorId: OWNER,
          type: "lane.output",
          schemaVersion: 1,
          workspaceSequence: 4,
          payload: { transcript: SECRET, source: SECRET },
          occurredAt: AT,
          recordedAt: AT,
        },
      ],
    },
  });
  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }
  assert.deepEqual(Object.keys(result.snapshot.activity[0] ?? {}).sort(), [
    "actorId",
    "at",
    "sequence",
    "type",
  ]);
  const texts = renderedText(deriveMissionControl(result.snapshot));
  assert.equal(
    texts.some((text) => text.includes(SECRET)),
    false,
  );
});

test("an unreadable body is refused rather than half-read", () => {
  const cases: readonly unknown[] = [
    // A session with no goal.
    { session: { sessionId: SESSION_ID, state: "open", baseCommit: BASE_COMMIT } },
    // A role this build has no words for.
    {
      session: {
        session: { sessionId: SESSION_ID, goal: "x", state: "open", baseCommit: BASE_COMMIT },
        participants: [{ userId: OWNER, role: "admin", joinedAt: AT }],
      },
    },
    // A lane state this build cannot render.
    {
      lanes: {
        lanes: [
          {
            laneId: LANE,
            actorId: EDITOR,
            providerId: "p",
            agentStatus: "thinking",
            coordinationState: "active",
          },
        ],
      },
    },
    // Dependencies that are not a list.
    { plan: { steps: [], dependencies: "none" } },
    // A presence lease with no expiry.
    { presence: { presence: [{ userId: OWNER }] } },
    // An absolute local path must not cross the control-plane wire.
    {
      presence: {
        presence: [
          { userId: OWNER, path: "/home/user/.git/codehaven/worktrees/lane", expiresAt: SOON },
        ],
      },
    },
  ];
  for (const body of cases) {
    const result = missionControlFromWire({
      access: "editor",
      connection: "live",
      at: AT,
      ...(body as Record<string, unknown>),
    });
    assert.equal(result.ok, false, `accepted ${JSON.stringify(body)}`);
  }
});

test("a route that has not answered yet is an empty section, not a refusal", () => {
  const result = missionControlFromWire({
    access: "viewer",
    connection: "live",
    at: AT,
    session: {
      session: {
        sessionId: SESSION_ID,
        goal: "Only the session",
        state: "open",
        baseCommit: BASE_COMMIT,
      },
    },
  });
  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }
  assert.deepEqual(result.snapshot.lanes, []);
  assert.deepEqual(result.snapshot.plan, []);
  assert.deepEqual(result.snapshot.participants, []);
});

test("a lane frame moves the row, and a repeated sequence does not", () => {
  const snapshot = idleLaneSnapshot();
  assert.equal(deriveMissionControl(snapshot).nextAction.id, "nothing-pending");

  const running = applyLaneChange(snapshot, {
    laneId: LANE,
    agentStatus: "working",
    event: frameEvent(1, "session_started", "running"),
  });

  // The same frame twice is one fact. Returning the same object is what makes a
  // duplicate free to detect and impossible to paint as a second change.
  const repeated = applyLaneChange(running, {
    laneId: LANE,
    agentStatus: "working",
    event: frameEvent(1, "session_started", "running"),
  });
  assert.equal(repeated, running);

  const settled = applyLaneChange(running, {
    laneId: LANE,
    agentStatus: "idle",
    event: frameEvent(2, "session_finished", "completed"),
  });

  const before = laneRow(deriveMissionControl(running));
  const after = laneRow(deriveMissionControl(settled));

  // All four facts the plan names move, and none of them from a read.
  assert.match(after.description, /Last event: #2 session_finished · completed/);
  assert.match(after.tooltip, /Last durable event #2 session_finished at/);
  assert.equal(after.ending, "completed");
  assert.equal(deriveMissionControl(settled).nextAction.id, "lane-completed");

  assert.equal(before.ending, undefined);
  assert.equal(deriveMissionControl(running).nextAction.id, "nothing-pending");
  assert.notEqual(after.description, before.description);
  assert.notEqual(after.tooltip, before.tooltip);

  // The stream carries no coordination decision, so the record's is untouched.
  assert.equal(settled.lanes[0]?.coordinationState, "active");
  assert.equal(settled.at, snapshot.at);
});

test("browser activity from replay lights the lane detail and projects safely", () => {
  const browser = laneEventRecordSchema.parse({
    ...storedEvent(1, "session_started", "running"),
    type: "browser_activity",
    browserActivity: "started",
  });
  const lane = laneFromReplay({ events: [browser], nextCursor: 1, latest: 1, caughtUp: true });
  assert.equal(lane.lastEvent?.browserActivity, "started");
  assert.equal(lane.browserActivity, "started");
  const row = laneRow(deriveMissionControl({ ...idleLaneSnapshot(), lanes: [lane] }));
  assert.match(row.description, /Browser: browsing/);
  assert.match(row.tooltip, /Browser: browsing/);
  const progress = laneEventRecordSchema.parse({ ...storedEvent(2, "session_started", "running"), type: "progress_summary" });
  const replayedWithProgress = laneFromReplay({ events: [browser, progress], nextCursor: 2, latest: 2, caughtUp: true });
  assert.equal(replayedWithProgress.browserActivity, "started");
  assert.match(laneRow(deriveMissionControl({ ...idleLaneSnapshot(), lanes: [replayedWithProgress] })).description, /Browser: browsing/);
  const continued = applyLaneChange({ ...idleLaneSnapshot(), lanes: [lane] }, { laneId: LANE, agentStatus: "working", event: progress });
  assert.equal(continued.lanes[0]?.browserActivity, "started");
  assert.match(laneRow(deriveMissionControl(continued)).description, /Browser: browsing/);
  const finished = laneEventRecordSchema.parse({ ...browser, laneSequence: 2, runSequence: 2, browserActivity: "finished" });
  const idle = laneFromReplay({ events: [browser, finished], nextCursor: 2, latest: 2, caughtUp: true });
  assert.match(laneRow(deriveMissionControl({ ...idleLaneSnapshot(), lanes: [idle] })).description, /Browser: idle/);
  assert.equal(idle.browserActivity, "finished");
});

test("browser activity frames start and finish without duplicate or out-of-order regression", () => {
  const snapshot = idleLaneSnapshot();
  const started = laneEventRecordSchema.parse({ ...storedEvent(1, "session_started", "running"), type: "browser_activity", browserActivity: "started" });
  const finished = laneEventRecordSchema.parse({ ...storedEvent(2, "session_finished", "completed"), type: "browser_activity", browserActivity: "finished" });
  const browsing = applyLaneChange(snapshot, { laneId: LANE, agentStatus: "working", event: started });
  assert.equal(browsing.lanes[0]?.browserActivity, "started");
  const idle = applyLaneChange(browsing, { laneId: LANE, agentStatus: "idle", event: finished });
  assert.equal(idle.lanes[0]?.browserActivity, "finished");
  assert.equal(applyLaneChange(idle, { laneId: LANE, agentStatus: "working", event: started }), idle);
  assert.equal(applyLaneChange(idle, { laneId: LANE, agentStatus: "working", event: finished }), idle);
});

test("a frame paints the same last event a replay read would, because one projection serves both", () => {
  const page = { events: [FIRST_EVENT], nextCursor: 1, latest: 1, caughtUp: true };
  const result = missionControlFromWire({
    access: "editor",
    connection: "live",
    at: AT,
    lanes: { lanes: [WIRE_LANE] },
    laneEvents: { [LANE]: page },
  });
  assert.equal(result.ok, true);
  if (!result.ok) {
    return assert.fail("the snapshot was refused");
  }

  const framed = applyLaneChange(result.snapshot, {
    laneId: LANE,
    agentStatus: "idle",
    event: frameEvent(2, "session_finished", "completed"),
  }).lanes[0];

  // The read path over the same two events. If a second projection existed, this
  // deep-equal is where the two derivations would part company.
  const replayed = laneFromReplay({
    events: [FIRST_EVENT, LAST_EVENT],
    nextCursor: 2,
    latest: 2,
    caughtUp: true,
  });

  assert.deepEqual(framed?.lastEvent, replayed.lastEvent);
  assert.deepEqual(
    framed?.lastEvent,
    projectLaneEvent(frameEvent(2, "session_finished", "completed")),
  );
  assert.equal(framed?.agentState, replayed.agentState);
});

test("a frame about a lane this surface does not show cannot move a row", () => {
  const snapshot = idleLaneSnapshot();
  const ignored = applyLaneChange(snapshot, {
    laneId: OTHER_LANE,
    agentStatus: "working",
    event: frameEvent(1, "session_started", "running"),
  });
  assert.equal(ignored, snapshot);
});
