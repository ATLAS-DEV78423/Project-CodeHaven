/// <reference types="node" />
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import {
  type AgentCapabilities,
  type AgentCapabilityManifest,
  type AgentEvent,
  type AgentState,
  repoRelativePathSchema,
} from "@codehaven/contracts";
import type {
  AgentAdapter,
  AgentDetection,
  AgentMcpServer,
  AgentMessage,
  AgentOutcome,
  AgentRun,
  AgentStartInput,
  AgentStopResult,
} from "./adapter.ts";
import { mcpServerNamesAreValid } from "./adapter.ts";
import { createBrowserActivityTracker, isBrowserActivitySignal } from "./browser-activity.ts";
import { jsonLines } from "./ndjson.ts";
import type { AgentProcess, AgentProcessPort } from "./process.ts";

/**
 * The Codex adapter — CP5.6.
 *
 * WHAT IT SPEAKS, AND WHERE THAT IS WRITTEN DOWN
 *
 * `codex exec --json` prints one JSON object per line on stdout. The event and
 * item shapes are the provider's own published schema, not a guess:
 * `codex-rs/exec/src/exec_events.rs` at tag `rust-v0.163.0` (the installed
 * `codex-cli 0.163.0`), and the prose at
 * <https://developers.openai.com/codex/non-interactive-mode>. The framing is
 * `ndjson.ts` — the same reader the Claude adapter uses, because a chunk
 * boundary bug is not worth having twice.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 * `codex exec` is non-interactive: it has no approval prompt, so there is no
 * approval to map and `approvals` is false. It also documents no way to hand a
 * running process another message, so `send` refuses instead of writing a line
 * to a stdin nobody reads. Both are recorded in `docs/compatibility/codex-cli.md`,
 * one row per flag, with how each was established.
 *
 * WHAT NEVER LEAVES THIS FILE
 *
 * The provider's text. `agent_message` and `reasoning` items carry a transcript;
 * command items carry a shell command and its output. None of it is copied into
 * an `AgentEvent` — `detail` is a fixed status line and `changedPaths` is the
 * only provider data that travels, normalized to a repository-relative path.
 */

type Platform = "win32" | "linux" | "darwin" | string;

export type CodexExecutableOptions = {
  readonly platform?: Platform;
  readonly arch?: string;
  /** Consulted for `PATH` only when `executablePath` is absent; never inherited by the child. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly executablePath?: string;
  readonly fileExists?: (path: string) => boolean;
};

export type CodexAdapterOptions = CodexExecutableOptions & {
  readonly process: AgentProcessPort;
  readonly now?: () => Date;
  /**
   * The child's whole environment. Empty by default, because nothing is
   * inherited: a run that needs saved credentials declares `HOME` (or
   * `CODEX_HOME`), and a run that uses an API key declares `CODEX_API_KEY`.
   */
  readonly env?: Readonly<Record<string, string>>;
  /** Where the version probe runs. The adapter's own directory by default. */
  readonly detectCwd?: string;
};

/**
 * The declared capabilities, each established in `docs/compatibility/codex-cli.md`.
 *
 * `structuredEvents` — `codex exec --json` emits JSONL (`exec --help`, 0.163.0).
 * `approvals` — false: `exec` has no approval prompt to answer, and the JSONL
 *   schema has no approval event. `--approve-for-me` routes approvals through
 *   automatic review, which is not a person deciding.
 * `cancellation` — true, meaning the process can be terminated. `exec`
 *   documents no in-run cancel request, so stopping is a signal, and the stop
 *   is reported `graceful: false`.
 * `resume` — `codex exec resume <SESSION_ID>` (documented, and in `exec resume
 *   --help`); the adapter addresses it by the thread id it stored from
 *   `thread.started`, never by `--last`, which is machine-global and would be
 *   wrong with two lanes running.
 * `hooks` — false: Codex has a hooks feature, but the adapter wires none and
 *   the JSONL stream carries no hook event.
 * `modelSelection` — `-m/--model` on both `exec` and `exec resume`.
 * `transcriptExport` — false: `-o/--output-last-message` writes the final
 *   message, not a transcript, and nothing in `exec` exports one.
 * `localOnly` — true in the contract's literal sense: the process runs on this
 *   machine. The *model* is hosted, so the prompt leaves the machine; the
 *   contract cannot express the difference (see the matrix, §7 of the OpenCode
 *   document says the same).
 * `memoryContext`, `structuredMemoryProposals` — false: nothing in `exec`
 *   carries a memory package and nothing proposes a memory write.
 */
const defaultCapabilities: AgentCapabilities = {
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

/**
 * The sandbox a run gets.
 *
 * A lane exists to write code, so `read-only` would make every run useless and
 * `danger-full-access` would let it edit outside the worktree. `workspace-write`
 * is the documented least privilege that permits the lane's job, and because
 * `exec` never asks a person for approval, the sandbox is the only boundary
 * there is — so the two bypass flags are never emitted.
 */
const SANDBOX_MODE = "workspace-write";

/** `codex --version` prints exactly this, and nothing else is treated as a version. */
const VERSION_PATTERN = /^codex-cli (\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)?)$/m;

/** The version probe's whole output; a provider that prints more is not answering `--version`. */
const MAX_VERSION_OUTPUT = 4_096;

/** A fixed status line for a provider error. Never `error.message`: that is transcript text. */
const PROVIDER_ERROR_DETAIL = "the provider reported an error";

/** Resolve the real executable, never the npm `.cmd` shim the port cannot spawn. */
export const resolveCodexExecutable = (
  options: CodexExecutableOptions = {},
): string | undefined => {
  const fileExists = options.fileExists ?? existsSync;
  if (options.executablePath !== undefined) {
    const candidate = options.executablePath;
    if (candidate.length === 0 || /\.(cmd|bat)$/i.test(candidate)) return undefined;
    return fileExists(candidate) ? candidate : undefined;
  }
  const names = (options.platform ?? process.platform) === "win32" ? ["codex.exe"] : ["codex"];
  const pathValue = options.env?.PATH ?? process.env.PATH ?? "";
  for (const directory of pathValue.split(delimiter)) {
    if (directory === "") continue;
    for (const name of names) {
      const resolved = join(directory, name);
      if (fileExists(resolved)) return resolved;
    }
  }
  if ((options.platform ?? process.platform) === "win32") {
    const vendor = (options.arch ?? process.arch) === "arm64"
      ? (["@openai/codex-win32-arm64", "aarch64-pc-windows-msvc"] as const)
      : (options.arch ?? process.arch) === "x64"
        ? (["@openai/codex-win32-x64", "x86_64-pc-windows-msvc"] as const)
        : undefined;
    if (vendor !== undefined) {
      for (const directory of pathValue.split(delimiter)) {
        if (directory === "") continue;
        for (const packageRoot of [
          join(directory, "node_modules", "@openai", "codex"),
          join(directory, "..", "@openai", "codex"),
        ]) {
          if (!fileExists(join(packageRoot, "bin", "codex.js"))) continue;
          const executable = join(packageRoot, "node_modules", vendor[0], "vendor", vendor[1], "bin", "codex.exe");
          if (fileExists(executable)) return executable;
        }
      }
    }
  }
  return undefined;
};

type EventQueue = {
  readonly push: (event: AgentEvent) => void;
  readonly close: () => void;
  readonly events: AsyncIterable<AgentEvent>;
};

/**
 * The same pull-oriented queue `opencode.ts` uses, for the same reason: the
 * provider runs ahead of whoever is reading, and a pull-only stream would turn
 * "the run is waiting" into "nobody asked yet". A shared module would be better
 * and is not available yet — this file was scoped to one adapter.
 */
const createEventQueue = (): EventQueue => {
  const buffer: AgentEvent[] = [];
  const waiters: Array<(result: IteratorResult<AgentEvent>) => void> = [];
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    while (waiters.length > 0) waiters.shift()?.({ value: undefined, done: true });
  };
  return {
    push: (event) => {
      if (closed) return;
      const waiter = waiters.shift();
      if (waiter) waiter({ value: event, done: false });
      else buffer.push(event);
    },
    close,
    events: {
      [Symbol.asyncIterator]: () => ({
        next: async (): Promise<IteratorResult<AgentEvent>> => {
          const value = buffer.shift();
          if (value !== undefined) return { value, done: false };
          if (closed) return { value: undefined, done: true };
          return new Promise((resolve) => waiters.push(resolve));
        },
      }),
    },
  };
};

type RunState = {
  readonly run: AgentRun;
  readonly process: AgentProcess;
  /** The lane's worktree: the base a file-change path is made relative to. */
  readonly workspaceRoot: string;
  readonly queue: EventQueue;
  readonly browserActivity: ReturnType<typeof createBrowserActivityTracker>;
  terminal: boolean;
  /** The provider's own thread id, from `thread.started`. Internal: never leaves this file. */
  threadId: string | undefined;
  /** Whether the provider said the turn completed. A finish also needs a clean exit. */
  turnCompleted: boolean;
  /** Whether the provider said the run failed. A failed run never gets a finish. */
  providerFailed: boolean;
  /** Set while `stop` is terminating the run, so the stream cannot close the queue first. */
  stopping: Promise<AgentOutcome<AgentStopResult>> | undefined;
};

const timestamp = (now: () => Date): string => now().toISOString();

const event = (
  now: () => Date,
  type: AgentEvent["type"],
  agentState: AgentState,
  extra: {
    readonly detail?: string;
    readonly changedPaths?: readonly string[];
    readonly browserActivity?: "started" | "finished";
  } = {},
): AgentEvent => ({
  type,
  agentState,
  occurredAt: timestamp(now),
  ...(extra.detail === undefined ? {} : { detail: extra.detail }),
  ...(extra.changedPaths === undefined ? {} : { changedPaths: [...extra.changedPaths] }),
  ...(extra.browserActivity === undefined ? {} : { browserActivity: extra.browserActivity }),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * One provider path, as a repository-relative path, or `undefined` when it
 * cannot be expressed as one.
 *
 * `FileUpdateChange.path` is documented as a `String` and its base is not:
 * the provider builds it from its own path type, so it may arrive absolute.
 * A path outside the workspace, or one the contract refuses, is dropped rather
 * than rewritten — an invented path is worse than a missing one.
 */
const repoRelative = (workspaceRoot: string, raw: string): string | undefined => {
  const normalized = raw.replace(/^file:\/\//, "").replaceAll("\\", "/");
  const root = workspaceRoot.replaceAll("\\", "/").replace(/\/+$/, "");
  const relative =
    normalized === root
      ? ""
      : normalized.startsWith(`${root}/`)
        ? normalized.slice(root.length + 1)
        : normalized;
  return repoRelativePathSchema.safeParse(relative).success ? relative : undefined;
};

/** The file-change paths in one item, deduplicated, and never more than the contract allows. */
const changedPathsOf = (item: Record<string, unknown>, workspaceRoot: string): string[] => {
  const changes = item.changes;
  if (!Array.isArray(changes)) return [];
  const result: string[] = [];
  for (const change of changes) {
    const path =
      isRecord(change) && typeof change.path === "string"
        ? repoRelative(workspaceRoot, change.path)
        : undefined;
    if (path !== undefined && !result.includes(path)) result.push(path);
  }
  return result.slice(0, 200);
};

/**
 * Map one JSONL value to zero or one normalized event.
 *
 * Every `case` below is a documented `ThreadEvent` (exec_events.rs,
 * rust-v0.163.0). An event type this version of the schema does not define is
 * ignored: a future provider event must not be guessed into a normalized one.
 */
const mapEvent = (state: RunState, value: unknown, now: () => Date): void => {
  if (!isRecord(value) || typeof value.type !== "string") return;
  switch (value.type) {
    case "thread.started": {
      // Carries the provider's thread id — an internal identifier the contract
      // has no field for. It is stored for `exec resume` and never emitted.
      if (typeof value.thread_id === "string" && value.thread_id.length > 0) {
        state.threadId = value.thread_id;
      }
      return;
    }
    case "turn.started": {
      state.queue.push(event(now, "status_changed", "running"));
      return;
    }
    case "turn.completed": {
      // The provider says the turn is done; whether the run finished is decided
      // when the process exits, so no finish is emitted here.
      state.turnCompleted = true;
      return;
    }
    case "turn.failed":
    case "error": {
      // Both are documented as failures. The error's own message is transcript
      // text and is deliberately not copied into `detail`.
      if (state.providerFailed) return;
      state.providerFailed = true;
      state.queue.push(event(now, "session_error", "failed", { detail: PROVIDER_ERROR_DETAIL }));
      return;
    }
    case "item.started":
    case "item.updated":
    case "item.completed": {
      const item = value.item;
      if (!isRecord(item) || typeof item.type !== "string") return;
      const completed = value.type === "item.completed";
      if (
        (value.type === "item.started" || completed) &&
        ["web_search", "mcp_tool_call", "command_execution"].includes(item.type)
      ) {
        const signal = {
          name: item.type,
          ...(typeof item.server === "string" ? { server: item.server } : {}),
          ...(typeof item.tool === "string" ? { tool: item.tool } : {}),
          ...(typeof item.name === "string" ? { name: item.name } : {}),
          ...(typeof item.command === "string" ? { command: item.command } : {}),
        };
        if (isBrowserActivitySignal(signal)) {
          const id = typeof item.id === "string"
            ? item.id
            : `${item.type}|${typeof item.server === "string" ? item.server : ""}|${typeof item.tool === "string" ? item.tool : ""}`;
          const transition = completed
            ? state.browserActivity.finish(id)
            : state.browserActivity.start(id);
          if (transition !== undefined) state.queue.push(event(now, "browser_activity", "running", { browserActivity: transition }));
          return;
        }
      }
      switch (item.type) {
        case "reasoning": {
          // The model's reasoning text. A transcript in everything but name:
          // mapping it would forward it, so nothing is emitted.
          return;
        }
        case "agent_message": {
          // A message arrived. Its `text` stays here.
          state.queue.push(event(now, "progress_summary", "running"));
          return;
        }
        case "file_change": {
          // Only a completed patch says what changed; `add`/`delete`/`update`
          // are the change's kind, and the contract carries paths alone.
          if (!completed) return;
          const paths = changedPathsOf(item, state.workspaceRoot);
          if (paths.length === 0) return;
          state.queue.push(event(now, "files_changed", "running", { changedPaths: paths }));
          return;
        }
        case "error": {
          // Documented as a *non-fatal* error surfaced as an item, so it is not
          // a `session_error`.
          state.queue.push(event(now, "status_changed", "running"));
          return;
        }
        default: {
          // command_execution, mcp_tool_call, collab_tool_call, web_search,
          // todo_list: an item began, or it moved on. No text, no output.
          if (value.type === "item.started") {
            state.queue.push(event(now, "progress_summary", "running"));
          } else {
            state.queue.push(event(now, "status_changed", "running"));
          }
          return;
        }
      }
    }
    default:
      return;
  }
};

const readText = async (stream: AsyncIterable<string>, limit: number): Promise<string> => {
  let text = "";
  for await (const chunk of stream) {
    text += chunk;
    if (text.length > limit) break;
  }
  return text;
};

/**
 * The MCP servers of a run, as Codex configuration overrides.
 *
 * Codex configures its MCP servers in `config.toml` under `mcp_servers`, and
 * `-c key=value` overrides a configuration value for one run
 * (`codex --help`, 0.163.0: "Override a configuration value that would
 * otherwise be loaded from `~/.codex/config.toml`"; "The `value` portion is
 * parsed as TOML"). The override is per-run and touches nothing on disk, which
 * is what a lane needs: a person's `~/.codex/config.toml` is theirs.
 *
 * OBSERVED on codex-cli 0.163.0 (this machine, 2026-11-06):
 * `codex mcp list -c 'mcp_servers.codehaven.command="node"' -c
 * 'mcp_servers.codehaven.args=["server.js","--config","config.json"]'` lists
 * `codehaven` with that command and those arguments. The same command with a
 * string where the array belongs is refused with "invalid type: string ...
 * expected a sequence in `mcp_servers.codehaven.args`", which is why the
 * arguments are written as a TOML array here.
 *
 * The values are written as JSON, which is a subset of TOML's basic strings
 * and arrays: `JSON.stringify` escapes exactly what TOML's basic string
 * escapes, so a Windows path survives as one path.
 *
 * NOT OBSERVED: no Codex run has ever been started with these overrides, so
 * this says the CLI accepts and registers the server, not that a turn spawned
 * it (see `docs/compatibility/codex-cli.md`).
 */
const codexMcpOverrides = (servers: readonly AgentMcpServer[] | undefined): string[] => {
  const overrides: string[] = [];
  for (const server of servers ?? []) {
    overrides.push(
      "-c",
      `mcp_servers.${server.name}.command=${JSON.stringify(server.command)}`,
      "-c",
      `mcp_servers.${server.name}.args=${JSON.stringify([...server.args])}`,
    );
  }
  return overrides;
};

export const createCodexAdapter = (options: CodexAdapterOptions): AgentAdapter => {
  const now = options.now ?? (() => new Date());
  const runs = new Map<string, RunState>();
  let issued = 0;
  let detectedVersion: string | undefined;

  const executable = (): string | undefined => resolveCodexExecutable(options);

  /**
   * Run `codex --version` through the port and read the version out of it.
   *
   * Never a guess and never a parse of unversioned output: the flag is the
   * CLI's own, and a binary that answers with something else is reported as
   * available without a version rather than with an invented one.
   */
  const detect = async (): Promise<AgentDetection> => {
    const path = executable();
    if (path === undefined) return { available: false };
    let probe: AgentProcess | undefined;
    try {
      probe = await options.process.launch({
        executable: path,
        args: ["--version"],
        // `--version` reads and writes nothing, so any directory will do; the
        // adapter's own is the one that certainly exists.
        cwd: options.detectCwd ?? process.cwd(),
        env: {},
      });
      const output = await readText(probe.stdout, MAX_VERSION_OUTPUT);
      await probe.wait();
      const version = VERSION_PATTERN.exec(output)?.[1]?.slice(0, 64);
      if (version === undefined) return { available: true };
      detectedVersion = version;
      return { available: true, version };
    } catch {
      await probe?.stop().catch(() => undefined);
      return { available: false };
    }
  };

  const capabilities = async (): Promise<AgentCapabilityManifest> => ({
    providerId: "codex",
    providerVersion: detectedVersion ?? "unknown",
    capabilities: { ...defaultCapabilities },
    detectedAt: timestamp(now),
  });

  const finishAs = (state: RunState): void => {
    state.terminal = true;
  };

  /**
   * Drain stdout to a terminal event.
   *
   * Three outcomes stay distinct:
   *  - the stream ended and a clean exit followed a `turn.completed` → finished;
   *  - the stream said the run failed → `session_error`, and no finish;
   *  - the stream could not be read, or the exit was not clean → `session_error`,
   *    and no finish. "It finished" and "it died" never become the same fact.
   */
  const consume = async (state: RunState): Promise<void> => {
    try {
      for await (const value of jsonLines(state.process.stdout)) {
        if (!state.terminal) mapEvent(state, value, now);
      }
    } catch {
      // The provider stopped speaking JSONL. Its remaining output cannot be
      // read, so it is stopped rather than left writing into a stream nobody
      // understands — and the run is a failure, not a completion.
      await state.process.stop().catch(() => undefined);
      // `stop` owns the ending once it has begun, and closing its queue here
      // would drop the event it is about to push.
      if (state.terminal || state.stopping !== undefined) return;
      finishAs(state);
      state.queue.push(event(now, "session_error", "failed"));
      state.queue.close();
      return;
    }
    const exited = await state.process.wait().catch(() => undefined);
    // `stop` owns the ending once it has begun, so it neither races the exit
    // nor has its own `session_finished` dropped by a closed queue.
    if (state.terminal || state.stopping !== undefined) return;
    if (state.providerFailed) {
      finishAs(state);
      state.queue.close();
      return;
    }
    if (state.turnCompleted && exited?.exitCode === 0) {
      finishAs(state);
      state.queue.push(event(now, "session_finished", "completed"));
      state.queue.close();
      return;
    }
    // A clean exit without `turn.completed` is not a completion, and a
    // non-zero exit after one is not either: the provider has to have said so.
    finishAs(state);
    state.queue.push(event(now, "session_error", "failed"));
    state.queue.close();
  };

  /**
   * The argument array for one run.
   *
   * The prompt is a positional argument, not stdin: `codex exec` reads a piped
   * stdin to EOF and appends it as a block (measured on 0.163.0: it prints
   * "Reading additional input from stdin..." and never proceeds while the pipe
   * is open). Stdout events stay well framed either way, so this is about the run
   * starting at all. `--` ends option parsing, because the instructions are
   * rendered memory text and may begin with `-`.
   *
   * `exec resume` has no `-s/--sandbox` flag (checked in `exec resume --help`,
   * 0.163.0), so the resumed run sets the same policy through the documented
   * config override instead of silently inheriting the user's.
   */
  const runArgs = (input: AgentStartInput, threadId: string | undefined): string[] => {
    const args = ["exec"];
    if (threadId !== undefined) args.push("resume");
    args.push("--json");
    if (threadId === undefined) args.push("-s", SANDBOX_MODE);
    else args.push("-c", `sandbox_mode="${SANDBOX_MODE}"`);
    if (input.model !== undefined) args.push("-m", input.model);
    args.push(...codexMcpOverrides(input.mcpServers));
    if (threadId !== undefined) args.push(threadId);
    args.push("--", input.instructions);
    return args;
  };

  const start = async (input: AgentStartInput): Promise<AgentOutcome<AgentRun>> => {
    // The contract refuses an input whose capability the manifest denies; it
    // never drops the input and carries on.
    if (input.model !== undefined && !defaultCapabilities.modelSelection) {
      return { ok: false, reason: "unsupported_capability" };
    }
    if (input.resume !== undefined && !defaultCapabilities.resume) {
      return { ok: false, reason: "unsupported_capability" };
    }
    // A name that cannot be a configuration key would address a different
    // configuration than the one that was asked for.
    if (!mcpServerNamesAreValid(input.mcpServers)) {
      return { ok: false, reason: "invalid_input" };
    }
    let threadId: string | undefined;
    if (input.resume !== undefined) {
      const previous = runs.get(input.resume.fromRunId);
      // Without the provider's thread id there is nothing to resume: `--last`
      // picks the newest session on the machine, which is another lane's work.
      if (previous === undefined || previous.threadId === undefined) {
        return { ok: false, reason: "unknown_run" };
      }
      threadId = previous.threadId;
    }
    const path = executable();
    if (path === undefined) return { ok: false, reason: "not_available" };
    let process: AgentProcess;
    try {
      process = await options.process.launch({
        executable: path,
        args: runArgs(input, threadId),
        cwd: input.workspaceRoot,
        env: { ...(options.env ?? {}) },
      });
    } catch {
      return { ok: false, reason: "not_available" };
    }
    // Both CLIs read stdin when it is a pipe: `codex exec` appends it as a block
    // and waits for EOF (measured: it never proceeds while the pipe is open), and
    // `claude -p` waits 3 seconds before giving up. Closing it now says "there is
    // no more input" — which is true: this run's prompt was the command argument.
    await process.endInput().catch(() => undefined);
    issued += 1;
    const run: AgentRun = { runId: `codex-run-${issued}` };
    const state: RunState = {
      run,
      process,
      workspaceRoot: input.workspaceRoot,
      queue: createEventQueue(),
      browserActivity: createBrowserActivityTracker(),
      terminal: false,
      threadId,
      turnCompleted: false,
      providerFailed: false,
      stopping: undefined,
    };
    runs.set(run.runId, state);
    state.queue.push(event(now, "session_started", "running"));
    void consume(state);
    return { ok: true, value: run };
  };

  /**
   * Refuse a message.
   *
   * `codex exec` documents no mid-run input: the prompt is read once, an
   * approval is never asked of a client, and `codex queue` / the app-server are
   * different surfaces this adapter does not speak. Writing a line to stdin
   * would be a write nobody reads, dressed up as a delivery.
   */
  const send = async (input: {
    readonly run: AgentRun;
    readonly message: AgentMessage;
  }): Promise<AgentOutcome<void>> => {
    const state = runs.get(input.run.runId);
    if (state === undefined) return { ok: false, reason: "unknown_run" };
    if (state.terminal) return { ok: false, reason: "already_finished" };
    return { ok: false, reason: "unsupported_capability" };
  };

  const performStop = async (state: RunState): Promise<AgentOutcome<AgentStopResult>> => {
    // Terminating the process is the whole of cancellation here: no in-run
    // cancel request is documented, so the run is never reported graceful.
    const stopped = await state.process.stop().catch(() => undefined);
    if (stopped === undefined) {
      finishAs(state);
      state.queue.push(event(now, "session_error", "failed"));
      state.queue.close();
      return { ok: false, reason: "invalid_input" };
    }
    finishAs(state);
    state.queue.push(event(now, "session_finished", "cancelled"));
    state.queue.close();
    return {
      ok: true,
      value: { runId: state.run.runId, state: "cancelled", graceful: false },
    };
  };

  const stop = async (input: {
    readonly run: AgentRun;
  }): Promise<AgentOutcome<AgentStopResult>> => {
    const state = runs.get(input.run.runId);
    if (state === undefined) return { ok: false, reason: "unknown_run" };
    if (state.terminal) return { ok: false, reason: "already_finished" };
    const pending = state.stopping ?? performStop(state);
    state.stopping = pending;
    return pending;
  };

  return {
    providerId: "codex",
    detect,
    capabilities,
    start,
    send,
    stop,
    events: (run) => {
      const state = runs.get(run.runId);
      if (state === undefined) throw new Error("unknown agent run");
      return state.queue.events;
    },
  };
};
