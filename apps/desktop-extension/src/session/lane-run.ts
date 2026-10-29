import type { AgentAdapter, AgentProcessPort, AgentRefusalReason } from "@codehaven/agent-core";
import type { AgentStartMemoryPackage } from "@codehaven/context-core";
import type { AgentEvent } from "@codehaven/contracts";
import { type AgentTransportBridge, launchLaneAgent } from "./agent-transport.ts";
import { type LaneStartFailurePhase, type StartLaneInput, startLane } from "./lane-start.ts";
import type { LaunchApprovalPresentation } from "./launch-approval.ts";
import type { LaneStartHandoff, WorktreeProvisionBridge } from "./worktree-provisioning.ts";

/**
 * The lane run: provision the worktree, then start an agent in it.
 *
 * THE INSTRUCTIONS ARE THE ONES A PERSON REVIEWED
 *
 * The package is the one the context preview produced and the person looked at,
 * so the launch consumes it rather than fetching a second one and hoping the two
 * agree. Only its `renderedInstructions` is passed on: an adapter is told
 * rendered instructions, never the package, a manifest, a path or a hash
 * (ADR-0006).
 *
 * ONE ORDER, AND ONE REFUSAL PER STEP
 *
 * Joining comes before anything local, provisioning comes before launching, and
 * a failure is the phase that actually failed — the phases are the same ones
 * `startLane` reports, plus `launch`. Nothing here retries a step that failed:
 * a lane that could not be joined has no worktree, and a launch that was not
 * approved has no process.
 */

/** The phases a lane run can fail in, in the order they run. */
export type LaneRunFailurePhase = LaneStartFailurePhase | "launch";

export type LaneRunResult =
  | {
      readonly ok: true;
      readonly handoff: LaneStartHandoff;
      /** The adapter's own stream for the run, for whoever consumes events. */
      readonly events: AsyncIterable<AgentEvent>;
    }
  | { readonly ok: false; readonly phase: LaneRunFailurePhase; readonly message: string };

/**
 * What a person is told when the launch did not happen.
 *
 * One sentence per reason, and `approval_denied` is the one that matters: a
 * person who said no must not be told the agent could not start, because
 * nothing was wrong with their machine — they declined. No provider text, path
 * or environment value is in any of these.
 */
export const LAUNCH_REFUSED: Readonly<Record<"approval_denied" | AgentRefusalReason, string>> = {
  approval_denied: "The launch was not approved, so no agent was started.",
  not_available: "No agent provider is installed on this machine, so the lane could not be started.",
  unsupported_capability: "The agent's provider cannot do what this lane asked for.",
  unknown_run: "The agent's run handle does not belong to this lane.",
  already_finished: "That agent run has already finished.",
  invalid_input: "The agent refused the launch as invalid.",
};

/** Everything one lane run needs, all of it supplied by the composition root. */
export type RunLaneInput = {
  /**
   * The lane to start.
   *
   * Its bridge is both the provisioning seam and the agent transport: the same
   * connection creates and verifies the worktree and starts the process in it,
   * so a launch cannot happen on a transport that did not provision.
   */
  readonly lane: StartLaneInput & {
    readonly bridge: WorktreeProvisionBridge & AgentTransportBridge;
  };
  /**
   * The package the person reviewed in the context preview.
   *
   * The credential, the client and the ids are all inside `lane`: after the
   * preview produced the package, this composition reads nothing from the server
   * of its own, so there is no second fetch to disagree with the first.
   */
  readonly package: AgentStartMemoryPackage;
  readonly adapterFactory: (process: AgentProcessPort) => AgentAdapter;
  /** Ask a person about the exact command before any child can start. */
  readonly confirm: (presentation: LaunchApprovalPresentation) => Promise<boolean>;
  readonly hostEnv?: Readonly<Record<string, string | undefined>>;
};

/**
 * Run one lane: join, provision, then launch the agent the lane was made for.
 *
 * The launch goes through the lane's own bridge, so a process starts on the
 * connection that just verified the directory it runs in.
 */
export const runLane = async (input: RunLaneInput): Promise<LaneRunResult> => {
  const lane = await startLane(input.lane);
  if (!lane.ok) {
    // The provisioning seam's own phase and fixed sentence, passed through.
    return { ok: false, phase: lane.phase, message: lane.message };
  }

  const launch = await launchLaneAgent({
    adapterFactory: input.adapterFactory,
    bridge: input.lane.bridge,
    workspaceId: lane.handoff.workspaceId,
    handoff: lane.handoff,
    instructions: input.package.renderedInstructions,
    confirm: input.confirm,
    ...(input.hostEnv === undefined ? {} : { hostEnv: input.hostEnv }),
  });
  if (!launch.ok) {
    return { ok: false, phase: "launch", message: LAUNCH_REFUSED[launch.reason] };
  }

  return { ok: true, handoff: lane.handoff, events: launch.events };
};
