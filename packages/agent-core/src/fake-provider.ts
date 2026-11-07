import type {
  AgentCapabilities,
  AgentCapabilityManifest,
  AgentEvent,
  AgentState,
  ProviderId,
} from "@codehaven/contracts";
import {
  type AgentAdapter,
  type AgentDetection,
  type AgentMessage,
  type AgentRun,
  type AgentStartInput,
  eventAllowedBy,
  REQUIRED_CAPABILITY,
} from "./adapter.ts";

/**
 * The deterministic fake provider — CP5.3.
 *
 * WHY IT IS A SCRIPT AND NOT A PROCESS
 *
 * Every real adapter is a wrapper around a process or a server, and both are
 * hard to make repeatable: a test that waits on a model is a test that fails
 * for reasons nobody can name. The fake is the opposite: a list of steps, no
 * timers and no randomness. The same script and the same clock produce the same
 * events, which is what makes it usable as a CI lane and as the conformance
 * fixture for the contract.
 *
 * WHY THE SCRIPT RUNS AHEAD OF THE CONSUMER
 *
 * A provider does not wait for someone to ask what happened: it emits
 * `approval_waiting` and then waits for a decision that does not come from the
 * stream's consumer. So the fake drives its script into a buffer as fast as it
 * can, parks at a pause, and lets a consumer drain what has arrived. A
 * pull-only stream would have made "the provider is waiting for an approval"
 * expressible only while someone was asking for the next event — which is not
 * what waiting means.
 *
 * WHAT IT IS FOR
 *
 * The roadmap's ten scenarios — progress, approval, file changes, completion,
 * failure, hang, duplicates, crash, cancel, resume — are fixtures, not features:
 * each one exists so the code that consumes agent events can be written against
 * something that behaves the same way twice. The fake is also the contract's
 * test bench: a manifest that denies a capability is proven to refuse, not
 * simulate, because the fake is what refuses.
 */

/** One scripted step. */
export type FakeStep =
  /** Emit one normalized event. `at` overrides the clock (a re-delivered event keeps its instant). */
  | {
      readonly kind: "emit";
      readonly type: AgentEvent["type"];
      readonly state: AgentState;
      readonly detail?: string;
      readonly changedPaths?: readonly string[];
      readonly browserActivity?: "started" | "finished";
      readonly at?: string;
    }
  /** Pause until an approval message for `approvalId` arrives. */
  | { readonly kind: "awaitApproval"; readonly approvalId: string }
  /** Pause until the test releases `gateId` (the "hang" fixture). */
  | { readonly kind: "awaitGate"; readonly gateId: string }
  /** End the stream normally, without a finish event (a resumable session). */
  | { readonly kind: "end" }
  /** Die: emit `session_error` and end without `session_finished`. */
  | { readonly kind: "crash"; readonly detail: string };

/** A script, and the manifest the fake presents while running it. */
export type FakeScript = {
  readonly steps: readonly FakeStep[];
  /** Overrides on top of "everything is supported". */
  readonly capabilities?: Partial<AgentCapabilities>;
  readonly providerId?: ProviderId;
  readonly version?: string;
  /** Whether `detect` reports the provider as installed. */
  readonly available?: boolean;
};

/** What the test can do to a run in progress. */
export type FakeControl = {
  /** Release a gate the script is waiting on. */
  release(gateId: string): void;
  /** The ids some run is waiting on right now. */
  waiting(): readonly string[];
  /** The messages `send` delivered to a run, in order. */
  messages(runId: string): readonly AgentMessage[];
  /** Where each run is in its script. */
  runs(): readonly { readonly runId: string; readonly index: number }[];
};

/** Everything supported, before a script narrows it. */
const ALL_CAPABILITIES: AgentCapabilities = {
  structuredEvents: true,
  approvals: true,
  cancellation: true,
  resume: true,
  hooks: true,
  modelSelection: true,
  transcriptExport: true,
  localOnly: true,
  memoryContext: true,
  structuredMemoryProposals: true,
};

/** The instant a default clock starts at, so two runs agree without injection. */
const DEFAULT_EPOCH = "2026-10-25T10:00:00.000Z";

/** A clock that advances one second per reading — deterministic, and monotonic. */
const createDeterministicClock = (): (() => Date) => {
  let ticks = 0;
  return () => {
    const value = new Date(Date.parse(DEFAULT_EPOCH) + ticks * 1000);
    ticks += 1;
    return value;
  };
};

type PendingWait =
  | {
      readonly kind: "approval";
      readonly id: string;
      readonly resolve: (decision: "approve" | "deny" | "cancelled") => void;
    }
  | { readonly kind: "gate"; readonly id: string; readonly resolve: () => void };

/** The run's events, buffered until a consumer drains them. */
type EventQueue = {
  push(event: AgentEvent): void;
  close(): void;
  readonly events: AsyncIterable<AgentEvent>;
};

const createEventQueue = (): EventQueue => {
  const buffer: AgentEvent[] = [];
  let waiting: ((result: IteratorResult<AgentEvent>) => void) | undefined;
  let closed = false;

  const settle = (result: IteratorResult<AgentEvent>): void => {
    const resolve = waiting;
    waiting = undefined;
    resolve?.(result);
  };

  return {
    push: (event) => {
      if (closed) {
        return;
      }
      if (waiting !== undefined) {
        settle({ value: event, done: false });
        return;
      }
      buffer.push(event);
    },
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      // A buffered event still reaches the consumer; `next` reports the end
      // once the buffer is empty.
      if (buffer.length === 0) {
        settle({ value: undefined, done: true });
      }
    },
    events: {
      [Symbol.asyncIterator]: () => ({
        next: (): Promise<IteratorResult<AgentEvent>> => {
          const buffered = buffer.shift();
          if (buffered !== undefined) {
            return Promise.resolve({ value: buffered, done: false });
          }
          if (closed) {
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise<IteratorResult<AgentEvent>>((resolve) => {
            waiting = resolve;
          });
        },
      }),
    },
  };
};

type RunState = {
  readonly runId: string;
  readonly steps: readonly FakeStep[];
  readonly queue: EventQueue;
  index: number;
  /** True once the run reached a terminal state — finished, failed, crashed or cancelled. */
  finished: boolean;
  stopped: boolean;
  pending: PendingWait | undefined;
  messages: AgentMessage[];
};

/** The fake adapter, and the controls a test drives it with. */
export type FakeProvider = {
  readonly adapter: AgentAdapter;
  readonly control: FakeControl;
};

/**
 * Build a fake provider over one script.
 *
 * The adapter is the contract; the control is the test's hand on it. They are
 * separate so nothing outside a test can reach into a run: the bridge will hold
 * an `AgentAdapter` and nothing else.
 */
export const createFakeAdapter = (options: {
  readonly script: FakeScript;
  readonly now?: () => Date;
}): FakeProvider => {
  const now = options.now ?? createDeterministicClock();
  const capabilities: AgentCapabilities = { ...ALL_CAPABILITIES, ...options.script.capabilities };
  const providerId = options.script.providerId ?? "generic";
  const version = options.script.version ?? "fake/1.0.0";
  const runs = new Map<string, RunState>();
  let issued = 0;

  const manifest = (): AgentCapabilityManifest => ({
    providerId,
    providerVersion: version,
    capabilities,
    detectedAt: now().toISOString(),
  });

  /** The event a step emits, with the clock or its own instant. */
  const stamp = (step: Extract<FakeStep, { kind: "emit" }>): AgentEvent => ({
    type: step.type,
    agentState: step.state,
    occurredAt: step.at ?? now().toISOString(),
    ...(step.detail === undefined ? {} : { detail: step.detail }),
    ...(step.changedPaths === undefined ? {} : { changedPaths: [...step.changedPaths] }),
    ...(step.browserActivity === undefined ? {} : { browserActivity: step.browserActivity }),
  });

  /**
   * Drive the script into the run's queue.
   *
   * The loop runs on microtasks until it parks at a pause or reaches the end.
   * `stop` and `release` resolve the pauses; the consumer never drives it.
   */
  const drive = async (state: RunState): Promise<void> => {
    try {
      while (state.index < state.steps.length) {
        if (state.stopped) {
          state.finished = true;
          state.queue.push({
            type: "session_finished",
            agentState: "cancelled",
            occurredAt: now().toISOString(),
          });
          return;
        }
        const step = state.steps[state.index];
        state.index += 1;
        if (step === undefined) {
          return;
        }
        switch (step.kind) {
          case "emit": {
            state.queue.push(stamp(step));
            if (step.type === "session_finished") {
              state.finished = true;
            }
            break;
          }
          case "awaitGate": {
            const outcome = await pause(state, { kind: "gate", id: step.gateId });
            if (outcome === "cancelled") {
              state.finished = true;
              state.queue.push({
                type: "session_finished",
                agentState: "cancelled",
                occurredAt: now().toISOString(),
              });
              return;
            }
            break;
          }
          case "awaitApproval": {
            const decision = await pause(state, { kind: "approval", id: step.approvalId });
            if (decision === "cancelled") {
              state.finished = true;
              state.queue.push({
                type: "session_finished",
                agentState: "cancelled",
                occurredAt: now().toISOString(),
              });
              return;
            }
            if (decision === "deny") {
              state.finished = true;
              state.queue.push({
                type: "session_finished",
                agentState: "blocked",
                occurredAt: now().toISOString(),
                detail: "the approval was denied",
              });
              return;
            }
            break;
          }
          case "end": {
            return;
          }
          case "crash": {
            state.finished = true;
            state.queue.push({
              type: "session_error",
              agentState: "failed",
              occurredAt: now().toISOString(),
              detail: step.detail,
            });
            // No `session_finished`: the run died, it did not finish.
            return;
          }
        }
      }
    } finally {
      state.queue.close();
    }
  };

  /** Park the run until a decision, a release or a stop. */
  const pause = (
    state: RunState,
    wait:
      | { readonly kind: "gate"; readonly id: string }
      | { readonly kind: "approval"; readonly id: string },
  ): Promise<"approve" | "deny" | "cancelled" | "released"> =>
    new Promise((resolve) => {
      if (wait.kind === "gate") {
        state.pending = { kind: "gate", id: wait.id, resolve: () => resolve("released") };
        return;
      }
      state.pending = {
        kind: "approval",
        id: wait.id,
        resolve: (decision) => resolve(decision),
      };
    });

  return {
    adapter: {
      providerId,

      detect: async (): Promise<AgentDetection> => ({
        available: options.script.available ?? true,
        ...(options.script.version === undefined ? {} : { version: options.script.version }),
      }),

      capabilities: async () => manifest(),

      start: async (input: AgentStartInput) => {
        if ((options.script.available ?? true) === false) {
          return { ok: false, reason: "not_available" };
        }
        // The fake starts no process, so it cannot spawn an MCP server for a
        // run. It refuses rather than dropping the input and carrying on: a
        // fixture that pretends the tools exist is a fixture that lies.
        if (input.mcpServers !== undefined && input.mcpServers.length > 0) {
          return { ok: false, reason: "unsupported_capability" };
        }
        if (input.model !== undefined && !capabilities[REQUIRED_CAPABILITY.model]) {
          return { ok: false, reason: "unsupported_capability" };
        }
        if (input.resume !== undefined && !capabilities[REQUIRED_CAPABILITY.resume]) {
          return { ok: false, reason: "unsupported_capability" };
        }
        // A fixture that asks for what its own manifest denies is a bug, and a
        // silent drop would be exactly the simulation the roadmap forbids.
        if (
          options.script.steps.some(
            (step) => step.kind === "emit" && !eventAllowedBy(capabilities, step.type),
          ) ||
          (options.script.steps.some((step) => step.kind === "awaitApproval") &&
            !capabilities[REQUIRED_CAPABILITY.approval])
        ) {
          return { ok: false, reason: "invalid_input" };
        }

        // A resumed run continues where the earlier one stopped.
        let index = 0;
        if (input.resume !== undefined) {
          const previous = runs.get(input.resume.fromRunId);
          if (previous === undefined) {
            return { ok: false, reason: "unknown_run" };
          }
          index = previous.index;
        }

        issued += 1;
        const runId = `fake-run-${issued}`;
        const state: RunState = {
          runId,
          steps: options.script.steps,
          queue: createEventQueue(),
          index,
          finished: false,
          stopped: false,
          pending: undefined,
          messages: [],
        };
        runs.set(runId, state);
        // The provider runs whether or not anyone listens — that is what makes
        // an approval wait a real wait.
        void drive(state);
        return { ok: true, value: { runId } };
      },

      send: async (input) => {
        const state = runs.get(input.run.runId);
        if (state === undefined) {
          return { ok: false, reason: "unknown_run" };
        }
        if (state.finished) {
          return { ok: false, reason: "already_finished" };
        }
        if (input.message.kind === "approval" && !capabilities[REQUIRED_CAPABILITY.approval]) {
          return { ok: false, reason: "unsupported_capability" };
        }
        state.messages.push(input.message);
        if (input.message.kind === "approval") {
          const pending = state.pending;
          if (
            pending === undefined ||
            pending.kind !== "approval" ||
            pending.id !== input.message.approvalId
          ) {
            return { ok: false, reason: "invalid_input" };
          }
          state.pending = undefined;
          pending.resolve(input.message.decision);
        }
        return { ok: true, value: undefined };
      },

      stop: async (input) => {
        const state = runs.get(input.run.runId);
        if (state === undefined) {
          return { ok: false, reason: "unknown_run" };
        }
        if (state.finished) {
          return { ok: false, reason: "already_finished" };
        }
        state.stopped = true;
        const pending = state.pending;
        state.pending = undefined;
        if (pending?.kind === "gate") {
          pending.resolve();
        }
        if (pending?.kind === "approval") {
          pending.resolve("cancelled");
        }
        return {
          ok: true,
          value: { runId: state.runId, state: "cancelled", graceful: capabilities.cancellation },
        };
      },

      events: (run: AgentRun): AsyncIterable<AgentEvent> => {
        const state = runs.get(run.runId);
        if (state === undefined) {
          throw new Error(`no run "${run.runId}" was started by this adapter`);
        }
        return state.queue.events;
      },
    },

    control: {
      release: (gateId) => {
        for (const state of runs.values()) {
          const pending = state.pending;
          if (pending?.kind === "gate" && pending.id === gateId) {
            state.pending = undefined;
            pending.resolve();
          }
        }
      },
      waiting: () =>
        [...runs.values()]
          .map((state) => state.pending)
          .filter((pending): pending is PendingWait => pending !== undefined)
          .map((pending) => pending.id),
      messages: (runId) => [...(runs.get(runId)?.messages ?? [])],
      runs: () => [...runs.values()].map((state) => ({ runId: state.runId, index: state.index })),
    },
  };
};

/** One scripted event, without the clock — the fixture writes the meaning. */
const emit = (
  type: AgentEvent["type"],
  state: AgentState,
  extra: {
    readonly detail?: string;
    readonly changedPaths?: readonly string[];
    readonly browserActivity?: "started" | "finished";
    readonly at?: string;
  } = {},
): FakeStep => ({ kind: "emit", type, state, ...extra });

/**
 * The roadmap's ten scenarios, as fixtures — CP5.3.
 *
 * Each one is a script, not a scenario test: the test that consumes a fixture
 * is the scenario. They are exported so the consumers (the lane registry, the
 * shell, CI) can all drive the same ten behaviours instead of inventing their
 * own approximations.
 */
export const fakeScripts = {
  /** Two progress reports, then completion. */
  progress: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      emit("progress_summary", "running", { detail: "reading the plan" }),
      emit("progress_summary", "running", { detail: "writing the change" }),
      emit("session_finished", "completed"),
    ],
  }),

  /** Browsing is a structured fact with no tool output or URL. */
  browser: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      emit("browser_activity", "running", { browserActivity: "started" }),
      emit("progress_summary", "running"),
      emit("browser_activity", "running", { browserActivity: "finished" }),
      emit("session_finished", "completed"),
    ],
  }),

  /** Waits for a decision; approve continues, deny blocks. */
  approval: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      emit("approval_waiting", "waiting-approval", { detail: "run the tests?" }),
      { kind: "awaitApproval", approvalId: "approval-1" },
      emit("progress_summary", "running", { detail: "approved, continuing" }),
      emit("session_finished", "completed"),
    ],
  }),

  /** Reports the paths it touched, repository-relative. */
  fileChanges: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      emit("files_changed", "running", { changedPaths: ["src/a.ts", "src/b.ts"] }),
      emit("session_finished", "completed"),
    ],
  }),

  /** The minimal run: started, finished. */
  completion: (): FakeScript => ({
    steps: [emit("session_started", "running"), emit("session_finished", "completed")],
  }),

  /** The provider reports a failure, then finishes as failed. */
  failure: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      emit("session_error", "failed", { detail: "the provider reported a failure" }),
      emit("session_finished", "failed"),
    ],
  }),

  /** Goes silent until the test releases the gate. */
  hang: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      { kind: "awaitGate", gateId: "gate-1" },
      emit("progress_summary", "running", { detail: "released" }),
      emit("session_finished", "completed"),
    ],
  }),

  /** The same event twice, same instant — deduplication is the consumer's job. */
  duplicates: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      emit("progress_summary", "running", {
        detail: "step one",
        at: "2026-10-25T10:00:05.000Z",
      }),
      emit("progress_summary", "running", {
        detail: "step one",
        at: "2026-10-25T10:00:05.000Z",
      }),
      emit("session_finished", "completed"),
    ],
  }),

  /** Dies mid-run: an error, then no finish — the run did not end, it stopped existing. */
  crash: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      emit("progress_summary", "running", { detail: "about to die" }),
      { kind: "crash", detail: "the provider process exited unexpectedly" },
    ],
  }),

  /** Waits on a gate so a test can stop it mid-run. */
  cancel: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      emit("progress_summary", "running", { detail: "working" }),
      { kind: "awaitGate", gateId: "gate-1" },
      emit("session_finished", "completed"),
    ],
  }),

  /**
   * A resumable session: the run parks after "part one", and a run started with
   * `resume` continues at the step after the park.
   */
  resume: (): FakeScript => ({
    steps: [
      emit("session_started", "running"),
      emit("progress_summary", "running", { detail: "part one" }),
      { kind: "awaitGate", gateId: "resume-1" },
      emit("progress_summary", "running", { detail: "part two" }),
      emit("session_finished", "completed"),
    ],
  }),
} as const;
