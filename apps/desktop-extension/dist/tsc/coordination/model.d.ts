import { type CoordinationSnapshot } from "@codehaven/collaboration-domain";
import type { CheckpointId, CoordinationCheckpoint, CoordinationCheckpointState, LaneId, SessionId } from "@codehaven/contracts";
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
export declare const buildRecoveryInstruction: (checkpoint: CoordinationCheckpoint) => string;
/**
 * The coordination rows and overlays for a snapshot.
 *
 * The order is lanes, claims, handoffs, then checkpoints; within each group
 * the record id decides. The same snapshot always produces the same rows.
 *
 * The snapshot is read, never written.
 */
export declare const deriveCoordinationPresentation: (snapshot: CoordinationSnapshot) => CoordinationPresentation;
//# sourceMappingURL=model.d.ts.map