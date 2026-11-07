import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Logger } from "@codehaven/contracts";

/** What a launch hands back to its caller. */
export interface LaunchedProcess {
  processId: string;
  pid: number;
  startedAt: string;
}

/** What a stop hands back to its caller. */
export interface StoppedProcess {
  processId: string;
  exitCode: number | null;
  signal: string | null;
}

/** The interactive transport exposed to a bridge-owned agent adapter. */
export interface InteractiveProcess extends LaunchedProcess {
  stdout: AsyncIterable<string>;
  writeLine: (line: string) => Promise<void>;
  /** Close the child's stdin. Closing an already-closed pipe is not an error. */
  endInput: () => Promise<void>;
  wait: () => Promise<{ exitCode: number | null; signal: string | null }>;
  stop: () => Promise<StoppedProcess>;
}

/**
 * A spawn that never started.
 *
 * The code is the bridge's own error code and never the operating system's
 * message: a path must not reach a log line or a response.
 */
export class ProcessSpawnError extends Error {
  readonly code: "not_found" | "internal";

  constructor(code: "not_found" | "internal") {
    super("the process could not be started");
    this.name = "ProcessSpawnError";
    this.code = code;
  }
}

interface TrackedProcess {
  child: ChildProcess;
  exitCode: number | null;
  signal: string | null;
  exited: boolean;
  completion: Promise<StoppedProcess>;
  complete: (result: StoppedProcess) => void;
}

/** The grace period a stopped process gets before it is killed. */
const DEFAULT_STOP_TIMEOUT_MS = 2000;

/** The launched processes, and the only way to stop them. */
export class ProcessRegistry {
  readonly #processes = new Map<string, TrackedProcess>();
  readonly #spawned = new Map<string, Promise<void>>();

  /**
   * Start `executable` with `args` inside `cwd`.
   *
   * The command is always an argument array and the shell is never used, so an
   * argument can never be interpreted as a command. The child's output is piped
   * and discarded: it reaches neither the client nor a log line.
   *
   * The child receives `env` and nothing else. Spawning without an `env` would
   * hand the child the bridge's whole environment — every credential the person
   * running the bridge has exported — so the environment is always passed
   * explicitly, even when it is empty.
   *
   * A spawn that fails has no pid, so the returned pid is 0 in that case. The
   * failure is reported through {@link ProcessRegistry.waitForSpawn}, and the
   * placeholder is never sent to a client.
   */
  launch(input: {
    executable: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
    logger: Logger;
  }): LaunchedProcess {
    const { launched } = this.#start(input, ["ignore", "pipe", "pipe"]);
    return launched;
  }

  /** Start a process with line-oriented stdin and stdout for an agent adapter. */
  launchInteractive(input: {
    executable: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
    logger: Logger;
  }): InteractiveProcess {
    const { child, launched, tracked } = this.#start(input, ["pipe", "pipe", "ignore"]);
    const stdout = child.stdout;
    const stdin = child.stdin;
    if (stdout === null || stdin === null) {
      throw new Error("the interactive process transport is unavailable");
    }
    stdout.setEncoding("utf8");
    const writeLine = (line: string): Promise<void> => {
      if (tracked.exited || stdin.destroyed || stdin.writableEnded) {
        return Promise.reject(new Error("the process is not accepting input"));
      }
      return new Promise((resolve, reject) => {
        stdin.write(`${line}\n`, "utf8", (error: Error | null | undefined) => {
          if (error === undefined || error === null) resolve();
          else reject(new Error("the process could not accept input"));
        });
      });
    };

    return {
      ...launched,
      stdout,
      writeLine,
      endInput: (): Promise<void> =>
        new Promise<void>((resolve) => {
          const settled = (): void => {
            stdin.off("error", settled);
            stdin.off("close", settled);
            resolve();
          };
          if (tracked.exited || stdin.destroyed || stdin.writableEnded) {
            settled();
            return;
          }
          // The pipe being gone is the outcome asked for, so an error or a
          // close here is never a failure and the promise never rejects.
          stdin.once("error", settled);
          stdin.once("close", settled);
          stdin.end(settled);
        }),
      wait: () => tracked.completion,
      stop: async () => {
        try {
          return await this.stop(launched.processId);
        } catch (error) {
          if (error instanceof ProcessSpawnError && error.code === "not_found") {
            return tracked.completion;
          }
          throw error;
        }
      },
    };
  }

  #start(
    input: {
      executable: string;
      args: string[];
      cwd: string;
      env: Record<string, string>;
      logger: Logger;
    },
    stdio: ["ignore" | "pipe", "pipe", "ignore" | "pipe"],
  ): { child: ChildProcess; launched: LaunchedProcess; tracked: TrackedProcess } {
    const child = spawn(input.executable, input.args, {
      cwd: input.cwd,
      shell: false,
      env: input.env,
      stdio,
    });
    if (stdio[2] === "pipe") child.stderr?.resume();
    if (stdio[2] === "pipe") child.stdout?.resume();

    const processId = randomUUID();
    let complete!: (result: StoppedProcess) => void;
    const completion = new Promise<StoppedProcess>((resolve) => {
      complete = resolve;
    });
    const tracked: TrackedProcess = {
      child,
      exitCode: null,
      signal: null,
      exited: false,
      completion,
      complete,
    };
    this.#processes.set(processId, tracked);
    child.once("close", (code, signal) => {
      tracked.exitCode = code;
      tracked.signal = signal ?? null;
      tracked.exited = true;
      tracked.complete({ processId, exitCode: code, signal: signal ?? null });
      // The child is gone: the registry does not keep it.
      this.#processes.delete(processId);
      // The spawn promise is spent once the child closed, so its record goes too.
      this.#spawned.delete(processId);
    });
    const spawned = new Promise<void>((resolve, reject) => {
      child.once("spawn", () => {
        // The outcome is known here, so the launch is logged only now.
        input.logger.info("bridge.process.launched", { processId });
        resolve();
      });
      child.once("error", (error: NodeJS.ErrnoException) => {
        reject(new ProcessSpawnError(error.code === "ENOENT" ? "not_found" : "internal"));
      });
    });
    // The failure is reported through waitForSpawn; this keeps it from
    // becoming an unhandled rejection when nobody waits for it.
    spawned.catch(() => {});
    this.#spawned.set(processId, spawned);

    return {
      child,
      tracked,
      launched: { processId, pid: child.pid ?? 0, startedAt: new Date().toISOString() },
    };
  }

  /**
   * Resolve once the child is running, and reject when the spawn itself failed.
   *
   * The spawn error arrives after `launch` returns, so a caller that answers a
   * launch request needs this to refuse a process that never ran.
   */
  waitForSpawn(processId: string): Promise<void> {
    const spawned = this.#spawned.get(processId);
    if (spawned === undefined) {
      return Promise.reject(new ProcessSpawnError("not_found"));
    }
    return spawned;
  }

  /** True when the id belongs to a process this registry started. */
  has(processId: string): boolean {
    return this.#processes.has(processId);
  }

  /**
   * Stop a tracked process: SIGTERM first, SIGKILL after the grace period.
   *
   * The result carries the exit code or the signal that ended the process. A
   * child that cannot be reaped never closes, so the stop settles on the
   * deadline with the signal it sent.
   */
  async stop(
    processId: string,
    timeoutMs: number = DEFAULT_STOP_TIMEOUT_MS,
  ): Promise<StoppedProcess> {
    const tracked = this.#processes.get(processId);
    if (tracked === undefined) {
      throw new ProcessSpawnError("not_found");
    }
    if (!tracked.exited) {
      let settled = false;
      let settle: (result: { code: number | null; signal: NodeJS.Signals | null }) => void = () => {
        // The promise executor replaces this before the promise is awaited.
      };
      const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
        (resolve) => {
          settle = (result) => {
            if (settled) return;
            settled = true;
            resolve(result);
          };
          tracked.child.once("close", (code, signal) => settle({ code, signal }));
        },
      );
      tracked.child.kill("SIGTERM");
      const timer = setTimeout(() => {
        if (settled) return;
        tracked.child.kill("SIGKILL");
        settle({ code: null, signal: "SIGKILL" });
      }, timeoutMs);
      timer.unref();
      const { code, signal } = await closed;
      clearTimeout(timer);
      tracked.exitCode = code;
      tracked.signal = signal ?? null;
      tracked.exited = true;
    }
    return { processId, exitCode: tracked.exitCode, signal: tracked.signal };
  }

  /** Stop every tracked process. */
  async terminateAll(): Promise<void> {
    await Promise.allSettled([...this.#processes.keys()].map((processId) => this.stop(processId)));
  }
}
