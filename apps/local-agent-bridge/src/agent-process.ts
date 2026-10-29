import type { Logger } from "@codehaven/contracts";
import type { ProcessRegistry } from "./process-registry.ts";

/** The complete launch description accepted by the provider-neutral port. */
export type AgentProcessLaunch = {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
};

/** The interactive line-oriented process surface used by an agent adapter. */
export type AgentProcess = {
  readonly stdout: AsyncIterable<string>;
  readonly writeLine: (line: string) => Promise<void>;
  /** Close the child's stdin; closing an already-closed pipe is not an error. */
  readonly endInput: () => Promise<void>;
  readonly wait: () => Promise<{
    readonly exitCode: number | null;
    readonly signal: string | null;
  }>;
  readonly stop: () => Promise<{
    readonly exitCode: number | null;
    readonly signal: string | null;
  }>;
};

/** A bridge-owned implementation of the provider-neutral process port. */
export type AgentProcessPort = {
  readonly launch: (input: AgentProcessLaunch) => Promise<AgentProcess>;
};

/** Construct an interactive process port backed by the bridge registry. */
export const createAgentProcessPort = (options: {
  readonly registry: ProcessRegistry;
  readonly logger: Logger;
}): AgentProcessPort => ({
  launch: async (input) => {
    const launched = options.registry.launchInteractive({
      executable: input.executable,
      args: [...input.args],
      cwd: input.cwd,
      env: { ...input.env },
      logger: options.logger,
    });
    await options.registry.waitForSpawn(launched.processId);
    return {
      stdout: launched.stdout,
      writeLine: launched.writeLine,
      endInput: launched.endInput,
      wait: async () => {
        const result = await launched.wait();
        return { exitCode: result.exitCode, signal: result.signal };
      },
      stop: async () => {
        const result = await launched.stop();
        return { exitCode: result.exitCode, signal: result.signal };
      },
    };
  },
});
