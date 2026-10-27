import type {
  AgentCapabilities,
  LaneId,
  ProviderId,
  SessionId,
  WorktreeCreatePayload,
} from "@codehaven/contracts";
import type { ApiClient } from "./api-client.ts";
import {
  type LaneStartHandoff,
  prepareLaneStart,
  type WorktreeProvisionBridge,
} from "./worktree-provisioning.ts";

/**
 * The lane-start composition: join the control plane, then provision locally.
 *
 * WHY JOIN COMES FIRST
 *
 * A lane exists in the session before it exists on disk. Joining is the
 * authenticated, authorized step — the server checks the workspace permission
 * and the session membership — so a person who may not start a lane never causes
 * a local worktree to be created. A failed join therefore performs no bridge
 * work at all, and a failed provisioning never joins a second lane.
 *
 * WHAT IT NEVER DOES
 *
 * It has no shared-checkout fallback: the only working directory it can report
 * is one the bridge created and then verified in a second bridge-local listing.
 * The bridge's path reaches `handoff.cwd` and nothing else — no value passed to
 * `client` ever carries it, so a local absolute path cannot enter an API body.
 * A failure is a phase and one fixed sentence, never an echoed path, token or
 * server body.
 */

/** The phases a lane start can fail in, in the order they run. */
export type LaneStartFailurePhase = "join" | "create" | "verification" | "attachment";

export type LaneStartResult =
  | { readonly ok: true; readonly readiness: "ready"; readonly handoff: LaneStartHandoff }
  | { readonly ok: false; readonly phase: LaneStartFailurePhase; readonly message: string };

/** Everything one lane start needs, all of it supplied by the composition root. */
export type StartLaneInput = {
  readonly bridge: WorktreeProvisionBridge;
  readonly client: Pick<ApiClient, "joinLane" | "attachLaneWorktree">;
  readonly accessToken: string;
  readonly workspaceId: WorktreeCreatePayload["workspaceId"];
  readonly sessionId: SessionId;
  /** The id the caller asks for; the server's echo is what the worktree is built for. */
  readonly laneId: LaneId;
  readonly label: WorktreeCreatePayload["label"];
  readonly baseCommit: WorktreeCreatePayload["baseCommit"];
  readonly providerId: ProviderId;
  readonly capabilities: AgentCapabilities;
};

/**
 * What this build declares for a lane it joins.
 *
 * No agent adapter is wired into the extension yet — that is CP5.5 and E8.2 — so
 * every capability is `false`. A flag may only be `true` when a real provider was
 * observed doing it, and declaring one here would make the lane surface offer a
 * control nothing can perform. `localOnly` is the contract's required literal.
 */
export const UNWIRED_LANE_PROVIDER = {
  providerId: "generic",
  capabilities: {
    structuredEvents: false,
    approvals: false,
    cancellation: false,
    resume: false,
    hooks: false,
    modelSelection: false,
    transcriptExport: false,
    localOnly: true,
    memoryContext: false,
    structuredMemoryProposals: false,
  },
} as const satisfies {
  readonly providerId: ProviderId;
  readonly capabilities: AgentCapabilities;
};

/**
 * Join one lane and prepare its local worktree.
 *
 * On success the handoff is the launch input a future adapter uses — E8.2 owns
 * that launch, not this function.
 */
export const startLane = async (input: StartLaneInput): Promise<LaneStartResult> => {
  const joined = await input.client.joinLane(
    input.accessToken,
    input.workspaceId,
    input.sessionId,
    {
      laneId: input.laneId,
      providerId: input.providerId,
      capabilities: input.capabilities,
    },
  );
  if (!joined.ok) {
    // The client's sentence is fixed per failure kind; nothing from the request
    // or the server's body is in it.
    return { ok: false, phase: "join", message: joined.failure.message };
  }

  const provision = await prepareLaneStart({
    workspaceId: input.workspaceId,
    sessionId: input.sessionId,
    laneId: joined.value.laneId,
    label: input.label,
    baseCommit: input.baseCommit,
    bridge: input.bridge,
    client: input.client,
    accessToken: input.accessToken,
  });
  if (!provision.ok) {
    // The provisioning seam's own fixed sentence, and its own phase.
    return { ok: false, phase: provision.provision.phase, message: provision.provision.message };
  }

  return { ok: true, readiness: "ready", handoff: provision.handoff };
};
