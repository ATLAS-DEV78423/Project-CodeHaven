/// <reference types="node" />

import { randomUUID } from "node:crypto";
import type {
  AgentAdapter,
  AgentDetection,
  AgentLaunch,
  AgentOutcome,
  AgentRun,
  AgentSendInput,
  AgentStartInput,
  AgentStopInput,
  AgentStopResult,
  LaunchedAgentProcess,
} from "@codehaven/agent-core";
import type { AgentCapabilities, AgentCapabilityManifest, AgentEvent } from "@codehaven/contracts";
import { AGENT_MESSAGE_MAX_TEXT, agentMessageSchema } from "@codehaven/contracts";
import { mapSessionUpdate, mapStopReason } from "./acp-events.ts";
import { type AcpTransport, createAcpTransport } from "./acp-transport.ts";
import { type DetectOptions, detectOpenCode, openCodeCandidates } from "./detect.ts";

/**
 * OpenCode, behind the frozen adapter contract — CP5.5.
 *
 * The manifest below is the adapter's claim about itself, and it is derived from
 * what `docs/compatibility/opencode-acp.md` observed in a real probe, not from
 * the provider's documentation. A flag flips to `true` only in the task whose
 * test proves the behaviour, because a manifest that overstates is how a surface
 * comes to offer an approval the provider never asks for.
 */

export type OpenCodeAdapterOptions = {
  /** How a process is started. Injected: this package never spawns one itself. */
  readonly launch: AgentLaunch;
  /** Where to look for the binary, so detection is testable off a real machine. */
  readonly detect?: DetectOptions;
  /** The clock, so a manifest's timestamp is deterministic in a test. */
  readonly now?: () => Date;
};

/**
 * What this adapter can do, and the evidence for each flag.
 *
 * - `structuredEvents` — six `session/update` kinds were observed, with a typed
 *   `tool_call` carrying `locations` and `rawInput`.
 * - `modelSelection` — the handshake's `configOptions` carries a `model` select.
 * - `approvals: false` — a `shell` tool ran with no `session/request_permission`.
 *   Nothing was asked, so nothing may be offered.
 * - `cancellation: true` — the adapter sends `session/cancel` and honours the
 *   answer, and kills a provider that ignores it. What this does *not* prove is
 *   that OpenCode 2.0.32 cancels: that needs a real provider through the bridge.
 * - `resume: true` — a start with `resume` reopens the earlier session through
 *   `session/load`, which the probe watched replay a session across processes.
 * - `hooks`, `transcriptExport` — no surface for either appeared.
 * - `memoryContext`, `structuredMemoryProposals` — nothing in ACP carries the
 *   memory package, so the adapter cannot accept one.
 */
const CAPABILITIES: AgentCapabilities = {
  structuredEvents: true,
  approvals: false,
  cancellation: true,
  resume: true,
  hooks: false,
  modelSelection: true,
  transcriptExport: false,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
};

/** What the version is until a handshake reports one: a path is never a version. */
const NO_VERSION = "not-detected";

/** ACP's own arguments for speaking its protocol over stdio. */
const ACP_ARGS = ["acp"] as const;

/**
 * How long a cancelled run is given to answer before it is killed.
 *
 * The run is already over as far as a person is concerned when they press stop,
 * so the wait is short and bounded rather than open-ended.
 */
const CANCEL_DEADLINE_MS = 2_000;

/**
 * What the client says it can do in `initialize`.
 *
 * Read and write text files and a terminal, which is what OpenCode's handshake
 * offers to use. It is declared so the provider does not have to guess, and it
 * grants nothing the bridge did not already grant: the agent runs as a process
 * the bridge launched, with the environment the bridge named.
 */
const CLIENT_CAPABILITIES = {
  fs: { readTextFile: true, writeTextFile: true },
  terminal: true,
} as const;

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** One run: its process, its conversation, and the events a reader pulls. */
type RunState = {
  readonly transport: AcpTransport;
  readonly child: LaunchedAgentProcess;
  /** The provider's session. Empty until the session is opened. */
  sessionId: string;
  /** Events not yet taken by a reader. Consumed, so a reader never sees a replay. */
  readonly queue: AgentEvent[];
  /** The stream is over: a reader that has drained the queue returns. */
  ended: boolean;
  /** A stop reason or a cancellation ended the run, so a close is not a second ending. */
  settled: boolean;
  /** Readers parked for the next event, and `stop` parked for the ending. */
  readonly waiters: Set<() => void>;
};

export const createOpenCodeAdapter = (options: OpenCodeAdapterOptions): AgentAdapter => {
  const now = options.now ?? (() => new Date());
  const runs = new Map<string, RunState>();
  let providerVersion = NO_VERSION;

  const wake = (state: RunState): void => {
    for (const waiter of state.waiters) {
      waiter();
    }
    state.waiters.clear();
  };

  const push = (state: RunState, event: AgentEvent): void => {
    state.queue.push(event);
    wake(state);
  };

  /** The run reaches its end; readers finish after draining what is left. */
  const end = (state: RunState): void => {
    state.ended = true;
    wake(state);
  };

  /**
   * Note the ending, with the event that says how it ended.
   *
   * Idempotent: a stop reason, a cancellation and a close can all race, and the
   * first one to arrive is the one that happened.
   */
  const settle = (state: RunState, event: AgentEvent): void => {
    if (state.settled) {
      return;
    }
    state.settled = true;
    push(state, event);
    end(state);
  };

  /** Reopen a run for another turn, as `send` and `resume` do. */
  const reopen = (state: RunState): void => {
    state.settled = false;
    state.ended = false;
  };

  /** Send the instructions as the current turn's prompt, and settle on its answer. */
  const firePrompt = (state: RunState, text: string): void => {
    // Fired, not awaited: the events arrive through the notification handler,
    // and the answer itself is only the ending.
    void state.transport
      .request("session/prompt", {
        sessionId: state.sessionId,
        prompt: [{ type: "text", text }],
      })
      .then((result) => {
        settle(
          state,
          mapStopReason(asRecord(result)?.stopReason, now().toISOString()),
        );
      })
      .catch(() => {
        // A rejected prompt means the pipe is gone; `onClose` reports that once.
      });
  };

  /** Park until the run ends, or the deadline passes. True when it ended. */
  const waitForEnd = (state: RunState, deadlineMs: number): Promise<boolean> =>
    new Promise((resolve) => {
      if (state.ended) {
        resolve(true);
        return;
      }
      let done = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settleWait = (ended: boolean): void => {
        if (done) {
          return;
        }
        done = true;
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        state.waiters.delete(wakeOnce);
        resolve(ended);
      };
      const wakeOnce = (): void => settleWait(true);
      timer = setTimeout(() => settleWait(false), deadlineMs);
      state.waiters.add(wakeOnce);
    });

  /**
   * Launch the provider, open a session, and start the prompt.
   *
   * The refusals come first: oversized instructions and an absent provider are
   * both decided before anything is spawned, so a request that cannot be
   * honoured never leaves a process behind.
   */
  const start = async (input: AgentStartInput): Promise<AgentOutcome<AgentRun>> => {
    if (input.instructions.length > AGENT_MESSAGE_MAX_TEXT) {
      // One prompt is one frame; it is refused rather than clipped, because
      // half of a memory package is not the package a person reviewed.
      return { ok: false, reason: "invalid_input" };
    }

    // A resume continues an earlier run: same handle, same provider session,
    // reopened through the interface the probe watched replay one.
    const prior = input.resume === undefined ? undefined : runs.get(input.resume.fromRunId);
    if (input.resume !== undefined && prior === undefined) {
      return { ok: false, reason: "unknown_run" };
    }

    const [executable] = openCodeCandidates(options.detect);
    if (executable === undefined) {
      return { ok: false, reason: "not_available" };
    }

    // The resumed turn replaces the process that was holding the session; it
    // does not run beside it.
    prior?.child.kill();

    let child: LaunchedAgentProcess;
    try {
      child = await options.launch({
        executable,
        args: [...ACP_ARGS],
        cwd: input.workspaceRoot,
        // ACP needs no environment of its own, and the launcher supplies the
        // allowlist. An adapter that merged the parent environment would be
        // granting itself what the bridge withholds.
        env: {},
      });
    } catch {
      return { ok: false, reason: "not_available" };
    }

    const transport = createAcpTransport({ input: child.input, output: child.output });
    const state: RunState = {
      transport,
      child,
      sessionId: "",
      queue: [],
      ended: false,
      settled: false,
      waiters: new Set(),
    };

    const refuse = (): AgentOutcome<AgentRun> => {
      transport.close();
      child.kill();
      return { ok: false, reason: "not_available" };
    };

    // A request the manifest denies can only be refused, and it is refused in
    // the provider's own vocabulary so the provider does not wait on us.
    transport.onRequest((request) => {
      if (request.method !== "session/request_permission") {
        transport.respondError(request.id, -32601, "method not supported");
        return;
      }
      transport.respond(request.id, { outcome: { outcome: "cancelled" } });
      push(state, {
        type: "session_error",
        agentState: "running",
        occurredAt: now().toISOString(),
        detail: "the provider asked for permission it declared it cannot request",
      });
    });

    transport.onNotification((notification) => {
      if (notification.method !== "session/update") {
        return;
      }
      const update = asRecord(notification.params)?.update;
      const event = mapSessionUpdate(update, now().toISOString(), {
        // The root the adapter already holds is what makes an absolute path
        // placeable inside the workspace.
        root: input.workspaceRoot,
      });
      if (event !== undefined) {
        push(state, event);
      }
    });

    transport.onClose(() => {
      if (!state.settled) {
        // The pipe ended with no stop reason: the provider died. That is not a
        // finish, so no `session_finished` is invented for it.
        push(state, {
          type: "session_error",
          agentState: "failed",
          occurredAt: now().toISOString(),
          detail: "the provider connection ended without finishing",
        });
      }
      end(state);
    });

    let handshake: Record<string, unknown> | undefined;
    try {
      handshake = asRecord(
        await transport.request("initialize", {
          protocolVersion: 1,
          clientCapabilities: CLIENT_CAPABILITIES,
        }),
      );
    } catch {
      return refuse();
    }
    const version = asRecord(handshake?.agentInfo)?.version;
    if (typeof version === "string" && version.length > 0) {
      providerVersion = version;
    }

    let sessionId: string | undefined;
    try {
      const session = asRecord(
        await transport.request(
          prior === undefined ? "session/new" : "session/load",
          prior === undefined
            ? { cwd: input.workspaceRoot, mcpServers: [] }
            : { sessionId: prior.sessionId, cwd: input.workspaceRoot, mcpServers: [] },
        ),
      );
      const id = session?.sessionId;
      sessionId = typeof id === "string" && id.length > 0 ? id : undefined;
    } catch {
      return refuse();
    }
    if (sessionId === undefined) {
      return refuse();
    }
    state.sessionId = sessionId;

    const runId = input.resume?.fromRunId ?? randomUUID();
    runs.set(runId, state);

    if (prior === undefined) {
      // A resumed run is the same logical run, so it does not start twice.
      push(state, {
        type: "session_started",
        agentState: "running",
        occurredAt: now().toISOString(),
      });
    }
    firePrompt(state, input.instructions);

    return { ok: true, value: { runId } };
  };

  return {
    providerId: "opencode",

    detect: async (): Promise<AgentDetection> => detectOpenCode(options.detect),

    capabilities: async (): Promise<AgentCapabilityManifest> => ({
      providerId: "opencode",
      providerVersion,
      capabilities: CAPABILITIES,
      detectedAt: now().toISOString(),
    }),

    start,

    /**
     * One more turn in the same session.
     *
     * An approval is refused by consulting the manifest rather than by writing
     * the answer down: if `approvals` ever becomes true, this cannot silently
     * keep refusing.
     */
    send: async (input: AgentSendInput): Promise<AgentOutcome<void>> => {
      const state = runs.get(input.run.runId);
      if (state === undefined) {
        return { ok: false, reason: "unknown_run" };
      }
      if (!agentMessageSchema.safeParse(input.message).success) {
        return { ok: false, reason: "invalid_input" };
      }
      if (input.message.kind === "approval" && !CAPABILITIES.approvals) {
        return { ok: false, reason: "unsupported_capability" };
      }
      if (input.message.kind === "text") {
        reopen(state);
        firePrompt(state, input.message.text);
      }
      return { ok: true, value: undefined };
    },

    /**
     * Ask the provider to cancel, and kill it if it does not.
     *
     * A graceful ending is the provider agreeing; a kill is the adapter
     * deciding. Both are `cancelled`, and `graceful` is how a surface tells
     * them apart without pretending the provider cooperated.
     */
    stop: async (input: AgentStopInput): Promise<AgentOutcome<AgentStopResult>> => {
      const state = runs.get(input.run.runId);
      if (state === undefined) {
        return { ok: false, reason: "unknown_run" };
      }
      if (state.settled || state.ended) {
        return { ok: false, reason: "already_finished" };
      }

      try {
        state.transport.notify("session/cancel", { sessionId: state.sessionId });
      } catch {
        // The pipe is already gone, so the kill below is what ends it.
      }
      const agreed = await waitForEnd(state, CANCEL_DEADLINE_MS);
      if (!agreed) {
        state.settled = true;
        state.child.kill();
        push(state, {
          type: "session_finished",
          agentState: "cancelled",
          occurredAt: now().toISOString(),
        });
        end(state);
      }
      return {
        ok: true,
        value: { runId: input.run.runId, state: "cancelled", graceful: agreed },
      };
    },

    /**
     * The run's events, from the queue, until the run ends.
     *
     * A handle this adapter never issued is a programming error and throws, as
     * the contract requires: returning an empty stream would report a run that
     * never existed as one that quietly finished.
     *
     * The queue is consumed rather than indexed, so a reader that comes back
     * after a turn ends sees the next turn's events and not a replay of the
     * first. The bridge pumps one reader per run, which is what keeps that
     * unambiguous.
     */
    events(run: AgentRun): AsyncIterable<AgentEvent> {
      const state = runs.get(run.runId);
      if (state === undefined) {
        throw new Error("this adapter never issued that run");
      }
      return {
        async *[Symbol.asyncIterator]() {
          while (true) {
            while (state.queue.length > 0) {
              const event = state.queue.shift();
              if (event !== undefined) {
                yield event;
              }
            }
            if (state.ended) {
              return;
            }
            await new Promise<void>((resolve) => {
              state.waiters.add(resolve);
            });
          }
        },
      };
    },
  };
};
