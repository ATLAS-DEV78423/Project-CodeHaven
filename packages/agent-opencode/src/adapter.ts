/// <reference types="node" />

import { randomUUID } from "node:crypto";
import type {
  AgentAdapter,
  AgentDetection,
  AgentLaunch,
  AgentOutcome,
  AgentRun,
  AgentStartInput,
} from "@codehaven/agent-core";
import type { AgentCapabilities, AgentCapabilityManifest, AgentEvent } from "@codehaven/contracts";
import { AGENT_MESSAGE_MAX_TEXT } from "@codehaven/contracts";
import { mapSessionUpdate, mapStopReason } from "./acp-events.ts";
import { createAcpTransport } from "./acp-transport.ts";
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
 * - `cancellation: false` — `session/cancel` exists in ACP and was never
 *   exercised. Task 8 flips this with a test that cancels a live run.
 * - `resume: false` — `session/load` replayed a session across processes, so the
 *   behaviour exists, but the flag is the adapter's promise and Task 7 makes it
 *   one.
 * - `hooks`, `transcriptExport` — no surface for either appeared.
 * - `memoryContext`, `structuredMemoryProposals` — nothing in ACP carries the
 *   memory package, so the adapter cannot accept one.
 */
const CAPABILITIES: AgentCapabilities = {
  structuredEvents: true,
  approvals: false,
  cancellation: false,
  resume: false,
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

/** One run's event queue, and the readers parked on it. */
type RunState = {
  readonly queue: AgentEvent[];
  /** The stream is over: a reader that has drained the queue returns. */
  ended: boolean;
  /** A stop reason ended the run, so a later close is not a second ending. */
  settled: boolean;
  readonly waiters: Set<() => void>;
};

const notImplemented = (what: string): never => {
  throw new Error(`${what} is not implemented`);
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

  /** Note: the run reaches its end, and readers finish after draining it. */
  const end = (state: RunState): void => {
    state.ended = true;
    wake(state);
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

    /**
     * Launch the provider, open a session, and start the prompt.
     *
     * The order is the refusals first: oversized instructions and an absent
     * provider are both decided before anything is spawned, so a request that
     * cannot be honoured never leaves a process behind.
     */
    start: async (input: AgentStartInput): Promise<AgentOutcome<AgentRun>> => {
      if (input.instructions.length > AGENT_MESSAGE_MAX_TEXT) {
        // One prompt is one frame; it is refused rather than clipped, because
        // half of a memory package is not the package a person reviewed.
        return { ok: false, reason: "invalid_input" };
      }
      const [executable] = openCodeCandidates(options.detect);
      if (executable === undefined) {
        return { ok: false, reason: "not_available" };
      }

      let child: Awaited<ReturnType<AgentLaunch>>;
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
      const runId = randomUUID();
      const state: RunState = { queue: [], ended: false, settled: false, waiters: new Set() };
      runs.set(runId, state);

      const refuse = (): AgentOutcome<AgentRun> => {
        runs.delete(runId);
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
          // The pipe ended with no stop reason: the provider died. That is not
          // a finish, so no `session_finished` is invented for it.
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
          await transport.request("session/new", { cwd: input.workspaceRoot, mcpServers: [] }),
        );
        const id = session?.sessionId;
        sessionId = typeof id === "string" && id.length > 0 ? id : undefined;
      } catch {
        return refuse();
      }
      if (sessionId === undefined) {
        return refuse();
      }

      push(state, {
        type: "session_started",
        agentState: "running",
        occurredAt: now().toISOString(),
      });

      // The prompt is fired, not awaited: its events arrive through the
      // notification handler above, and its own answer is only the ending.
      void transport
        .request("session/prompt", {
          sessionId,
          prompt: [{ type: "text", text: input.instructions }],
        })
        .then((result) => {
          if (state.settled) {
            return;
          }
          state.settled = true;
          push(state, mapStopReason(asRecord(result)?.stopReason, now().toISOString()));
          end(state);
        })
        .catch(() => {
          // A rejected prompt means the pipe is gone; `onClose` reports it once.
        });

      return { ok: true, value: { runId } };
    },

    send: () => Promise.resolve(notImplemented("send")),
    stop: () => Promise.resolve(notImplemented("stop")),

    /**
     * The run's events, from the queue, until the run ends.
     *
     * A handle this adapter never issued is a programming error and throws, as
     * the contract requires: returning an empty stream would report a run that
     * never existed as one that quietly finished.
     */
    events(run: AgentRun): AsyncIterable<AgentEvent> {
      const state = runs.get(run.runId);
      if (state === undefined) {
        throw new Error("this adapter never issued that run");
      }
      return {
        async *[Symbol.asyncIterator]() {
          let index = 0;
          while (true) {
            while (index < state.queue.length) {
              const event = state.queue[index];
              index += 1;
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
