import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Logger } from "@codehaven/contracts";

/** What a launch hands back to its caller. */
export interface LaunchedProcess {
  processId: string;
  pid: number;
  startedAt: string;
}

/**
 * A child whose stdin and stdout are kept, for a conversation.
 *
 * Everything else about it is the one-shot launch: the argument array, the
 * declared environment, the cwd, and the registry entry that makes `stop` able
 * to end it.
 */
export interface InteractiveProcess {
  readonly processId: string;
  readonly pid: number;
  readonly startedAt: string;
  readonly stdin: NodeJS.WritableStream;
  readonly stdout: NodeJS.ReadableStream;
  /**
   * Settles when the child closes.
   *
   * A child that never spawned settles with `{ code: null, signal: null }`
   * rather than leaving a reader waiting for an exit that will not come; the
   * failure itself is reported by {@link ProcessRegistry.waitForSpawn}.
   */
  readonly exited: Promise<{ readonly code: number | null; readonly signal: string | null }>;
  /** SIGTERM. {@link ProcessRegistry.stop} is the two-signal path. */
  readonly kill: () => void;
}

/** What a stop hands back to its caller. */
export interface StoppedProcess {
  processId: string;
  exitCode: number | null;
  signal: string | null;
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

/** How a child's stdio is kept. The rest of the launch is identical. */
type StdioMode = "discard" | "interactive";

interface TrackedProcess {
  child: ChildProcess;
  exitCode: number | null;
  signal: string | null;
  exited: boolean;
}

interface SpawnInput {
  executable: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  logger: Logger;
}

interface Spawned {
  launched: LaunchedProcess;
  child: ChildProcess;
  exited: Promise<{ readonly code: number | null; readonly signal: string | null }>;
}

/** The grace period a stopped process gets before it is killed. */
const DEFAULT_STOP_TIMEOUT_MS = 2000;

/** The launched processes, and the only way to stop them. */
export class ProcessRegistry {
  readonly #processes = new Map<string, TrackedProcess>();
  readonly #spawned = new Map<string, Promise<void>>();

  /**
   * Start `executable` with `args` inside `cwd`, keeping the streams `mode`
   * says to keep.
   *
   * The command is always an argument array and the shell is never used, so an
   * argument can never be interpreted as a command. Stderr is always drained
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
  #spawnTracked(input: SpawnInput, mode: StdioMode): Spawned {
    const child = spawn(input.executable, input.args, {
      cwd: input.cwd,
      shell: false,
      env: input.env,
      stdio: mode === "interactive" ? ["pipe", "pipe", "pipe"] : ["ignore", "pipe", "pipe"],
    });
    // Discard mode: nobody reads the output, so it is drained and thrown away.
    // Interactive mode keeps stdout for the adapter, and stderr is still
    // drained here — a provider's diagnostics are not ours to keep.
    if (mode === "discard") {
      child.stdout?.resume();
    }
    child.stderr?.resume();

    const processId = randomUUID();
    const tracked: TrackedProcess = { child, exitCode: null, signal: null, exited: false };
    this.#processes.set(processId, tracked);

    let settleExited: (value: { code: number | null; signal: string | null }) => void = () => {
      // The promise executor replaces this before the promise is awaited.
    };
    const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
      settleExited = resolve;
    });
    // A spawn failure emits `error` and then may emit `close` with a synthetic
    // code. The failure is the fact, so the close handler must not overwrite it.
    let spawnFailed = false;

    child.once("close", (code, signal) => {
      tracked.exitCode = code;
      tracked.signal = signal ?? null;
      tracked.exited = true;
      // The child is gone: the registry does not keep it.
      this.#processes.delete(processId);
      settleExited(spawnFailed ? { code: null, signal: null } : { code, signal: signal ?? null });
    });
    const spawned = new Promise<void>((resolve, reject) => {
      child.once("spawn", () => {
        // The outcome is known here, so the launch is logged only now.
        input.logger.info("bridge.process.launched", { processId });
        resolve();
      });
      child.once("error", (error: NodeJS.ErrnoException) => {
        spawnFailed = true;
        settleExited({ code: null, signal: null });
        reject(new ProcessSpawnError(error.code === "ENOENT" ? "not_found" : "internal"));
      });
    });
    // The failure is reported through waitForSpawn; this keeps it from
    // becoming an unhandled rejection when nobody waits for it.
    spawned.catch(() => {});
    this.#spawned.set(processId, spawned);

    return {
      launched: { processId, pid: child.pid ?? 0, startedAt: new Date().toISOString() },
      child,
      exited,
    };
  }

  /**
   * Start a one-shot command whose output nobody reads.
   *
   * The output is piped and discarded: a command's stdout is content, and
   * content does not reach a log.
   */
  launch(input: SpawnInput): LaunchedProcess {
    return this.#spawnTracked(input, "discard").launched;
  }

  /**
   * Start a child whose stdin and stdout belong to a conversation.
   *
   * This is the only difference from {@link launch}: which streams are kept.
   * Who may be launched, with what environment and from which cwd, is decided
   * before this is called and is unchanged.
   */
  launchInteractive(input: SpawnInput): InteractiveProcess {
    const spawned = this.#spawnTracked(input, "interactive");
    const stdin = spawned.child.stdin;
    const stdout = spawned.child.stdout;
    if (stdin === null || stdout === null) {
      // With `["pipe", "pipe", "pipe"]` the streams exist; the branch is here
      // so the types do not need an assertion.
      spawned.child.kill("SIGKILL");
      throw new ProcessSpawnError("internal");
    }
    return {
      ...spawned.launched,
      stdin,
      stdout,
      exited: spawned.exited,
      kill: () => {
        spawned.child.kill("SIGTERM");
      },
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
      let settle: (result: { code: number | null; signal: NodeJS.Signals | null }) => void = () => {
        // The promise executor replaces this before the promise is awaited.
      };
      const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
        (resolve) => {
          settle = resolve;
          tracked.child.once("close", (code, signal) => resolve({ code, signal }));
        },
      );
      tracked.child.kill("SIGTERM");
      const timer = setTimeout(() => {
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
