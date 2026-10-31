import { randomUUID } from "node:crypto";
import type {
  AgentAdapter,
  AgentDetection,
  AgentProcessPort,
  AgentRefusalReason,
} from "@codehaven/agent-core";
import type { AgentStartMemoryPackage } from "@codehaven/context-core";
import type { EventId, ProviderId, RunId } from "@codehaven/contracts";
import {
  type AgentTransportBridge,
  createLaneAgentPort,
  launchLaneAgent,
} from "./agent-transport.ts";
import type { ApiClient } from "./api-client.ts";
import { toLaneEventEnvelopes } from "./lane-events-producer.ts";
import { type LaneStartFailurePhase, type StartLaneInput, startLane } from "./lane-start.ts";
import type { LaunchApprovalPresentation } from "./launch-approval.ts";
import type { LaneStartHandoff, WorktreeProvisionBridge } from "./worktree-provisioning.ts";

/**
 * The lane run: provision the worktree, start an agent in it, and feed the lane.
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
 * Detection comes before the join, because a lane joined and a worktree
 * provisioned for a provider this machine does not have leaves two things to
 * clean up and a lane row that only says something went wrong. Joining comes
 * before anything local, provisioning comes before launching, and a failure is
 * the phase that actually failed — the phases are the same ones `startLane`
 * reports, plus `detection` and `launch`. Nothing here retries a step that
 * failed: a lane that could not be joined has no worktree, and a launch that
 * was not approved has no process.
 *
 * THE RUN OWNS ITS OWN STREAM
 *
 * Once the agent is running, the run reads its events and posts each one to the
 * lane. It is the only reader: a second consumer would either duplicate the
 * post or silently take half the stream, so the stream is not handed out and
 * the delivery happens behind `posted`.
 */

/** The phases a lane run can fail in, in the order they run. */
export type LaneRunFailurePhase = "detection" | LaneStartFailurePhase | "launch";

/**
 * What a run's tail rejects with when its events could not be recorded.
 *
 * The message is fixed and carries no provider text, no server body and no id:
 * a post that failed is a fact about delivery, and the surface that shows it
 * says the same sentence to everyone. `phase` names where the run stopped, so a
 * caller can report the failure without parsing prose.
 */
export class LaneEventsUnreported extends Error {
  readonly phase = "events" as const;

  constructor() {
    super("The lane's events could not be recorded.");
    this.name = "LaneEventsUnreported";
  }
}

export type LaneRunResult =
  | {
      readonly ok: true;
      readonly handoff: LaneStartHandoff;
      /** The CodeHaven run id this execution is recorded under (ADR-0009 §4). */
      readonly runId: RunId;
      /** Resolves with the count delivered, and rejects on the first failure. */
      readonly posted: Promise<number>;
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
  not_available:
    "No agent provider is installed on this machine, so the lane could not be started.",
  unsupported_capability: "The agent's provider cannot do what this lane asked for.",
  unknown_run: "The agent's run handle does not belong to this lane.",
  already_finished: "That agent run has already finished.",
  invalid_input: "The agent refused the launch as invalid.",
};

/**
 * What a person is told when the provider cannot run here.
 *
 * Unlike `LAUNCH_REFUSED`, these name the provider: the refusal happens before
 * the lane exists, so the only thing that explains it is which provider is
 * missing and where the choice is made. Nothing the adapter said — an error
 * text, a resolved path — is in either sentence.
 */
const providerMissing = (providerId: ProviderId): string =>
  `The ${providerId} provider is not installed on this machine, so no lane was started. Install it, or choose another provider with codehaven.provider.`;

/**
 * The same refusal for a detection that could not answer.
 *
 * The three adapters catch their own spawn and probe failures and report
 * `available: false`, so a throw is the adapter failing rather than the
 * provider being absent: the run cannot tell which, and joining a lane on a
 * guess is the defect this phase exists to prevent.
 */
const providerUnchecked = (providerId: ProviderId): string =>
  `The ${providerId} provider could not be checked on this machine, so no lane was started. Check that it is installed and runnable, or choose another provider with codehaven.provider.`;

/**
 * Everything one lane run needs, all of it supplied by the composition root.
 *
 * The lane does not carry a `providerId` or a capability set: both are read
 * from the adapter that will run it, and a caller able to supply them would be
 * a caller able to lie about what the lane can do.
 */
export type RunLaneInput = {
  /**
   * The lane to start, and the route its events are posted to.
   *
   * Its bridge is both the provisioning seam and the agent transport: the same
   * connection creates and verifies the worktree and starts the process in it,
   * so a launch cannot happen on a transport that did not provision.
   */
  readonly lane: Omit<StartLaneInput, "providerId" | "capabilities"> & {
    readonly bridge: WorktreeProvisionBridge & AgentTransportBridge;
    /**
     * The client the run feeds the lane through.
     *
     * A start only joins and attaches, so `StartLaneInput` asks for those two;
     * a run also appends events, so it needs the same client's append.
     */
    readonly client: StartLaneInput["client"] & Pick<ApiClient, "appendLaneEvent">;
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
  /**
   * Called once, after the first event is accepted by the durable route.
   *
   * The surface showing this lane has nothing new until an event lands, and the
   * person watching it is the one who started the run — so the run says when
   * that happened instead of the surface guessing with a timer. Once, not per
   * event: a read per envelope would be a poll with extra steps. It runs inside
   * the posting loop, so it must not throw and must not wait: the event is
   * durable by the time it is called, and the posts are not its to block.
   *
   * This is the degrade path, not the live one: a deployment with a realtime
   * lane stream paints the event from the frame that carries it, and a caller
   * there passes nothing. It stays because a server with no realtime secret has
   * no stream, and deleting it would lose this update on exactly that server.
   */
  readonly onFirstPost?: () => void;
  readonly hostEnv?: Readonly<Record<string, string | undefined>>;
};

/**
 * Run one lane: detect the provider, join it, provision its worktree, then
 * launch the agent.
 *
 * THE PROVIDER IS CHECKED BEFORE ANYTHING IS CREATED
 *
 * A lane joined and a worktree provisioned for a provider this machine does not
 * have is a failure a person has to undo by hand. Detection is the adapter's
 * own answer to "can this run here", so it is asked first, and its refusal
 * costs nothing on either side.
 *
 * THE DECLARATION COMES FROM THE ADAPTER
 *
 * The port is built first, because an adapter needs it at construction; the
 * adapter is built second; and it is asked what it can do before the join, so
 * the lane is joined under the provider that will actually run in it. A lane
 * joined as a capability-less `generic` while OpenCode runs in it is a surface
 * that offers nothing during a real run.
 *
 * The launch goes through the lane's own bridge, so a process starts on the
 * connection that just verified the directory it runs in.
 */
export const runLane = async (input: RunLaneInput): Promise<LaneRunResult> => {
  const port = createLaneAgentPort({
    bridge: input.lane.bridge,
    workspaceId: input.lane.workspaceId,
    confirm: input.confirm,
    ...(input.hostEnv === undefined ? {} : { hostEnv: input.hostEnv }),
  });
  const adapter = input.adapterFactory(port);

  let detection: AgentDetection;
  try {
    detection = await adapter.detect();
  } catch {
    // Caught here because the run is a composition, not a caller's try: an
    // adapter that threw has told us nothing about the machine, and a lane
    // joined on that silence is the defect this step exists to prevent.
    return { ok: false, phase: "detection", message: providerUnchecked(adapter.providerId) };
  }
  if (!detection.available) {
    return { ok: false, phase: "detection", message: providerMissing(adapter.providerId) };
  }

  const manifest = await adapter.capabilities();

  const lane = await startLane({
    ...input.lane,
    providerId: adapter.providerId,
    capabilities: manifest.capabilities,
  });
  if (!lane.ok) {
    // The provisioning seam's own phase and fixed sentence, passed through.
    return { ok: false, phase: lane.phase, message: lane.message };
  }

  const launch = await launchLaneAgent({
    adapter,
    handoff: lane.handoff,
    instructions: input.package.renderedInstructions,
  });
  if (!launch.ok) {
    return { ok: false, phase: "launch", message: LAUNCH_REFUSED[launch.reason] };
  }

  // Ours, not the provider's: `AgentRun.runId` names a provider process, while
  // the branded id is what these events are recorded under, fresh per
  // execution — a resumed run is a new one (ADR-0009 §4).
  const runId = randomUUID() as RunId;
  // Minted once per event, so a retry inside this process carries the same
  // idempotency key and a later run carries a new one.
  const eventId = (): EventId => randomUUID() as EventId;

  /**
   * Post the stream, one envelope at a time, and stop at the first refusal.
   *
   * The loop belongs to the run, not to the caller: an event nothing posts is
   * an event the lane never sees, and a dropped one leaves a lane the surface
   * reports as running forever. Each post is awaited before the next event is
   * read, so the route's order is the stream's order, and a failure ends the
   * loop rather than making the gap permanent with the next post.
   */
  const posted = (async (): Promise<number> => {
    let delivered = 0;
    try {
      for await (const event of launch.events) {
        const envelope = toLaneEventEnvelopes({
          runId,
          events: [event],
          eventId,
          startSequence: delivered,
        })[0];
        if (envelope === undefined) {
          // One event in, one envelope out; refusing to post is the only honest
          // answer if that ever stopped being true.
          throw new LaneEventsUnreported();
        }
        const ack = await input.lane.client.appendLaneEvent(
          input.lane.accessToken,
          lane.handoff.workspaceId,
          lane.handoff.sessionId,
          lane.handoff.laneId,
          envelope,
        );
        if (!ack.ok) {
          throw new LaneEventsUnreported();
        }
        delivered += 1;
        if (delivered === 1) {
          // Only after the server accepted it: an announcement about an event
          // that was refused would send a watching surface to read nothing new.
          input.onFirstPost?.();
        }
      }
    } catch {
      // A refused post and a stream that broke are one answer to the caller: the
      // run's events are not all recorded. Neither the server's answer nor the
      // provider's own error travels out of here.
      throw new LaneEventsUnreported();
    }
    return delivered;
  })();

  return { ok: true, handoff: lane.handoff, runId, posted };
};
