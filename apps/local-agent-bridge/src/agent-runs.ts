import { randomUUID } from "node:crypto";
import type {
  AgentAdapter,
  AgentDetection,
  AgentLaunch,
  AgentMessage,
  AgentOutcome,
  AgentRun,
  AgentStopResult,
} from "@codehaven/agent-core";
import {
  AGENT_EVENT_BUFFER_MAX,
  type AgentEvent,
  agentEventSchema,
  type LaneId,
  type Logger,
  type ProviderId,
} from "@codehaven/contracts";

/**
 * The most events one run keeps.
 *
 * A polling reader applies no backpressure: the provider runs whether or not
 * anyone polls. Without a bound, a run whose consumer disappeared would grow
 * this process's memory for as long as the provider kept talking. A run that
 * overflows is ENDED, not accumulated (ADR-0008).
 *
 * The number is the contract's, not this file's: the poll result may carry at
 * most this many events, and a buffer larger than the wire can carry would make
 * a legal run produce an illegal answer.
 */
export { AGENT_EVENT_BUFFER_MAX };

/**
 * The most finished runs one bridge keeps.
 *
 * Only finished runs are ever evicted, so a running run can never be dropped
 * from under its poller. A poll for an evicted run is `undefined` — the same
 * answer as a run this bridge never had, which is the cost of a bounded
 * memory and is recorded in the lane's evidence bundle.
 */
export const AGENT_RUNS_MAX = 64;

/** One event in a run's buffer, with the run's own position for it. */
export type AgentEventRecord = {
  readonly sequence: number;
  readonly event: AgentEvent;
};

/** What a poll answers: everything after the cursor, and whether the run ended. */
export type AgentPollResult = {
  readonly events: readonly AgentEventRecord[];
  readonly finished: boolean;
};

/** What an adapter is built with. The adapter never launches anything itself. */
export type AgentHostTools = {
  readonly launch: AgentLaunch;
  readonly logger: Logger;
};

/** One provider the bridge can host, as a factory rather than an import. */
export type AgentAdapterFactory = {
  readonly providerId: ProviderId;
  readonly create: (tools: AgentHostTools) => AgentAdapter;
};

/** A start request, already resolved to an approved workspace root. */
export type AgentStartRequest = {
  readonly providerId: ProviderId;
  readonly laneId: LaneId;
  readonly workspaceRoot: string;
  readonly instructions: string;
  readonly model?: string;
  readonly resume?: { readonly fromRunId: string };
};

export type AgentRuns = {
  readonly detect: (providerId: ProviderId) => Promise<AgentDetection>;
  readonly start: (input: AgentStartRequest) => Promise<AgentOutcome<{ readonly runId: string }>>;
  /** `undefined` when this bridge has no such run, running or finished. */
  readonly poll: (input: {
    readonly runId: string;
    readonly afterSequence: number;
  }) => AgentPollResult | undefined;
  readonly send: (input: {
    readonly runId: string;
    readonly message: AgentMessage;
  }) => Promise<AgentOutcome<void>>;
  readonly stop: (input: { readonly runId: string }) => Promise<AgentOutcome<AgentStopResult>>;
  readonly terminateAll: () => Promise<void>;
};

type RunRecord = {
  readonly runId: string;
  readonly adapter: AgentAdapter;
  readonly handle: AgentRun;
  readonly events: AgentEventRecord[];
  finished: boolean;
};

export type AgentRunsOptions = {
  readonly adapters: readonly AgentAdapterFactory[];
  readonly host: AgentHostTools;
  readonly logger: Logger;
  /** Overridable for tests; the production value is {@link AGENT_EVENT_BUFFER_MAX}. */
  readonly bufferMax?: number;
  /** Overridable for tests; the production value is {@link AGENT_RUNS_MAX}. */
  readonly runsMax?: number;
};

const NOT_AVAILABLE: AgentOutcome<never> = { ok: false, reason: "not_available" };

/**
 * The bridge's agent runs: adapters by provider, and a bounded event buffer per
 * run with a cursor over it.
 *
 * The sequence in {@link AgentEventRecord} is the RUN's, allocated here, from 1.
 * It is not the session sequence of ADR-0004: one orders a run's events for a
 * reader, the other orders a session's log for replay, and confusing them would
 * make the coordination engine refuse its own next event.
 */
export const createAgentRuns = (options: AgentRunsOptions): AgentRuns => {
  const bufferMax = options.bufferMax ?? AGENT_EVENT_BUFFER_MAX;
  const runsMax = options.runsMax ?? AGENT_RUNS_MAX;
  const factories = new Map(options.adapters.map((factory) => [factory.providerId, factory]));
  const adapters = new Map<ProviderId, AgentAdapter>();
  const runs = new Map<string, RunRecord>();

  const adapterFor = (providerId: ProviderId): AgentAdapter | undefined => {
    const cached = adapters.get(providerId);
    if (cached !== undefined) {
      return cached;
    }
    const factory = factories.get(providerId);
    if (factory === undefined) {
      return undefined;
    }
    const created = factory.create(options.host);
    adapters.set(providerId, created);
    return created;
  };

  const terminal = (detail: string): AgentEvent => ({
    type: "session_error",
    agentState: "failed",
    occurredAt: new Date().toISOString(),
    detail,
  });

  /** End a run with an error, keeping the buffer inside its bound. */
  const endWithError = (run: RunRecord, detail: string): void => {
    if (run.events.length < bufferMax) {
      run.events.push({ sequence: run.events.length + 1, event: terminal(detail) });
    }
    run.finished = true;
  };

  /**
   * Read the adapter's stream into the buffer until it ends, overflows, or
   * fails.
   *
   * Never rejects: a run is ended, and the reason is an event a reader can see.
   * The error's own message is not carried — a provider's text is not ours.
   */
  const pump = async (run: RunRecord): Promise<void> => {
    try {
      for await (const candidate of run.adapter.events(run.handle)) {
        const parsed = agentEventSchema.safeParse(candidate);
        if (!parsed.success) {
          // An event the contract refuses is a lost event, not a warning: the
          // run ends rather than continuing with a hole in its history.
          endWithError(run, "the provider emitted an event that is not valid");
          return;
        }
        // One slot is reserved for the ending, so the buffer stays inside its
        // bound AND the overflow is visible to a reader.
        if (run.events.length >= bufferMax - 1) {
          endWithError(run, "the event buffer overflowed");
          return;
        }
        run.events.push({ sequence: run.events.length + 1, event: parsed.data });
      }
      run.finished = true;
    } catch {
      endWithError(run, "the provider's event stream failed");
    }
  };

  /** Drop the oldest finished runs until the count fits. Never a running one. */
  const evictFinished = (): void => {
    for (const run of [...runs.values()]) {
      if (runs.size <= runsMax) {
        return;
      }
      if (run.finished) {
        runs.delete(run.runId);
      }
    }
  };

  const detect = async (providerId: ProviderId): Promise<AgentDetection> => {
    const adapter = adapterFor(providerId);
    if (adapter === undefined) {
      return { available: false };
    }
    return adapter.detect();
  };

  const start = async (
    input: AgentStartRequest,
  ): Promise<AgentOutcome<{ readonly runId: string }>> => {
    const adapter = adapterFor(input.providerId);
    if (adapter === undefined) {
      return NOT_AVAILABLE;
    }
    const started = await adapter.start({
      laneId: input.laneId,
      workspaceRoot: input.workspaceRoot,
      instructions: input.instructions,
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.resume === undefined ? {} : { resume: input.resume }),
    });
    if (!started.ok) {
      return started;
    }
    const runId = randomUUID();
    const run: RunRecord = {
      runId,
      adapter,
      handle: started.value,
      events: [],
      finished: false,
    };
    runs.set(runId, run);
    evictFinished();
    // Not awaited: `start` returns as soon as the adapter accepted the run,
    // and a poll reads whatever has arrived by then.
    void pump(run);
    return { ok: true, value: { runId } };
  };

  const poll = (input: {
    readonly runId: string;
    readonly afterSequence: number;
  }): AgentPollResult | undefined => {
    const run = runs.get(input.runId);
    if (run === undefined) {
      return undefined;
    }
    return {
      events: run.events.filter((record) => record.sequence > input.afterSequence),
      finished: run.finished,
    };
  };

  const send = async (input: {
    readonly runId: string;
    readonly message: AgentMessage;
  }): Promise<AgentOutcome<void>> => {
    const run = runs.get(input.runId);
    if (run === undefined) {
      return { ok: false, reason: "unknown_run" };
    }
    return run.adapter.send({ run: run.handle, message: input.message });
  };

  const stop = async (input: {
    readonly runId: string;
  }): Promise<AgentOutcome<AgentStopResult>> => {
    const run = runs.get(input.runId);
    if (run === undefined) {
      return { ok: false, reason: "unknown_run" };
    }
    const stopped = await run.adapter.stop({ run: run.handle });
    if (!stopped.ok) {
      return stopped;
    }
    // The adapter answers with ITS handle, because that is all it was given.
    // A caller of this registry knows the run by the bridge's id, so the two
    // must not be confused: the id in the answer is the one that was asked for.
    return { ok: true, value: { ...stopped.value, runId: input.runId } };
  };

  const terminateAll = async (): Promise<void> => {
    const running = [...runs.values()].filter((run) => !run.finished);
    // The bridge is closing: a refusal here has nowhere to go, and a run that
    // cannot be stopped has already been killed with the bridge's children.
    await Promise.allSettled(running.map((run) => run.adapter.stop({ run: run.handle })));
    options.logger.info("bridge.agents.terminated", { count: running.length });
  };

  return { detect, start, poll, send, stop, terminateAll };
};
