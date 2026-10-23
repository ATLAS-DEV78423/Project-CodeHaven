import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
/**
 * A spawn that never started.
 *
 * The code is the bridge's own error code and never the operating system's
 * message: a path must not reach a log line or a response.
 */
export class ProcessSpawnError extends Error {
    code;
    constructor(code) {
        super("the process could not be started");
        this.name = "ProcessSpawnError";
        this.code = code;
    }
}
/** The grace period a stopped process gets before it is killed. */
const DEFAULT_STOP_TIMEOUT_MS = 2000;
/** The launched processes, and the only way to stop them. */
export class ProcessRegistry {
    #processes = new Map();
    #spawned = new Map();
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
    launch(input) {
        const child = spawn(input.executable, input.args, {
            cwd: input.cwd,
            shell: false,
            stdio: ["ignore", "pipe", "pipe"],
        });
        child.stdout?.resume();
        child.stderr?.resume();
        const processId = randomUUID();
        const tracked = { child, exitCode: null, signal: null, exited: false };
        this.#processes.set(processId, tracked);
        child.once("close", (code, signal) => {
            tracked.exitCode = code;
            tracked.signal = signal ?? null;
            tracked.exited = true;
            // The child is gone: the registry does not keep it.
            this.#processes.delete(processId);
        });
        const spawned = new Promise((resolve, reject) => {
            child.once("spawn", () => {
                // The outcome is known here, so the launch is logged only now.
                input.logger.info("bridge.process.launched", { processId });
                resolve();
            });
            child.once("error", (error) => {
                reject(new ProcessSpawnError(error.code === "ENOENT" ? "not_found" : "internal"));
            });
        });
        // The failure is reported through waitForSpawn; this keeps it from
        // becoming an unhandled rejection when nobody waits for it.
        spawned.catch(() => { });
        this.#spawned.set(processId, spawned);
        return { processId, pid: child.pid ?? 0, startedAt: new Date().toISOString() };
    }
    /**
     * Resolve once the child is running, and reject when the spawn itself failed.
     *
     * The spawn error arrives after `launch` returns, so a caller that answers a
     * launch request needs this to refuse a process that never ran.
     */
    waitForSpawn(processId) {
        const spawned = this.#spawned.get(processId);
        if (spawned === undefined) {
            return Promise.reject(new ProcessSpawnError("not_found"));
        }
        return spawned;
    }
    /** True when the id belongs to a process this registry started. */
    has(processId) {
        return this.#processes.has(processId);
    }
    /**
     * Stop a tracked process: SIGTERM first, SIGKILL after the grace period.
     *
     * The result carries the exit code or the signal that ended the process. A
     * child that cannot be reaped never closes, so the stop settles on the
     * deadline with the signal it sent.
     */
    async stop(processId, timeoutMs = DEFAULT_STOP_TIMEOUT_MS) {
        const tracked = this.#processes.get(processId);
        if (tracked === undefined) {
            throw new ProcessSpawnError("not_found");
        }
        if (!tracked.exited) {
            let settle = () => {
                // The promise executor replaces this before the promise is awaited.
            };
            const closed = new Promise((resolve) => {
                settle = resolve;
                tracked.child.once("close", (code, signal) => resolve({ code, signal }));
            });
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
    async terminateAll() {
        await Promise.allSettled([...this.#processes.keys()].map((processId) => this.stop(processId)));
    }
}
//# sourceMappingURL=process-registry.js.map