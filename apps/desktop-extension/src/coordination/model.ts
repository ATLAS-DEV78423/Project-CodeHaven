import {
  type CoordinationSnapshot,
  canonicalResourceKey,
  resourcesConflict,
} from "@codehaven/collaboration-domain";
import type {
  CheckpointId,
  CoordinationCheckpoint,
  CoordinationCheckpointState,
  CoordinationClaim,
  LaneId,
  SessionId,
} from "@codehaven/contracts";

/** The decision a participant can record against an open checkpoint. */
export type CoordinationActionKind = "accept" | "reject" | "transfer" | "unresolved";

/**
 * A command the user can run against a checkpoint.
 *
 * The presentation model names the command; it never runs it. A host adapter
 * turns the descriptor into a real editor action.
 */
export interface CoordinationAction {
  kind: CoordinationActionKind;
  checkpointId: CheckpointId;
  laneId: LaneId;
}

/** One row of the collaboration view. */
export interface CoordinationItem {
  id: string;
  label: string;
  description: string;
  tooltip: string;
  warning: boolean;
  action?: CoordinationAction;
}

/**
 * The interruption the editor may anchor an overlay to.
 *
 * The overlay is data only: it carries the anchor and the recovery
 * instruction, and nothing writes a comment or calls an editor API.
 */
export interface CheckpointOverlay {
  id: string;
  checkpointId: CheckpointId;
  laneId: LaneId;
  sessionId: SessionId;
  state: CoordinationCheckpointState;
  resourceKeys: readonly string[];
  path?: string;
  line?: number;
  recoveryInstruction: string;
}

/** Everything the coordination view shows. */
export interface CoordinationPresentation {
  items: readonly CoordinationItem[];
  overlays: readonly CheckpointOverlay[];
}

/**
 * The checkpoint states that leave the session in need of a decision.
 *
 * Only an `incomplete` checkpoint is still open: the engine resumes the
 * interrupted work when a checkpoint is decided, so a decided checkpoint
 * never anchors an interruption overlay.
 */
const OPEN_CHECKPOINT_STATES: readonly CoordinationCheckpointState[] = ["incomplete"];

/** The checkpoint states the user still has to look at. */
const UNRESOLVED_CHECKPOINT_STATES: readonly CoordinationCheckpointState[] = [
  "incomplete",
  "unresolved",
];

/** The lane states a user can still act on. */
const VISIBLE_LANE_STATES = ["active", "waiting", "paused"] as const;

/** The claim states that hold or wait for a resource. */
const VISIBLE_CLAIM_STATES = ["granted", "waiting"] as const;

const byText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/**
 * The claim that blocks a waiting claim.
 *
 * The waiting lane needs to know who holds the resource, so the row can name
 * the owner instead of only saying that it waits. An interrupted owner still
 * holds its lease: its claim is paused, not released.
 */
const conflictHolder = (
  snapshot: CoordinationSnapshot,
  waiting: CoordinationClaim,
): CoordinationClaim | undefined =>
  snapshot.claims
    .filter(
      (candidate) =>
        (candidate.state === "granted" || candidate.state === "paused") &&
        candidate.claimId !== waiting.claimId &&
        resourcesConflict(candidate.resource, waiting.resource),
    )
    .sort((left, right) => byText(left.claimId, right.claimId))[0];

/**
 * The session-facing recovery instruction.
 *
 * The engine's stored summary is a pause-time audit line. The instruction a
 * session reads needs more than that: the session, the canonical resource
 * keys, the interruption state, and the reason code.
 *
 * It is composed from identifiers, canonical resource keys, states, and
 * reason codes only. It copies no prompt, transcript, shell output,
 * credential, environment value, or source content.
 */
export const buildRecoveryInstruction = (checkpoint: CoordinationCheckpoint): string => {
  const resources =
    checkpoint.resourceKeys.length > 0 ? checkpoint.resourceKeys.join(", ") : "no resource key";
  return [
    `Session ${checkpoint.sessionId} was interrupted while lane ${checkpoint.laneId} worked on ${resources}`,
    `(state: ${checkpoint.state}, reason: ${checkpoint.reasonCode}).`,
    "The previous lane may be incomplete.",
    `Inspect checkpoint ${checkpoint.checkpointId}, the current diff, the resource claims, and the listed checks before continuing or accepting the work.`,
    "Do not assume the previous intent was completed.",
  ].join(" ");
};

/** The rows for the lanes that are still live. */
const laneItems = (snapshot: CoordinationSnapshot): CoordinationItem[] =>
  snapshot.lanes
    .filter((entry) => (VISIBLE_LANE_STATES as readonly string[]).includes(entry.state))
    .sort((left, right) => byText(left.laneId, right.laneId))
    .map((entry) => {
      const interrupted = entry.state === "paused";
      const description = interrupted
        ? `Lane ${entry.laneId} was interrupted. The session may be incomplete.`
        : `Lane ${entry.laneId} is ${entry.state}.`;
      return {
        id: `lane:${entry.laneId}`,
        label: `Lane ${entry.laneId}: ${entry.state}`,
        description,
        tooltip: description,
        warning: interrupted,
      };
    });

/** The rows for the claims that hold or wait for a resource. */
const claimItems = (snapshot: CoordinationSnapshot): CoordinationItem[] =>
  snapshot.claims
    .filter((entry) => (VISIBLE_CLAIM_STATES as readonly string[]).includes(entry.state))
    .sort((left, right) => byText(left.claimId, right.claimId))
    .map((entry) => {
      const key = canonicalResourceKey(entry.resource);
      if (entry.state === "waiting") {
        const holder = conflictHolder(snapshot, entry);
        const owner =
          holder === undefined ? "" : ` Lane ${holder.laneId} holds it until it releases.`;
        return {
          id: `claim:${entry.claimId}`,
          label: `Waiting: ${key}`,
          description: `Lane ${entry.laneId} is waiting for ${key}.${owner}`,
          tooltip: `Claim ${entry.claimId} on ${key} is waiting; lane ${entry.laneId} waits for the owner to release it.`,
          warning: true,
        };
      }
      return {
        id: `claim:${entry.claimId}`,
        label: `Granted: ${key}`,
        description: `Lane ${entry.laneId} holds ${key} for ${entry.resource.operation}.`,
        tooltip: `Claim ${entry.claimId} on ${key} is granted to lane ${entry.laneId}.`,
        warning: false,
      };
    });

/** The rows for the released handoffs. */
const handoffItems = (snapshot: CoordinationSnapshot): CoordinationItem[] =>
  [...snapshot.handoffs]
    .sort((left, right) => byText(left.handoffId, right.handoffId))
    .map((entry) => ({
      id: `handoff:${entry.handoffId}`,
      label: `Handoff: ${entry.handoffId}`,
      description: `Lane ${entry.laneId} released ${entry.resourceKeys.join(", ")}.`,
      tooltip: `Handoff ${entry.handoffId} from lane ${entry.laneId} covers claims ${entry.claimIds.join(", ")}.`,
      warning: false,
    }));

/** The rows for the checkpoints. */
const checkpointItems = (snapshot: CoordinationSnapshot): CoordinationItem[] =>
  [...snapshot.checkpoints]
    .sort((left, right) => byText(left.checkpointId, right.checkpointId))
    .map((entry) => {
      const open = OPEN_CHECKPOINT_STATES.includes(entry.state);
      const unresolved = UNRESOLVED_CHECKPOINT_STATES.includes(entry.state);
      const description = `Checkpoint ${entry.checkpointId} is ${entry.state} for lane ${entry.laneId}. Reason: ${entry.reasonCode}. Resources: ${entry.resourceKeys.join(", ")}.`;
      const action: CoordinationAction | undefined =
        entry.state === "incomplete"
          ? { kind: "accept", checkpointId: entry.checkpointId, laneId: entry.laneId }
          : undefined;
      return {
        id: `checkpoint:${entry.checkpointId}`,
        label: `Checkpoint ${entry.checkpointId}: ${entry.state}`,
        description,
        tooltip: open
          ? `${description} The session may be incomplete.`
          : unresolved
            ? `${description} The checkpoint was decided as unresolved.`
            : `${description} The checkpoint was decided.`,
        warning: unresolved,
        ...(action === undefined ? {} : { action }),
      };
    });

/** The overlays for the checkpoints that still need a decision. */
const overlayItems = (snapshot: CoordinationSnapshot): CheckpointOverlay[] =>
  snapshot.checkpoints
    .filter((entry) => OPEN_CHECKPOINT_STATES.includes(entry.state))
    .sort((left, right) => byText(left.checkpointId, right.checkpointId))
    .map((entry) => ({
      id: `overlay:${entry.checkpointId}`,
      checkpointId: entry.checkpointId,
      laneId: entry.laneId,
      sessionId: entry.sessionId,
      state: entry.state,
      resourceKeys: [...entry.resourceKeys],
      ...(entry.anchor === undefined ? {} : { path: entry.anchor.path, line: entry.anchor.line }),
      recoveryInstruction: buildRecoveryInstruction(entry),
    }));

/**
 * The coordination rows and overlays for a snapshot.
 *
 * The order is lanes, claims, handoffs, then checkpoints; within each group
 * the record id decides. The same snapshot always produces the same rows.
 *
 * The snapshot is read, never written.
 */
export const deriveCoordinationPresentation = (
  snapshot: CoordinationSnapshot,
): CoordinationPresentation => ({
  items: [
    ...laneItems(snapshot),
    ...claimItems(snapshot),
    ...handoffItems(snapshot),
    ...checkpointItems(snapshot),
  ],
  overlays: overlayItems(snapshot),
});
