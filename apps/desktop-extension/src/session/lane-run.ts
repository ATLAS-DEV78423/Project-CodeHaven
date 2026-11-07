import { randomUUID } from "node:crypto";
import type {
  AgentAdapter,
  AgentDetection,
  AgentProcessPort,
  AgentRefusalReason,
} from "@codehaven/agent-core";
import type { AgentStartMemoryPackage } from "@codehaven/context-core";
import type {
  EventId,
  GitIdentityResult,
  ProviderId,
  RunId,
  WorkspaceId,
} from "@codehaven/contracts";
import type { BridgeClient } from "../bridge-client/client.ts";
import {
  type AgentTransportBridge,
  createLaneAgentPort,
  type LaneAgentLaunch,
  launchLaneAgent,
} from "./agent-transport.ts";
import type { ApiClient } from "./api-client.ts";
import { toLaneEventEnvelopes } from "./lane-events-producer.ts";
import {
  type LaneMcpFiles,
  type LaneMessagingOptions,
  type LaneMessagingOutcome,
  laneMcpServer,
  removeLaneMcpFiles,
  resolveAgentMcpServerPath,
  writeLaneMcpFiles,
} from "./lane-messaging.ts";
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
 * Detection comes before the repository check, and the repository check comes
 * before the join, because a lane joined and a worktree provisioned for a
 * provider this machine does not have — or in a checkout of a repository this
 * workspace is not linked to — leaves two things to clean up and a lane row
 * that only says something went wrong. Joining comes before anything local,
 * provisioning comes before launching, and a failure is the phase that
 * actually failed — the phases are the same ones `startLane` reports, plus
 * `detection`, `repository` and `launch`. Nothing here retries a step that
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
export type LaneRunFailurePhase = "detection" | "repository" | LaneStartFailurePhase | "launch";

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
      /**
       * Whether this run's agent has messaging tools.
       *
       * A bounded code, never a message and never a path: the lane's job is to
       * run an agent, and messaging is a capability of that agent — a run
       * without it is still a run. The reason is why, so a surface can say
       * something about it without this file having to carry prose.
       */
      readonly messaging: LaneMessagingOutcome;
    }
  | {
      readonly ok: false;
      readonly phase: LaneRunFailurePhase;
      readonly message: string;
      /** What messaging was doing when the run stopped. */
      readonly messaging: LaneMessagingOutcome;
    };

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
 * The causes the repository check refuses for, one sentence each below.
 *
 * One sentence per cause, and each names the person's next action: link the
 * workspace, open the right folder, check out a branch, add a remote. No remote
 * URL, remote name, path or bridge error text is in any of them (AGENTS.md
 * §5.3) — the check refuses precisely because it cannot say which repository was
 * meant, and a sentence that guessed would be worse than one that does not.
 *
 * `no_linked_repository` and `remote_mismatch` come from reading the two
 * answers together; the rest are the bridge's own states, verbatim, so no state
 * shares a sentence with another.
 */
type RepositoryRefusalKey =
  | "no_linked_repository"
  | "bridge_cannot_answer"
  | "remote_mismatch"
  | "no_repository"
  | "no_remote"
  | "multiple_remotes"
  | "detached_head"
  | "unsupported_remote";

/**
 * One sentence per `RepositoryRefusalKey`, and nothing else: the surface shows
 * these verbatim, so adding a cause means adding its entry.
 */
export const REPOSITORY_REFUSED: Readonly<Record<RepositoryRefusalKey, string>> = {
  no_linked_repository:
    "This workspace is not linked to a repository, so no lane was started. Link it in the workspace settings, then start the lane again.",
  remote_mismatch:
    "This folder is a checkout of a different repository than the one this workspace is linked to, so no lane was started. Open the linked repository, or link this one from the workspace settings.",
  bridge_cannot_answer:
    "The local agent could not answer which repository this folder is a checkout of, so no lane was started. Check that the desktop bridge is connected, then start the lane again.",
  no_repository:
    "This folder is not a Git repository, so no lane was started. Open a folder that is a Git repository, then start the lane again.",
  no_remote:
    "This repository has no remote, so nothing identifies which repository it is, and no lane was started. Add a remote, then start the lane again.",
  multiple_remotes:
    "This repository has more than one remote, so the machine cannot pick which one the workspace means, and no lane was started. Link the workspace to the remote you mean, or keep one remote.",
  detached_head:
    "This repository has a detached HEAD, so the linked repository cannot be confirmed, and no lane was started. Check out a branch, then start the lane again.",
  unsupported_remote:
    "This repository has a remote the local agent cannot read, so its identity is unknown, and no lane was started. Replace that remote with one the bridge can read, then start the lane again.",
};

/**
 * The bridge read the repository check asks for.
 *
 * The bridge's own spelling, picked rather than re-written, so the port cannot
 * drift from the method the way a second copy of a signature does. What is worth
 * naming about it is the brand on that method's parameter: `gitIdentity` takes
 * the id the bridge minted for an approved root, so handing it the control
 * plane's tenant id — a plain string, and a value this bridge refuses every time
 * — is a compile error at the call below rather than a refusal at run time.
 */
type GitIdentityReader = Pick<BridgeClient, "gitIdentity">;

/**
 * Ask whether this folder is a checkout of the repository the workspace is linked to.
 *
 * TWO READS, IN TWO DIFFERENT ID SPACES
 *
 * The link is a control-plane fact, so it is read under the tenant's workspace
 * id; the checkout's identity is a local fact, so it is asked of the bridge
 * under the id the bridge minted for its approved root. Crossing them — asking
 * the bridge for the tenant's id — is the failure that made the first bridge
 * call of every lane start fail, so the two ids arrive as separate inputs here
 * rather than as one value used twice.
 *
 * WHY PLAIN EQUALITY IS ENOUGH
 *
 * Both sides are canonical by schema — `canonicalRemoteUrlSchema` accepts a
 * value only if canonicalizing it changes nothing — so "the same repository" is
 * string equality and this file writes no third normalizer (AGENTS.md §5.1).
 *
 * NOTHING IS CREATED ON THE WAY IN, AND NOTHING IS GUESSED PAST
 *
 * A `null` link refuses before the bridge is asked: there is no identity to
 * compare, and the person's action is the linking. A bridge that throws has told
 * us nothing about the folder, which is a refusal rather than a pass — as is
 * every state that is not a `ready` checkout of the linked remote. The link
 * read's own failure is the one case whose message travels unchanged: it is
 * fixed per failure kind on the client side and already names the action.
 */
const checkRepository = async (input: {
  readonly client: Pick<ApiClient, "readWorkspaceRepository">;
  readonly bridge: GitIdentityReader;
  readonly accessToken: string;
  readonly apiWorkspaceId: string;
  readonly bridgeWorkspaceId: WorkspaceId;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> => {
  const link = await input.client.readWorkspaceRepository(input.accessToken, input.apiWorkspaceId);
  if (!link.ok) {
    return { ok: false, message: link.failure.message };
  }
  if (link.value.repository === null) {
    return { ok: false, message: REPOSITORY_REFUSED.no_linked_repository };
  }

  let answer: GitIdentityResult;
  try {
    answer = await input.bridge.gitIdentity(input.bridgeWorkspaceId);
  } catch {
    return { ok: false, message: REPOSITORY_REFUSED.bridge_cannot_answer };
  }

  const { identity } = answer;
  if (identity.state === "ready") {
    if (identity.remoteUrl === link.value.repository.remoteUrl) {
      return { ok: true };
    }
    return { ok: false, message: REPOSITORY_REFUSED.remote_mismatch };
  }
  return { ok: false, message: REPOSITORY_REFUSED[identity.state] };
};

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
   * Its bridge is the provisioning seam, the agent transport and the reader of
   * the checkout's identity: the same connection answers which repository the
   * folder is, creates and verifies the worktree, and starts the process in it,
   * so a launch cannot happen on a transport that did not provision — nor in a
   * repository the check had not seen.
   */
  readonly lane: Omit<StartLaneInput, "providerId" | "capabilities"> & {
    readonly bridge: WorktreeProvisionBridge & AgentTransportBridge & GitIdentityReader;
    /**
     * The client the run feeds the lane through.
     *
     * A start only joins and attaches, so `StartLaneInput` asks for those two;
     * a run also appends events, and reads the workspace's linked repository
     * before it joins anything, so it needs the same client's append and link
     * read. The messaging capability is minted after the join, so the client
     * also mints it — and the address the messaging server will call is the
     * client's own.
     */
    readonly client: StartLaneInput["client"] &
      Pick<
        ApiClient,
        "appendLaneEvent" | "readWorkspaceRepository" | "mintLaneCapability" | "baseUrl"
      >;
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
  /**
   * Where the messaging program lives.
   *
   * The default is the program beside the extension's package; a deployment
   * that ships it elsewhere names it here.
   */
  readonly messaging?: LaneMessagingOptions;
};

/**
 * Run one lane: detect the provider, confirm the repository, join it, provision
 * its worktree, then launch the agent.
 *
 * THE PROVIDER IS CHECKED BEFORE ANYTHING IS CREATED
 *
 * A lane joined and a worktree provisioned for a provider this machine does not
 * have is a failure a person has to undo by hand. Detection is the adapter's
 * own answer to "can this run here", so it is asked first, and its refusal
 * costs nothing on either side.
 *
 * THE CHECKOUT IS CHECKED AGAINST THE LINK FOR THE SAME REASON
 *
 * The second gate is the same argument about the same debris: a lane row and a
 * worktree for a folder that is not the repository the workspace is linked to
 * are two facts to delete, and no sentence shown afterwards says which. So the
 * link read and the identity read both happen here, before `startLane`, and
 * every answer that cannot say "the same repository" refuses in the
 * `repository` phase.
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
 *
 * MESSAGING IS PREPARED BETWEEN THE JOIN AND THE LAUNCH
 *
 * The lane's MCP server needs a credential scoped to the lane that was just
 * joined, so the capability is minted after the join and before the launch:
 * earlier and there is no lane to scope it to, later and the agent is already
 * running without the tools it needs. Every step of it may fail, and none of
 * those failures fails the lane — the run continues with no messaging servers
 * and reports a bounded reason.
 */
export const runLane = async (input: RunLaneInput): Promise<LaneRunResult> => {
  const port = createLaneAgentPort({
    bridge: input.lane.bridge,
    bridgeWorkspaceId: input.lane.bridgeWorkspaceId,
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
    return {
      ok: false,
      phase: "detection",
      message: providerUnchecked(adapter.providerId),
      messaging: { ok: false, reason: "not_attempted" },
    };
  }
  if (!detection.available) {
    return {
      ok: false,
      phase: "detection",
      message: providerMissing(adapter.providerId),
      messaging: { ok: false, reason: "not_attempted" },
    };
  }

  const manifest = await adapter.capabilities();

  // Both reads happen before the join: a refusal here costs nothing on either
  // side — no lane row, no worktree, no process — and the adapter's own answers
  // are asked for first because the declaration travels with the join.
  const repository = await checkRepository({
    client: input.lane.client,
    bridge: input.lane.bridge,
    accessToken: input.lane.accessToken,
    apiWorkspaceId: input.lane.apiWorkspaceId,
    bridgeWorkspaceId: input.lane.bridgeWorkspaceId,
  });
  if (!repository.ok) {
    return {
      ok: false,
      phase: "repository",
      message: repository.message,
      messaging: { ok: false, reason: "not_attempted" },
    };
  }

  const lane = await startLane({
    ...input.lane,
    providerId: adapter.providerId,
    capabilities: manifest.capabilities,
  });
  if (!lane.ok) {
    // The provisioning seam's own phase and fixed sentence, passed through.
    return {
      ok: false,
      phase: lane.phase,
      message: lane.message,
      messaging: { ok: false, reason: "not_attempted" },
    };
  }

  /**
   * The messaging this run's agent gets, if any.
   *
   * Three facts, in this order, and the order is the design:
   *
   * 1. The program has to exist. A credential minted for a program that cannot
   *    start is a credential that outlives its purpose, so the local check
   *    comes first and costs nothing.
   * 2. The capability is minted for the lane that was joined — this lane, the
   *    one the handoff names, never another.
   * 3. The two files are written into a fresh temporary directory, and the
   *    token is in the capability file alone.
   *
   * Any of the three can fail, and none of them fails the lane: the run
   * continues with no messaging servers and says which step was unavailable,
   * in a bounded code.
   */
  const prepareMessaging = async (): Promise<{
    readonly outcome: LaneMessagingOutcome;
    readonly files: LaneMcpFiles | undefined;
  }> => {
    const serverPath =
      input.messaging?.serverPath ?? (await resolveAgentMcpServerPath().catch(() => undefined));
    if (serverPath === undefined) {
      return { outcome: { ok: false, reason: "server_unavailable" }, files: undefined };
    }

    let token: string;
    try {
      const minted = await input.lane.client.mintLaneCapability(
        input.lane.accessToken,
        lane.handoff.apiWorkspaceId,
        lane.handoff.laneId,
      );
      if (!minted.ok) {
        return { outcome: { ok: false, reason: "capability_unavailable" }, files: undefined };
      }
      token = minted.value.capability.token;
    } catch {
      // A client that throws has told us nothing about the server; the lane
      // still runs, without messaging.
      return { outcome: { ok: false, reason: "capability_unavailable" }, files: undefined };
    }

    try {
      const files = await writeLaneMcpFiles({
        token,
        apiUrl: input.lane.client.baseUrl,
        workspaceId: lane.handoff.apiWorkspaceId,
        laneId: lane.handoff.laneId,
        sessionId: lane.handoff.sessionId,
        serverPath,
      });
      return { outcome: { ok: true }, files };
    } catch {
      return { outcome: { ok: false, reason: "files_unavailable" }, files: undefined };
    }
  };

  const messaging = await prepareMessaging();

  let launch: LaneAgentLaunch;
  try {
    launch = await launchLaneAgent({
      adapter,
      handoff: lane.handoff,
      instructions: input.package.renderedInstructions,
      ...(messaging.files === undefined
        ? {}
        : { mcpServers: [laneMcpServer(messaging.files)] }),
    });
  } catch (error) {
    // Nothing is running, so nothing will end the run and clean up after it.
    if (messaging.files !== undefined) {
      await removeLaneMcpFiles(messaging.files.directory);
    }
    throw error;
  }
  if (!launch.ok) {
    // The agent never started, so the credential it would have used is removed
    // now rather than left in a temporary directory until the process ends.
    if (messaging.files !== undefined) {
      await removeLaneMcpFiles(messaging.files.directory);
    }
    return {
      ok: false,
      phase: "launch",
      message: LAUNCH_REFUSED[launch.reason],
      messaging: messaging.outcome,
    };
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
   *
   * The run's temporary directory is removed in a `finally`, so it goes when
   * the stream ends — and it goes when the stream breaks, and when a post is
   * refused. A cleanup that fails changes nothing about the run's outcome.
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
          lane.handoff.apiWorkspaceId,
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
    } finally {
      // The run ended, one way or another: the credential the agent would have
      // used is not left behind in a temporary directory.
      if (messaging.files !== undefined) {
        await removeLaneMcpFiles(messaging.files.directory);
      }
    }
    return delivered;
  })();

  return { ok: true, handoff: lane.handoff, runId, posted, messaging: messaging.outcome };
};
