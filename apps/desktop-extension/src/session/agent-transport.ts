import type {
  AgentAdapter,
  AgentMcpServer,
  AgentProcess,
  AgentProcessLaunch,
  AgentProcessPort,
  AgentRun,
} from "@codehaven/agent-core";
import {
  type AgentEvent,
  type AgentLaunchResult,
  type AgentStopResult,
  type BridgeAgentEvent,
  LAUNCH_ENV_ALLOWLIST,
  type WorkspaceId,
} from "@codehaven/contracts";
import type { LaunchApprovalPresentation } from "./launch-approval.ts";
import {
  ApprovalDeniedError,
  createConfirmedProcessPort,
  type LaunchGateRefusal,
} from "./launch-gate.ts";
import type { LaneStartHandoff } from "./worktree-provisioning.ts";

/**
 * The agent transport over the bridge connection.
 *
 * The bridge owns the process — the extension never spawns one — so an adapter
 * sees exactly the surface `AgentProcessPort` promises and nothing else: a
 * launch, line-oriented stdin, line-oriented stdout and a stop. No path, token
 * or environment value crosses this seam in a frame the extension builds; the
 * declared environment is filtered here, and the bridge refuses a name that is
 * not on the closed allowlist.
 */

/** The narrow bridge surface this port needs; the real client satisfies it. */
export interface AgentTransportBridge {
  readonly launchAgent: (input: {
    workspaceId: string;
    executable: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
  }) => Promise<AgentLaunchResult>;
  readonly writeAgent: (agentId: string, line: string) => Promise<void>;
  readonly endAgentInput: (agentId: string) => Promise<void>;
  readonly stopAgent: (agentId: string) => Promise<AgentStopResult>;
  readonly onAgentEvent: (listener: (event: BridgeAgentEvent) => void) => () => void;
}

/**
 * The environment a launch may declare.
 *
 * Names only, from the closed allowlist, and only those this process actually
 * has. Nothing is inherited wholesale: a variable the allowlist does not name
 * — every credential the editor happens to hold — cannot reach the child.
 */
export const declareLaunchEnv = (
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> => {
  const declared: Record<string, string> = {};
  for (const name of LAUNCH_ENV_ALLOWLIST) {
    const value = env[name];
    if (value !== undefined) {
      declared[name] = value;
    }
  }
  return declared;
};

/**
 * An `AgentProcessPort` backed by the bridge.
 *
 * The port is deliberately one shot: an adapter may launch more than one run
 * through it, and each launch gets its own queue, its own exit promise and its
 * own listener. A connection that ends settles every pending wait with a null
 * exit, which is the only honest answer — the run may still be alive on the
 * other side, but this client can no longer hear it.
 */
export const createBridgeAgentProcessPort = (options: {
  readonly bridge: AgentTransportBridge;
  readonly workspaceId: string;
}): AgentProcessPort => ({
  launch: async (input: AgentProcessLaunch): Promise<AgentProcess> => {
    const started = await options.bridge.launchAgent({
      workspaceId: options.workspaceId,
      executable: input.executable,
      args: [...input.args],
      cwd: input.cwd,
      env: { ...input.env },
    });

    const lines: string[] = [];
    const waiters: Array<(result: IteratorResult<string>) => void> = [];
    let ended = false;
    let settled: { exitCode: number | null; signal: string | null } | undefined;
    let resolveExit:
      | ((result: { exitCode: number | null; signal: string | null }) => void)
      | undefined;
    const exit = new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => {
      resolveExit = resolve;
    });

    let unsubscribe: (() => void) | undefined;
    const detach = (): void => {
      unsubscribe?.();
      unsubscribe = undefined;
    };
    const settleExit = (result: { exitCode: number | null; signal: string | null }): void => {
      if (settled !== undefined) {
        return;
      }
      settled = result;
      resolveExit?.(result);
    };
    const endOfOutput = (): void => {
      if (ended) {
        return;
      }
      ended = true;
      for (const waiter of waiters.splice(0)) {
        waiter({ value: undefined as never, done: true });
      }
    };
    // The delimiter is part of the chunk, not decoration: `AgentProcess.stdout`
    // is a chunk stream, and a consumer such as the ACP client reassembles
    // lines itself. Yielding a bare line would leave its splitter waiting for a
    // newline that never arrives.
    const pushLine = (line: string): void => {
      const chunk = `${line}\n`;
      const waiter = waiters.shift();
      if (waiter !== undefined) {
        waiter({ value: chunk, done: false });
        return;
      }
      lines.push(chunk);
    };

    unsubscribe = options.bridge.onAgentEvent((event) => {
      if (event.agentId !== started.agentId) {
        return;
      }
      if (event.event === "agent.stdout") {
        pushLine(event.line);
        return;
      }
      settleExit({ exitCode: event.exitCode, signal: event.signal });
      endOfOutput();
      detach();
    });

    const stdout: AsyncIterable<string> = {
      [Symbol.asyncIterator]: () => ({
        next: () => {
          const line = lines.shift();
          if (line !== undefined) {
            return Promise.resolve({ value: line, done: false });
          }
          if (ended) {
            return Promise.resolve({ value: undefined as never, done: true });
          }
          return new Promise<IteratorResult<string>>((resolve) => {
            waiters.push(resolve);
          });
        },
      }),
    };

    return {
      stdout,
      writeLine: (line: string) => options.bridge.writeAgent(started.agentId, line),
      endInput: () => options.bridge.endAgentInput(started.agentId),
      wait: () => exit,
      stop: async () => {
        if (settled !== undefined) {
          return settled;
        }
        const stopped = await options.bridge.stopAgent(started.agentId);
        settleExit({ exitCode: stopped.exitCode, signal: stopped.signal });
        endOfOutput();
        detach();
        return { exitCode: stopped.exitCode, signal: stopped.signal };
      },
    };
  },
});

/** What a launch from a ready handoff produced. */
export type LaneAgentLaunch =
  | {
      readonly ok: true;
      readonly run: AgentRun;
      /** The adapter's own event stream for this run. */
      readonly events: AsyncIterable<AgentEvent>;
    }
  | Extract<Awaited<ReturnType<AgentAdapter["start"]>>, { ok: false }>
  /** The person did not approve the command, so nothing started. */
  | LaunchGateRefusal;

/**
 * The port a lane's adapter launches through.
 *
 * An adapter needs its port at construction, so whoever builds the adapter
 * builds this first — and the port is the only place that can show the command
 * before it runs. `confirm` is therefore required, not optional: a caller that
 * has not decided how a person approves cannot compile, and a refusal reaches
 * the adapter as `ApprovalDeniedError` rather than as a started run.
 *
 * The declared environment is filtered here, to the closed allowlist, and an
 * adapter's own values win within that set; the bridge still refuses a name
 * that is not on the list.
 */
export const createLaneAgentPort = (input: {
  readonly bridge: AgentTransportBridge;
  /**
   * The bridge's id for the root this lane lives in — not the tenant's.
   *
   * Every frame this port sends is addressed to the bridge, and the bridge only
   * knows the UUID it minted for its own approved root.
   */
  readonly bridgeWorkspaceId: WorkspaceId;
  /** Ask a person about the exact command before any child can start. */
  readonly confirm: (presentation: LaunchApprovalPresentation) => Promise<boolean>;
  /**
   * The host environment the declared set is read from.
   *
   * An adapter cannot know the person's `PATH` or home directory, and it must
   * not inherit this process's environment wholesale.
   */
  readonly hostEnv?: Readonly<Record<string, string | undefined>>;
}): AgentProcessPort => {
  const transport = createBridgeAgentProcessPort({
    bridge: input.bridge,
    workspaceId: input.bridgeWorkspaceId,
  });
  const declared = declareLaunchEnv(input.hostEnv ?? globalThis.process.env);
  return createConfirmedProcessPort({
    port: {
      launch: (launch) => transport.launch({ ...launch, env: { ...declared, ...launch.env } }),
    },
    confirm: input.confirm,
  }).port;
};

/**
 * Start an agent in the worktree the lane start verified.
 *
 * The cwd is the handoff's, which is the only directory the bridge both created
 * and confirmed; it never falls back to the shared checkout. The instructions
 * are supplied by the caller because ADR-0006 says an adapter is told rendered
 * instructions, never the agent-start package.
 *
 * The adapter arrives built, over the port its caller made: the run has already
 * asked it what it can do, because that declaration travels in the join. A
 * refusal is a decision, not a failure of the run — nothing started.
 *
 * THE MCP SERVERS TRAVEL WITH THE START
 *
 * The messaging servers the provider is asked to start are part of the start
 * input, not an afterthought: a provider that cannot honour them refuses the
 * whole start with `unsupported_capability` rather than dropping them and
 * carrying on. They are omitted entirely when there are none, so an adapter
 * that never heard of them is never asked about them.
 */
export const launchLaneAgent = async (input: {
  readonly adapter: AgentAdapter;
  readonly handoff: LaneStartHandoff;
  readonly instructions: string;
  /** The messaging servers the provider is asked to start for this run. */
  readonly mcpServers?: readonly AgentMcpServer[];
}): Promise<LaneAgentLaunch> => {
  let started: Awaited<ReturnType<AgentAdapter["start"]>>;
  try {
    started = await input.adapter.start({
      laneId: input.handoff.laneId,
      workspaceRoot: input.handoff.cwd,
      instructions: input.instructions,
      ...(input.mcpServers === undefined ? {} : { mcpServers: input.mcpServers }),
    });
  } catch (error) {
    // A refusal is a decision, not a failure of the run: no process started.
    if (error instanceof ApprovalDeniedError) {
      return { ok: false, reason: "approval_denied" };
    }
    throw error;
  }
  if (!started.ok) {
    return started;
  }
  return { ok: true, run: started.value, events: input.adapter.events(started.value) };
};
