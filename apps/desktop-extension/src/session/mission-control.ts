import type {
  AgentCapabilities,
  AgentEvent,
  AgentState,
  LaneId,
  PlanStepId,
  SessionId,
  SnapshotMetadata,
  UserId,
  WorkspaceRole,
} from "@codehaven/contracts";

/**
 * Mission Control: the session overview, as data.
 *
 * WHY THIS IS A PURE MODEL AND NOT A WEBVIEW
 *
 * The surface is derived here and painted by a host adapter, the same division
 * `shell/model.ts` uses for the status bar. That is what makes "Mission Control
 * explains the next action" a testable claim instead of a screenshot: the next
 * action is one string this file computes from server-confirmed state, and a
 * test can assert it for every state the session can be in.
 *
 * WHAT THIS MODEL MAY KNOW, AND WHAT IT MAY NOT
 *
 * `MissionControlSnapshot` has a field for a user id, a session id, a lane id, a
 * plan step id, a provider id, a repository-relative path, a state, a version, a
 * sequence number and a timestamp. It has **no field for a prompt, a transcript,
 * a diff, a shell output, a completion, a source excerpt, or an environment
 * value**, and the derivations below read named fields only — they never spread
 * an input object into a string. So private agent content cannot reach the
 * surface by being passed in, and it cannot reach it by being ignored-but-
 * stringified either.
 *
 * The three pieces of free text the surface does carry are all shared by
 * design: the session goal, a plan step's title, and a bounded excerpt of a
 * comment body. Everything else is an identifier or a state.
 *
 * WHAT IT NEVER DOES
 *
 * It never mutates the snapshot, never consults a clock of its own (the caller
 * passes `at`, exactly as presence does), and never decides anything about
 * permission: `access` arrives already resolved by the server, and the model
 * only chooses which sentence to show.
 */

/** How the editor is reaching the control plane. */
export type MissionControlConnection =
  | "offline"
  | "connecting"
  | "live"
  | "reconnecting"
  | "unavailable";

/**
 * What the server says the caller may do here.
 *
 * `revoked` is its own state rather than a flavour of `forbidden`: a member
 * removed mid-session must be told to ask for access, not to check a permission
 * they never lost.
 */
export type MissionControlAccess = WorkspaceRole | "revoked" | "unknown";

/** The plan step states the control plane stores. */
export type MissionControlPlanState = "pending" | "in_progress" | "done" | "blocked" | "abandoned";

/** What the agent process is doing, from the lane registry. */
export type MissionControlAgentStatus = "idle" | "working" | "waiting" | "interrupted";

/** The normalized provider state, kept separate from the lane registry status. */
export type MissionControlAgentState = AgentState;

/** Why a cancelled-looking run stopped. These are different user-visible facts. */
export type MissionControlTermination = "provider-cancelled" | "bridge-terminated";

/**
 * Which of four things ended a run.
 *
 * A run that stopped is not one fact. It completed, it failed, a provider
 * cancelled it, or the bridge terminated it — and each answer implies a
 * different next action, so the surface may not collapse them. In particular
 * `cancelled` plus `termination: "bridge-terminated"` is a bridge termination,
 * not a provider cancellation: the adapter already draws that line (decision
 * 38), and redrawing it differently here would tell a person to restart work
 * the provider had not stopped.
 */
export type MissionControlEnding = "completed" | "failed" | "cancelled" | "terminated";

/** The local worktree facts the lane can present without sending source. */
export interface MissionControlWorktree {
  readonly path?: string;
  readonly label?: string;
  readonly branch?: string;
  readonly baseCommit?: string;
  readonly state:
    | "ready"
    | "managed"
    | "shared-checkout"
    | "missing"
    | "cleanup_pending"
    | "unknown";
}

/** Snapshot lifecycle copied from the contracts metadata vocabulary. */
export type MissionControlSnapshotStatus = "none" | SnapshotMetadata["state"];

/** What the coordination record permits, from the engine. */
export type MissionControlCoordinationState =
  | "active"
  | "waiting"
  | "paused"
  | "released"
  | "completed";

/** Where a comment's anchor stands against the thing it was written on. */
export type MissionControlAnchorState = "anchored" | "outdated" | "orphaned";

/**
 * The session state the control plane stores.
 *
 * `open` and `closed` — not the `sessionLifecycleSchema` vocabulary
 * (`draft`/`active`/`review`/…), which is the contract's aspirational lifecycle
 * and not what `sessions.state` holds. The column's own check constraint is
 * `state in ('open','closed')` and the DTO passes it through unchanged, so a
 * client that validated against the lifecycle schema would refuse every real
 * session. The live test found exactly that; this type is the fix.
 */
export type MissionControlSessionState = "open" | "closed";

/** The session this surface is about. */
export interface MissionControlSession {
  readonly sessionId: SessionId;
  readonly goal: string;
  readonly state: MissionControlSessionState;
  readonly baseCommit: string;
}

/** One person who is in the session. */
export interface MissionControlParticipant {
  readonly userId: UserId;
  /** The role they joined as. A snapshot, never live authority. */
  readonly role: WorkspaceRole;
  readonly joinedAt: string;
  /** Set when the person was removed; a removed participant is not shown. */
  readonly removedAt?: string;
}

/**
 * The last durable event a lane reported, as the surface may show it.
 *
 * Four fields and no fifth. The contract's record also carries `eventId`,
 * `runId`, `runSequence`, `recordedAt`, an optional status line (`detail`) and
 * optional repository-relative paths. None of those belong on a row: the row
 * answers "what last happened, and when", and the status line is the one field
 * that could carry provider text. Type and state are contract enums, so a
 * value this build cannot render never reaches here.
 */
export interface MissionControlLaneEvent {
  readonly type: AgentEvent["type"];
  readonly agentState: MissionControlAgentState;
  readonly occurredAt: string;
  readonly laneSequence: number;
  readonly browserActivity?: "started" | "finished";
}

/** One lane: a person's local agent, as the registry records it. */
export interface MissionControlLane {
  readonly laneId: LaneId;
  readonly actorId: string;
  readonly providerId: string;
  /** The lane owner; old responses use `actorId` for this same identity. */
  readonly ownerId?: string;
  /** A shared task title, never a prompt or provider transcript. */
  readonly task?: string;
  /** Normalized provider state, distinct from the registry's `agentStatus`. */
  readonly agentState?: MissionControlAgentState;
  readonly agentStatus: MissionControlAgentStatus;
  readonly coordinationState: MissionControlCoordinationState;
  readonly termination?: MissionControlTermination;
  /** What this lane last reported durably, when a replay has been read. */
  readonly lastEvent?: MissionControlLaneEvent;
  /** Last folded browser activity from a complete replay or newer stream frame. */
  readonly browserActivity?: "started" | "finished";
  readonly worktree?: MissionControlWorktree;
  readonly snapshotStatus?: MissionControlSnapshotStatus;
  readonly capabilities?: AgentCapabilities;
  readonly leftAt?: string;
}

/** One plan step. */
export interface MissionControlPlanStep {
  readonly stepId: PlanStepId;
  readonly ordinal: number;
  readonly title: string;
  readonly state: MissionControlPlanState;
  readonly version: number;
  readonly laneId?: LaneId;
  readonly dependsOn: readonly PlanStepId[];
}

/**
 * One durable activity event, as the surface sees it.
 *
 * The event's `payload` is deliberately absent. The durable log stores whatever
 * a producer decided to record, and the surface has no use for it: a sequence
 * number and a type answer "what happened and when" without carrying content.
 */
export interface MissionControlActivity {
  readonly sequence: number;
  readonly type: string;
  readonly actorId?: string;
  readonly at: string;
}

/** One comment, with its anchor's derived state. */
export interface MissionControlComment {
  readonly commentId: string;
  readonly anchorState: MissionControlAnchorState;
  readonly authorId: string;
  /** The shared body. The surface shows a bounded excerpt of it. */
  readonly body: string;
  readonly resolved: boolean;
}

/** One live presence lease. An expired lease is not in the list. */
export interface MissionControlPresence {
  readonly userId: UserId;
  /** The repository-relative file the person is looking at, when they say. */
  readonly path?: string;
  readonly expiresAt: string;
}

/**
 * Everything Mission Control is allowed to know.
 *
 * `at` is the reader's clock, passed in rather than read, so the same snapshot
 * and the same instant always produce the same surface.
 */
export interface MissionControlSnapshot {
  readonly access: MissionControlAccess;
  readonly connection: MissionControlConnection;
  /**
   * Whether this editor holds a credential.
   *
   * Separate from `access` because the two answer different questions. `access`
   * is what the control plane says the caller may do; this is whether there is a
   * caller at all. A signed-in user who has selected no workspace has
   * `access: "unknown"` and `signedIn: true` — a state the surface must not
   * collapse into "signed out", because it is what a person sees for the seconds
   * between signing in and loading a session, and showing them "Sign in" again is
   * how a working feature looks broken.
   *
   * Optional, and read as `access !== "unknown"` when absent, so a snapshot that
   * names a role is signed in by implication and every existing fixture keeps its
   * meaning.
   */
  readonly signedIn?: boolean;
  readonly at: string;
  readonly session?: MissionControlSession;
  readonly participants: readonly MissionControlParticipant[];
  readonly lanes: readonly MissionControlLane[];
  readonly plan: readonly MissionControlPlanStep[];
  readonly activity: readonly MissionControlActivity[];
  readonly comments: readonly MissionControlComment[];
  readonly presence: readonly MissionControlPresence[];
}

/** How loudly a row asks to be read. */
export type MissionControlSeverity = "info" | "attention" | "warning";

/** One row of one section. */
export interface MissionControlRow {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly tooltip: string;
  readonly severity: MissionControlSeverity;
  readonly iconId: string;
  readonly commandId?: string;
  /**
   * Set on a lane row whose run has stopped: which of the four endings it was.
   * Absent while the run is still in flight, so a caller can tell "not ended"
   * from any particular ending.
   */
  readonly ending?: MissionControlEnding;
  /**
   * Set on a lane row when a replay has been read: the last durable event.
   * Absent when no replay was read or the lane has no event, which is "nothing
   * durable to show", not "the last event was cleared".
   */
  readonly lastEvent?: MissionControlLaneEvent;
}

/** One section of the surface. */
export interface MissionControlSection {
  readonly id: string;
  readonly title: string;
  readonly rows: readonly MissionControlRow[];
}

/**
 * The one thing the user should do next.
 *
 * A single action rather than a list: a surface that says five things need
 * attention has not answered the question it exists to answer. `id` is stable so
 * a test — and later a telemetry counter — can name the answer without matching
 * the sentence.
 */
export interface MissionControlAction {
  readonly id: string;
  readonly text: string;
  readonly commandId?: string;
}

/** Everything the surface shows. */
export interface MissionControlPresentation {
  readonly title: string;
  readonly subtitle: string;
  readonly nextAction: MissionControlAction;
  readonly sections: readonly MissionControlSection[];
  /** True when no session is loaded, so the host can show its empty state. */
  readonly empty: boolean;
}

/** The commands the surface may point a row at. */
const COMMAND = {
  signIn: "codehaven.signIn",
  connectBridge: "codehaven.connectBridge",
} as const;

/** How many activity events and comments the surface carries. */
const ACTIVITY_LIMIT = 8;
const COMMENT_LIMIT = 5;

/** How much of a comment body is shown. */
const COMMENT_EXCERPT_LENGTH = 120;

const byText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** A bounded, code-point-safe excerpt. */
const excerpt = (body: string): string => {
  const points = Array.from(body.trim());
  return points.length <= COMMENT_EXCERPT_LENGTH
    ? points.join("")
    : `${points.slice(0, COMMENT_EXCERPT_LENGTH).join("")}…`;
};

/** A stable, short name for an identifier, so a row stays readable. */
const shortId = (id: string): string => id.slice(0, 8);

/**
 * A snapshot with nothing in it, and whatever the caller knows on top.
 *
 * One constructor for every "nothing is loaded" state, because they differ only in
 * what the caller has established: signed out (`signedIn: false`), signed in with
 * no workspace (`signedIn: true, access: "unknown"`), signed in with a role and no
 * session (`access: "editor"`). A painter that hand-rolled any of them would be a
 * second place to keep in step with the next-action rules.
 */
export const emptySnapshot = (
  at: string,
  overrides: Partial<Omit<MissionControlSnapshot, "at">> = {},
): MissionControlSnapshot => ({
  access: "unknown",
  connection: "offline",
  signedIn: false,
  at,
  participants: [],
  lanes: [],
  plan: [],
  activity: [],
  comments: [],
  presence: [],
  ...overrides,
});

/** The snapshot a signed-out editor has: nothing is known, and nothing can be. */
export const signedOutSnapshot = (at: string): MissionControlSnapshot => emptySnapshot(at);

/** The live leases, in user-id order. Expiry is a predicate, not a flag. */
const livePresence = (snapshot: MissionControlSnapshot): MissionControlPresence[] => {
  const now = Date.parse(snapshot.at);
  return snapshot.presence
    .filter((lease) => Date.parse(lease.expiresAt) > now)
    .sort((left, right) => byText(left.userId, right.userId));
};

/** The participants who are still in the session. */
const activeParticipants = (snapshot: MissionControlSnapshot): MissionControlParticipant[] =>
  snapshot.participants
    .filter((participant) => participant.removedAt === undefined)
    .sort((left, right) => byText(left.userId, right.userId));

/** The plan, in the order a person reads it. */
const orderedPlan = (snapshot: MissionControlSnapshot): MissionControlPlanStep[] =>
  [...snapshot.plan].sort(
    (left, right) => left.ordinal - right.ordinal || byText(left.stepId, right.stepId),
  );

/** The steps that need a decision, lowest ordinal first. */
const blockedSteps = (snapshot: MissionControlSnapshot): MissionControlPlanStep[] =>
  orderedPlan(snapshot).filter((step) => step.state === "blocked");

const firstInProgress = (snapshot: MissionControlSnapshot): MissionControlPlanStep | undefined =>
  orderedPlan(snapshot).find((step) => step.state === "in_progress");

const firstPending = (snapshot: MissionControlSnapshot): MissionControlPlanStep | undefined =>
  orderedPlan(snapshot).find((step) => step.state === "pending");

const interruptedLane = (snapshot: MissionControlSnapshot): MissionControlLane | undefined =>
  [...snapshot.lanes]
    .filter(
      (lane) =>
        lane.agentStatus === "interrupted" ||
        lane.coordinationState === "paused" ||
        lane.agentState === "blocked",
    )
    .sort((left, right) => byText(left.laneId, right.laneId))[0];

/**
 * Which ending a lane's own fields describe, or nothing while it is in flight.
 *
 * `termination` is the explicit reason and outranks the normalized state: a
 * provider cancellation and a bridge termination both arrive as notes on a
 * cancelled-looking run, and only the termination says which one happened. A
 * `cancelled` state with no termination is the provider's own ending.
 */
const laneEnding = (lane: MissionControlLane): MissionControlEnding | undefined => {
  if (lane.termination === "bridge-terminated") return "terminated";
  if (lane.termination === "provider-cancelled") return "cancelled";
  switch (lane.agentState) {
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    default:
      return undefined;
  }
};

/** The order in which a reader should meet two ended lanes. Failures first. */
const ENDING_ORDER: readonly MissionControlEnding[] = [
  "failed",
  "terminated",
  "cancelled",
  "completed",
];

/** The first lane that has stopped, most alarming ending first. */
const endedLane = (
  snapshot: MissionControlSnapshot,
): { readonly lane: MissionControlLane; readonly ending: MissionControlEnding } | undefined =>
  snapshot.lanes
    .flatMap((lane) => {
      const ending = laneEnding(lane);
      return ending === undefined ? [] : [{ lane, ending }];
    })
    .sort(
      (left, right) =>
        ENDING_ORDER.indexOf(left.ending) - ENDING_ORDER.indexOf(right.ending) ||
        byText(left.lane.laneId, right.lane.laneId),
    )[0];

/**
 * The next action a stopped run implies.
 *
 * Four endings, four destinations — never one sentence reused for another
 * ending. The bridge sentence names the provider only to deny it, because a
 * person whose bridge dropped must not look for a provider problem.
 */
const endingAction = (
  lane: MissionControlLane,
  ending: MissionControlEnding,
): MissionControlAction => {
  const id = shortId(lane.laneId);
  switch (ending) {
    case "completed":
      return {
        id: "lane-completed",
        text: `Lane ${id} completed. Review what it produced before the session starts the next plan step.`,
      };
    case "failed":
      return {
        id: "lane-failed",
        text: `Lane ${id} failed. Read the failure and decide whether to run it again before anything else starts.`,
      };
    case "cancelled":
      return {
        id: "lane-cancelled",
        text: `Lane ${id} was cancelled by its provider. Start it again only if that work is still needed.`,
      };
    case "terminated":
      return {
        id: "lane-terminated",
        text: `Lane ${id} was terminated by the bridge, not the provider. Reconnect the bridge before trusting what the run left behind.`,
      };
  }
};

/** The comments whose anchor no longer points at what it was written on. */
const staleComments = (snapshot: MissionControlSnapshot): MissionControlComment[] =>
  snapshot.comments
    .filter((comment) => comment.anchorState !== "anchored")
    .sort((left, right) => byText(left.commentId, right.commentId));

/**
 * The next action, in priority order.
 *
 * The order is the product decision, so it is stated once and tested:
 *
 * 1. access revoked — nothing else matters, and the user must ask a human;
 * 2. not signed in — the surface cannot know anything, so it says so;
 * 3. signed in with no workspace — a credential is not a membership, and the next
 *    thing to do is ask for one rather than to sign in again;
 * 4. the control plane is unreachable or coming back;
 * 4. no session at all;
 * 5. a closed session — nothing can be started in it, so no plan advice applies;
 * 6. a blocked plan step — the session is stopped until somebody unblocks it;
 * 7. a comment whose anchor moved — a review remark about the wrong lines is
 *    worse than no remark;
 * 8. a lane that is interrupted — it needs recovery before new work;
 * 9. a lane that has stopped — its ending, not the next plan step, is what the
 *    person must act on, and the four endings are four different actions;
 * 10. work in progress — the interesting thing is what the lane is doing;
 * 11. pending work — start the next step;
 * 12. nothing — say so plainly rather than inventing an action.
 *
 * Presence is deliberately not in this list. A session with nobody live is not
 * blocked: presence may be dropped and must not be required for correctness.
 */
const nextAction = (snapshot: MissionControlSnapshot): MissionControlAction => {
  const session = snapshot.session;

  if (snapshot.access === "revoked") {
    return {
      id: "access-revoked",
      text: "You no longer have access to this session. Ask a workspace owner to restore it.",
    };
  }
  if (snapshot.access === "unknown") {
    // `signedIn` decides which of the two "we know nothing" states this is. The
    // absent case reads as "not signed in", which is the safe default: a snapshot
    // that says nothing about a credential is not evidence of one.
    const signedIn = snapshot.signedIn ?? false;
    return signedIn
      ? {
          id: "no-workspace",
          text: "You are signed in, but this account is not in a workspace yet. Ask an owner for an invite.",
        }
      : {
          id: "sign-in",
          text: "Sign in to see your sessions. Mission Control reads them from the control plane.",
          commandId: COMMAND.signIn,
        };
  }
  if (snapshot.connection === "offline") {
    return {
      id: "connection-offline",
      text: "Connect to the control plane to load this session. Showing the last known state.",
      commandId: COMMAND.connectBridge,
    };
  }
  if (snapshot.connection === "reconnecting" || snapshot.connection === "connecting") {
    return {
      id: "connection-pending",
      text: "Reconnecting to the control plane. The session state on screen is the last confirmed one.",
    };
  }
  if (snapshot.connection === "unavailable") {
    return {
      id: "connection-unavailable",
      text: "The control plane is not reachable from this build. Nothing on screen is live.",
    };
  }
  if (session === undefined) {
    return { id: "no-session", text: "No session is open. Create one or join with an invite." };
  }
  if (session.state === "closed") {
    // A closed session accepts events (ending is itself an event) but refuses
    // plan work, so advice about the next step would be advice that cannot be
    // taken.
    return {
      id: "session-closed",
      text: "This session is closed. Its plan and activity stay readable; start a new session to keep working.",
    };
  }

  const blocked = blockedSteps(snapshot);
  if (blocked.length > 0) {
    const step = blocked[0];
    if (step !== undefined) {
      return {
        id: "unblock-step",
        text: `Unblock plan step ${step.ordinal} (“${step.title}”): ${blocked.length} ${blocked.length === 1 ? "step is" : "steps are"} blocked, so the session cannot advance.`,
      };
    }
  }

  const stale = staleComments(snapshot);
  if (stale.length > 0) {
    return {
      id: "reanchor-comments",
      text: `${stale.length} ${stale.length === 1 ? "comment's anchor has" : "comments' anchors have"} moved. Re-anchor or resolve them before the review reads the wrong lines.`,
    };
  }

  const interrupted = interruptedLane(snapshot);
  if (interrupted !== undefined) {
    return {
      id: "recover-lane",
      text: `Lane ${shortId(interrupted.laneId)} is ${interrupted.agentStatus === "interrupted" ? "interrupted" : "paused"}. Recover it before starting ordinary pending work.`,
    };
  }

  const ended = endedLane(snapshot);
  if (ended !== undefined) {
    return endingAction(ended.lane, ended.ending);
  }

  const running = firstInProgress(snapshot);
  if (running !== undefined) {
    return {
      id: "inspect-progress",
      text: `Plan step ${running.ordinal} (“${running.title}”) is in progress. Check the lane before starting anything else.`,
    };
  }

  const pending = firstPending(snapshot);
  if (pending !== undefined) {
    return {
      id: "start-next-step",
      text: `Nothing is blocked. Start plan step ${pending.ordinal} (“${pending.title}”).`,
    };
  }

  return {
    id: "nothing-pending",
    text: "Every plan step is settled. Nothing needs attention in this session.",
  };
};

/** The session and connection identity rows. */
const sessionRows = (snapshot: MissionControlSnapshot): MissionControlRow[] => {
  const session = snapshot.session;
  if (session === undefined) {
    return [];
  }
  return [
    {
      id: "session:goal",
      label: `Goal: ${session.goal}`,
      description: `Session ${shortId(session.sessionId)} · ${session.state} · base ${shortId(session.baseCommit)}`,
      tooltip: `Session ${session.sessionId} is ${session.state}, based on commit ${session.baseCommit}.`,
      severity: "info",
      iconId: "target",
    },
    {
      id: "session:access",
      label: `Access: ${snapshot.access}`,
      description:
        snapshot.access === "revoked"
          ? "A workspace owner has to restore access before you can act here."
          : `You may act as ${snapshot.access} in this session.`,
      tooltip: `The server resolved this request as ${snapshot.access}.`,
      severity: snapshot.access === "revoked" ? "warning" : "info",
      iconId: snapshot.access === "revoked" ? "lock" : "shield",
    },
    {
      id: "session:connection",
      label: `Connection: ${snapshot.connection}`,
      description:
        snapshot.connection === "live"
          ? "Server-confirmed state; the view refreshes from the control plane."
          : "Not live. What you see is the last state the server confirmed.",
      tooltip: `The control plane connection is ${snapshot.connection}.`,
      severity:
        snapshot.connection === "live"
          ? "info"
          : snapshot.connection === "unavailable"
            ? "warning"
            : "attention",
      iconId: snapshot.connection === "live" ? "radio-tower" : "debug-disconnect",
    },
  ];
};

/** The people section: who is in the session, and who is here right now. */
const peopleRows = (snapshot: MissionControlSnapshot): MissionControlRow[] => {
  const live = new Set(livePresence(snapshot).map((lease) => lease.userId));
  const paths = new Map(
    livePresence(snapshot).flatMap((lease) =>
      lease.path === undefined ? [] : [[lease.userId, lease.path] as const],
    ),
  );
  return activeParticipants(snapshot).map((participant) => {
    const here = live.has(participant.userId);
    const path = paths.get(participant.userId);
    const where = path === undefined ? "" : ` · ${path}`;
    return {
      id: `participant:${participant.userId}`,
      label: `${shortId(participant.userId)} · ${participant.role}${here ? " · here now" : ""}`,
      description: here
        ? `Present${where}. Lease renewed by the client; it expires on its own if they leave.`
        : `Not present. Joined ${participant.joinedAt}.`,
      tooltip: `Participant ${participant.userId} joined as ${participant.role} at ${participant.joinedAt}.${here ? ` Present${where}.` : " Not present."}`,
      severity: "info",
      iconId: here ? "person-filled" : "person",
    };
  });
};

const capabilityLabel = (name: string): string =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/^./, (character) => character.toUpperCase());

const capabilityRows = (lane: MissionControlLane): MissionControlRow[] => {
  if (lane.capabilities === undefined) {
    return [
      {
        id: `lane:${lane.laneId}:capabilities`,
        label: "Capabilities: unavailable",
        description: "No validated capability manifest is available for this lane.",
        tooltip: "Capability controls are unavailable until the provider manifest is validated.",
        severity: "warning",
        iconId: "circle-slash",
      },
    ];
  }

  return Object.keys(lane.capabilities)
    .sort(byText)
    .map((name) => {
      const enabled = lane.capabilities?.[name as keyof AgentCapabilities] === true;
      return {
        id: `lane:${lane.laneId}:capability:${name}`,
        label: `${capabilityLabel(name)}: ${enabled ? "available" : "unavailable"}`,
        description: enabled
          ? `${capabilityLabel(name)} is declared by ${lane.providerId}.`
          : `${capabilityLabel(name)} is not declared by ${lane.providerId}; this control is unavailable.`,
        tooltip: enabled
          ? `The provider declares ${name}.`
          : `The provider does not declare ${name}; it must not be simulated.`,
        severity: enabled ? "info" : "warning",
        iconId: enabled ? "pass" : "circle-slash",
      } satisfies MissionControlRow;
    });
};

const statusDescription = (lane: MissionControlLane): string => {
  if (lane.termination === "bridge-terminated") {
    return "bridge termination";
  }
  if (lane.termination === "provider-cancelled" || lane.agentState === "cancelled") {
    return "provider cancellation";
  }
  return lane.agentState ?? lane.agentStatus;
};

/** The lanes section: the person's local agent, and what it is allowed to do. */
const laneRows = (snapshot: MissionControlSnapshot): MissionControlRow[] => {
  const interrupted = new Set(
    snapshot.lanes
      .filter((lane) => lane.coordinationState === "paused" || lane.agentStatus === "interrupted")
      .map((lane) => lane.laneId),
  );
  const steps = new Map(
    snapshot.plan.flatMap((step) => (step.laneId ? [[step.laneId, step.title] as const] : [])),
  );
  return [...snapshot.lanes]
    .sort(
      (left, right) =>
        Number(!interrupted.has(left.laneId)) - Number(!interrupted.has(right.laneId)) ||
        byText(left.laneId, right.laneId),
    )
    .flatMap((lane) => {
      const owner = lane.ownerId ?? lane.actorId;
      const task = lane.task ?? steps.get(lane.laneId);
      const worktree = lane.worktree;
      const ending = laneEnding(lane);
      const lastEvent = lane.lastEvent;
      const worktreeText =
        worktree === undefined
          ? "unavailable"
          : [worktree.state, worktree.label ?? worktree.path ?? worktree.branch]
              .filter((value): value is string => value !== undefined)
              .join(" · ");
      const details = [
        `Provider: ${lane.providerId}`,
        `Owner: ${shortId(owner)}`,
        ...(task === undefined ? [] : [`Task: ${task}`]),
        `Agent state: ${statusDescription(lane)}`,
        ...(ending === undefined ? [] : [`Ending: ${ending}`]),
        ...(lastEvent === undefined
          ? []
          : [`Last event: #${lastEvent.laneSequence} ${lastEvent.type} · ${lastEvent.agentState}`]),
        ...(lane.browserActivity === undefined
          ? []
          : [`Browser: ${lane.browserActivity === "started" ? "browsing" : "idle"}`]),
        `Coordination state: ${lane.coordinationState}`,
        `Worktree: ${worktreeText}`,
        `Snapshot: ${lane.snapshotStatus ?? "none"}`,
      ];
      const row: MissionControlRow = {
        id: `lane:${lane.laneId}`,
        label: `Lane ${shortId(lane.laneId)} · ${lane.agentStatus} · ${lane.coordinationState}`,
        // Two states, reported separately: the agent's status is what the process
        // is doing, the coordination state is what the record permits.
        description: details.join("; "),
        tooltip: `Lane ${lane.laneId} runs ${lane.providerId} for actor ${lane.actorId}: agent ${statusDescription(lane)}${ending === undefined ? "" : `, ending ${ending}`}, coordination ${lane.coordinationState}.${lastEvent === undefined ? "" : ` Last durable event #${lastEvent.laneSequence} ${lastEvent.type} at ${lastEvent.occurredAt}.`}${lane.browserActivity === undefined ? "" : ` Browser: ${lane.browserActivity === "started" ? "browsing" : "idle"}.`}`,
        severity: interrupted.has(lane.laneId) ? "attention" : "info",
        iconId: lane.agentStatus === "working" ? "pulse" : "hubot",
        ...(ending === undefined ? {} : { ending }),
        ...(lastEvent === undefined ? {} : { lastEvent }),
      };
      return [row, ...capabilityRows(lane)];
    });
};

/** The plan section, in ordinal order, with the dependency count per step. */
const planRows = (snapshot: MissionControlSnapshot): MissionControlRow[] =>
  orderedPlan(snapshot).map((step) => {
    const dependencies =
      step.dependsOn.length === 0
        ? "no dependencies"
        : `${step.dependsOn.length} ${step.dependsOn.length === 1 ? "dependency" : "dependencies"}`;
    const owner = step.laneId === undefined ? "" : ` · lane ${shortId(step.laneId)}`;
    return {
      id: `plan:${step.stepId}`,
      label: `${step.ordinal}. ${step.title} — ${step.state}`,
      description: `${dependencies} · version ${step.version}${owner}`,
      tooltip: `Plan step ${step.stepId} is ${step.state} at version ${step.version} with ${dependencies}.`,
      severity:
        step.state === "blocked" ? "warning" : step.state === "in_progress" ? "attention" : "info",
      iconId:
        step.state === "done"
          ? "pass"
          : step.state === "blocked"
            ? "error"
            : step.state === "in_progress"
              ? "sync"
              : "circle-outline",
    };
  });

/** The activity section: the newest events first, without their payloads. */
const activityRows = (snapshot: MissionControlSnapshot): MissionControlRow[] =>
  [...snapshot.activity]
    .sort((left, right) => right.sequence - left.sequence)
    .slice(0, ACTIVITY_LIMIT)
    .map((event) => ({
      id: `activity:${event.sequence}`,
      label: `#${event.sequence} ${event.type}`,
      description:
        event.actorId === undefined ? event.at : `${shortId(event.actorId)} · ${event.at}`,
      tooltip: `Durable event ${event.sequence} of type ${event.type}${event.actorId === undefined ? "" : ` by ${event.actorId}`} at ${event.at}.`,
      severity: "info",
      iconId: "history",
    }));

/** The comments section: the newest first, with the anchor state that decides. */
const commentRows = (snapshot: MissionControlSnapshot): MissionControlRow[] =>
  [...snapshot.comments]
    .sort((left, right) => byText(right.commentId, left.commentId))
    .slice(0, COMMENT_LIMIT)
    .map((comment) => ({
      id: `comment:${comment.commentId}`,
      label: `${shortId(comment.commentId)} · ${comment.anchorState}${comment.resolved ? " · resolved" : ""}`,
      description: excerpt(comment.body),
      tooltip: `Comment ${comment.commentId} by ${comment.authorId}: anchor ${comment.anchorState}${comment.resolved ? ", resolved" : ""}.`,
      severity: comment.anchorState === "anchored" ? "info" : "attention",
      iconId: comment.anchorState === "anchored" ? "comment" : "comment-discussion",
    }));

/** A section, or nothing when it would be empty. */
const section = (
  id: string,
  title: string,
  rows: readonly MissionControlRow[],
): MissionControlSection[] => (rows.length === 0 ? [] : [{ id, title, rows }]);

/**
 * Derive the surface.
 *
 * Sections are omitted when empty rather than shown with a placeholder: a
 * "Lanes (0)" row tells the user nothing the absence of the section does not.
 * The one exception is the next action, which always exists.
 */
export const deriveMissionControl = (
  snapshot: MissionControlSnapshot,
): MissionControlPresentation => {
  const session = snapshot.session;
  const title = session === undefined ? "Mission Control" : session.goal;
  const subtitle =
    session === undefined
      ? `${snapshot.access} · ${snapshot.connection}`
      : `Session ${shortId(session.sessionId)} · ${session.state} · ${snapshot.access} · ${snapshot.connection}`;
  const people = activeParticipants(snapshot);
  const live = livePresence(snapshot).length;

  return {
    title,
    subtitle,
    nextAction: nextAction(snapshot),
    sections: [
      ...section("session", "Session", sessionRows(snapshot)),
      ...section("people", `People (${people.length}, ${live} here now)`, peopleRows(snapshot)),
      ...section("lanes", "Lanes", laneRows(snapshot)),
      ...section("plan", "Plan", planRows(snapshot)),
      ...section("comments", "Comments", commentRows(snapshot)),
      ...section("activity", "Activity", activityRows(snapshot)),
    ],
    empty: session === undefined,
  };
};
