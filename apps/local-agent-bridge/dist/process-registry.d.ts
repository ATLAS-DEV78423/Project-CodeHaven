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
/**
 * A spawn that never started.
 *
 * The code is the bridge's own error code and never the operating system's
 * message: a path must not reach a log line or a response.
 */
export declare class ProcessSpawnError extends Error {
    readonly code: "not_found" | "internal";
    constructor(code: "not_found" | "internal");
}
/** The launched processes, and the only way to stop them. */
export declare class ProcessRegistry {
    #private;
    /**
     * Start `executable` with `args` inside `cwd`.
     *
     * The command is always an argument array and the shell is never used, so an
     * argument can never be interpreted as a command. The child's output is piped
     * and discarded: it reaches neither the client nor a log line.
     *
     * A spawn that fails has no pid, so the returned pid is 0 in that case. The
     * failure is reported through {@link ProcessRegistry.waitForSpawn}, and the
     * placeholder is never sent to a client.
     */
    launch(input: {
        executable: string;
        args: string[];
        cwd: string;
        logger: Logger;
    }): LaunchedProcess;
    /**
     * Resolve once the child is running, and reject when the spawn itself failed.
     *
     * The spawn error arrives after `launch` returns, so a caller that answers a
     * launch request needs this to refuse a process that never ran.
     */
    waitForSpawn(processId: string): Promise<void>;
    /** True when the id belongs to a process this registry started. */
    has(processId: string): boolean;
    /**
     * Stop a tracked process: SIGTERM first, SIGKILL after the grace period.
     *
     * The result carries the exit code or the signal that ended the process. A
     * child that cannot be reaped never closes, so the stop settles on the
     * deadline with the signal it sent.
     */
    stop(processId: string, timeoutMs?: number): Promise<StoppedProcess>;
    /** Stop every tracked process. */
    terminateAll(): Promise<void>;
}
//# sourceMappingURL=process-registry.d.ts.map