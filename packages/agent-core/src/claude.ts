/// <reference types="node" />
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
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
import { isBrowserActivitySignal } from "./browser-activity.ts";
import { jsonLines } from "./ndjson.ts";
import type { AgentProcess, AgentProcessPort } from "./process.ts";

/**
 * Claude Code over `claude --print` — CP5.6.
 *
 * WHAT THIS IS
 *
 * Claude Code's documented non-interactive interface is a CLI whose stdout is
 * line-delimited JSON when asked for it:
 *
 *   claude --print --output-format stream-json --verbose "<prompt>"
 *
 * (`https://code.claude.com/docs/en/headless.md`, "Stream responses", read on
 * 2026-10-29 against Claude Code 2.1.309; `--help` in that version states the
 * same requirement for `--verbose` with `stream-json`.) There is no server to
 * hand a client to, so this adapter is the sibling of `opencode.ts` in shape and
 * the opposite of it in transport: OpenCode speaks ACP JSON-RPC over stdio, this
 * speaks one JSON envelope per stdout line.
 *
 * Two facts shape everything below:
 *
 * - **The `result` envelope is the only clean finish.** A `result` with
 *   `subtype: "success"` and `is_error: false` is the provider saying the turn
 *   completed; an error `subtype` is it saying the turn failed. A stdout that
 *   ends without a `result` is a crash: `session_error`, no `session_finished`.
 *   Inventing a finish from an exit code would erase the difference between "it
 *   did the work" and "it died", which is the one difference the contract
 *   insists on.
 * - **A `-p` run cannot answer an approval.** Installed Claude Code 2.1.238
 *   rejects `--permission-prompts` as unknown. Its documented default is `host`;
 *   with no host (which is what a bare `-p` launch is) the documented
 *   behaviour is that a call needing approval is denied, not parked — "In a
 *   Manual mode `claude -p` run, a call that needs approval is denied unless
 *   something approves it, such as a `PermissionRequest` hook or a
 *   `--permission-prompt-tool`" (headless.md). There is no envelope in which
 *   this adapter could send `approve`, so `approvals` is `false` and `send`
 *   refuses an approval instead of pretending.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 * The prompt is the command line's positional argument, so the run is one turn
 * of the documented *single message* mode. The documented *streaming input* mode
 * (`--input-format stream-json`) is the channel that takes mid-run messages; it
 * is not used here, so `send` cannot deliver text either, and says so. Enabling
 * it is a real change to the run's lifecycle (the process stays open for the
 * next turn), not a flag swap, and it belongs to whoever needs follow-ups
 * without a resume.
 */

type Platform = "win32" | "linux" | "darwin" | string;

export type ClaudeExecutableOptions = {
  readonly platform?: Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly executablePath?: string;
  readonly fileExists?: (path: string) => boolean;
  /** Where the version probe runs. `--version` reads no repository content. */
  readonly detectionCwd?: string;
};

export type ClaudeAdapterOptions = ClaudeExecutableOptions & {
  readonly process: AgentProcessPort;
  readonly now?: () => Date;
  /**
   * Where a run's MCP configuration directory is created.
   *
   * The OS temporary directory by default. It is a scratch area, not a
   * configuration directory: what this option must never become is the
   * person's `~/.claude`, where a file written by a run would be that
   * person's global configuration (AGENTS.md §5.3).
   */
  readonly mcpConfigRoot?: string;
};

/**
 * The manifest flags.
 *
 * Each one is argued in `docs/compatibility/claude-code.md` §5, with the URL and
 * the version that established it. Nothing here is `true` because a roadmap says
 * the provider can do it.
 */
const defaultCapabilities: AgentCapabilities = {
  // `--output-format stream-json` is documented, line-delimited, and every
  // envelope mapped below has a documented type (headless.md, typescript.md).
  structuredEvents: true,
  // No documented round trip: under `-p` a permission prompt is answered by an
  // SDK host callback or an MCP prompt tool, and this adapter is neither. The
  // documented fallback is that the call is denied (headless.md, "Turn off
  // permission prompts in unattended runs").
  approvals: false,
  // The process can be terminated (the port's SIGTERM -> SIGKILL). Claude Code
  // does not *agree* to cancel in this mode, so `stop` reports graceful: false.
  cancellation: true,
  // `--resume <session-id>` is documented, and the session id arrives in the
  // `system/init` envelope's `session_id`.
  resume: true,
  // Claude Code has a documented hooks feature, but this adapter configures no
  // hook and the contract exposes no hook surface. Declaring `true` would
  // promise a control nothing here can observe.
  hooks: false,
  // `--model <model>` is documented.
  modelSelection: true,
  // Transcripts are written under `~/.claude/projects/` and readable only by
  // resuming them; there is no export interface, and this adapter adds none.
  transcriptExport: false,
  // The contract's literal: the process runs on this machine. The model is
  // hosted, so repository content does leave the machine. See the matrix §6.
  localOnly: true,
  // Nothing in the interface carries the memory package; the prompt carries the
  // rendered instructions and nothing else (ADR-0006).
  memoryContext: false,
  structuredMemoryProposals: false,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** How long the version probe waits for one line before it gives up. */
const VERSION_TIMEOUT_MS = 5_000;

/**
 * The tools whose input names a file they change.
 *
 * Names and inputs from the documented tool-input types (`FileEditInput.file_path`,
 * `FileWriteInput.file_path`, `NotebookEditInput.notebook_path` in
 * `https://code.claude.com/docs/en/agent-sdk/typescript.md`). `Read` reads and
 * `Bash` may write anything, so neither can produce a structured path, and a
 * guessed path is worse than no path.
 */
const WRITE_TOOL_PATH_FIELD = new Map<string, string>([
  ["Edit", "file_path"],
  ["Write", "file_path"],
  ["NotebookEdit", "notebook_path"],
]);

/** Resolve the real executable; a Windows `.cmd` shim cannot be spawned without a shell. */
export const resolveClaudeExecutable = (
  options: ClaudeExecutableOptions = {},
): string | undefined => {
  const platform = options.platform ?? "linux";
  const candidate = options.executablePath ?? "claude";
  if (candidate.length === 0) return undefined;
  const lowered = candidate.toLowerCase();
  if (lowered.endsWith(".cmd") || lowered.endsWith(".bat")) return undefined;
  const fileExists = options.fileExists ?? existsSync;
  if (candidate !== "claude") {
    if (platform === "win32" && !/\.[a-z0-9]+$/i.test(candidate)) {
      const withExtension = `${candidate}.exe`;
      return fileExists(withExtension) ? withExtension : undefined;
    }
    return fileExists(candidate) ? candidate : undefined;
  }
  const names = platform === "win32" ? ["claude.exe", "claude"] : ["claude"];
  const pathValue = options.env?.PATH ?? process.env.PATH ?? "";
  for (const directory of pathValue.split(delimiter)) {
    if (directory === "") continue;
    for (const name of names) {
      const resolved = join(directory, name);
      if (fileExists(resolved)) return resolved;
    }
  }
  return undefined;
};

type EventQueue = {
  readonly push: (event: AgentEvent) => void;
  readonly close: () => void;
  readonly events: AsyncIterable<AgentEvent>;
};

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
  readonly providerProcess: AgentProcess;
  readonly workspaceRoot: string;
  readonly queue: EventQueue;
  /** The provider's own session id, once `system/init` or `result` reported it. */
  sessionId: string | undefined;
  terminal: boolean;
  /** The state the run ended in, once it reached one. `undefined` while running. */
  endedAs: AgentState | undefined;
  readonly settled: Promise<void>;
  readonly settle: () => void;
  /** Removes this run's MCP configuration. A no-op when the run had none. */
  readonly cleanup: () => Promise<void>;
  readonly browserToolIds: Set<string>;
};

const deferred = (): { readonly promise: Promise<void>; readonly resolve: () => void } => {
  let resolve: () => void = () => {
    // Replaced by the executor below before anything can await it.
  };
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

/** Terminal state recorded once; a second caller cannot relabel a finished run. */
const finishAs = (state: RunState, agentState: AgentState | undefined): void => {
  state.terminal = true;
  state.endedAs = agentState;
  state.settle();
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

/** The version token from `claude --version`'s `<version> (Claude Code)` line. */
const parseVersion = (line: string): string | undefined => {
  const match = /(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)/.exec(line);
  return match?.[1]?.slice(0, 64);
};

/** First non-blank stdout line, or `undefined` on end of stream or deadline. */
const firstLine = async (
  stdout: AsyncIterable<string>,
  deadlineMs: number,
): Promise<string | undefined> => {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), deadlineMs);
  });
  const read = (async (): Promise<string | undefined> => {
    let pending = "";
    const nextLine = (): string | undefined => {
      let newline = pending.indexOf("\n");
      while (newline !== -1) {
        const line = pending.slice(0, newline).trim();
        pending = pending.slice(newline + 1);
        if (line !== "") return line;
        newline = pending.indexOf("\n");
      }
      return undefined;
    };
    for await (const chunk of stdout) {
      pending += chunk;
      const line = nextLine();
      if (line !== undefined) return line;
    }
    // A writer that exits without a trailing newline still said something.
    const trailing = pending.trim();
    return trailing === "" ? undefined : trailing;
  })();
  try {
    return await Promise.race([read, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

/**
 * A tool input's path, as a repository-relative path, or `undefined`.
 *
 * A path outside the workspace, a Windows drive, or anything the contract's
 * `repoRelativePathSchema` refuses is dropped rather than rewritten: an event
 * that names a file the lane cannot write is a lie about what changed.
 */
const repoRelative = (workspaceRoot: string, rawPath: string): string | undefined => {
  const normalized = rawPath.replace(/\\/g, "/");
  const root = workspaceRoot.replace(/\\/g, "/").replace(/\/+$/, "");
  const relative =
    root !== "" && normalized.startsWith(`${root}/`)
      ? normalized.slice(root.length + 1)
      : normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)
        ? undefined
        : normalized;
  if (relative === undefined) return undefined;
  return repoRelativePathSchema.safeParse(relative).success ? relative : undefined;
};

/** The paths one assistant message declared it changed, repository-relative. */
const changedPathsOf = (state: RunState, content: readonly unknown[]): string[] => {
  const paths: string[] = [];
  for (const block of content) {
    if (!isRecord(block) || block.type !== "tool_use" || typeof block.name !== "string") continue;
    const field = WRITE_TOOL_PATH_FIELD.get(block.name);
    if (field === undefined || !isRecord(block.input)) continue;
    const value = block.input[field];
    if (typeof value !== "string") continue;
    const relative = repoRelative(state.workspaceRoot, value);
    if (relative !== undefined) paths.push(relative);
  }
  return [...new Set(paths)].slice(0, 200);
};

/**
 * Write this run's MCP configuration and hand back the file's path.
 *
 * Claude Code takes its MCP servers from a JSON file named by `--mcp-config`
 * (`claude --help`, 2.1.238: "Load MCP servers from JSON files or strings").
 * The file is written per run, in a fresh temporary directory, and it holds
 * only the command and its arguments — never a token. The lane capability
 * lives in its own file, whose *path* the arguments name.
 *
 * The directory is the OS temporary directory, which on Windows is
 * `%LOCALAPPDATA%\Temp` — under the user profile, but a scratch area and not a
 * configuration directory. What this must never be is the person's `~/.claude`,
 * where a run's file would mutate their global configuration. The `0600` mode
 * is requested and is inert on NTFS (AGENTS.md §6.2): there, the protection is
 * the directory's inherited ACL.
 */
const writeMcpConfig = async (
  servers: readonly AgentMcpServer[],
  root: string,
): Promise<{ readonly path: string; readonly directory: string }> => {
  const directory = await mkdtemp(join(root, "codehaven-claude-mcp-"));
  const path = join(directory, "mcp.json");
  const mcpServers: Record<string, { command: string; args: string[] }> = {};
  for (const server of servers) {
    mcpServers[server.name] = { command: server.command, args: [...server.args] };
  }
  await writeFile(path, JSON.stringify({ mcpServers }), { encoding: "utf8", mode: 0o600 });
  return { path, directory };
};

/** Remove a run's MCP configuration. A failed removal is not a failed run. */
const removeMcpConfig = async (directory: string | undefined): Promise<void> => {
  if (directory === undefined) return;
  await rm(directory, { recursive: true, force: true }).catch(() => undefined);
};

export const createClaudeAdapter = (options: ClaudeAdapterOptions): AgentAdapter => {
  const now = options.now ?? (() => new Date());
  const runs = new Map<string, RunState>();
  let issued = 0;
  let detectedVersion: string | undefined;

  const detect = async (): Promise<AgentDetection> => {
    const executable = resolveClaudeExecutable(options);
    if (executable === undefined) return { available: false };
    if (detectedVersion !== undefined) return { available: true, version: detectedVersion };
    let probe: AgentProcess;
    try {
      probe = await options.process.launch({
        executable,
        args: ["--version"],
        cwd: options.detectionCwd ?? process.cwd(),
        env: {},
      });
    } catch {
      return { available: false };
    }
    try {
      const line = await firstLine(probe.stdout, VERSION_TIMEOUT_MS);
      detectedVersion = line === undefined ? undefined : parseVersion(line);
    } catch {
      detectedVersion = undefined;
    } finally {
      await probe.stop().catch(() => undefined);
    }
    return detectedVersion === undefined
      ? { available: true }
      : { available: true, version: detectedVersion };
  };

  const capabilities = async (): Promise<AgentCapabilityManifest> => ({
    providerId: "claude-code",
    providerVersion: detectedVersion ?? "unknown",
    capabilities: { ...defaultCapabilities },
    detectedAt: timestamp(now),
  });

  /** One stream envelope, turned into at most one normalized event. */
  const mapEnvelope = (state: RunState, envelope: Record<string, unknown>): void => {
    const type = envelope.type;
    if (type === "system") {
      if (envelope.subtype === "init") {
        if (typeof envelope.session_id === "string" && envelope.session_id !== "") {
          state.sessionId = envelope.session_id;
        }
        if (typeof envelope.claude_code_version === "string") {
          detectedVersion = envelope.claude_code_version.slice(0, 64) || detectedVersion;
        }
        // `session_started` was already emitted by `start`: init is metadata.
        return;
      }
      if (envelope.subtype === "permission_denied") {
        // A denial is a status fact. The envelope's `message` is the text
        // returned to the model and stays out of the normalized stream.
        state.queue.push(
          event(now, "status_changed", "running", { detail: "a tool call was denied" }),
        );
        return;
      }
      if (envelope.subtype === "api_retry") {
        // A retry is the difference between a run that is waiting and a run that
        // looks hung: an upstream that answers 503 ten times with backoff is five
        // minutes of silence the stream cannot otherwise explain. The counters
        // are stated when the envelope carries them and never invented; the
        // envelope's `error` text is upstream transcript and stays out.
        const attempt = envelope.attempt;
        const maxRetries = envelope.max_retries;
        const counted =
          typeof attempt === "number" &&
          Number.isInteger(attempt) &&
          attempt > 0 &&
          typeof maxRetries === "number" &&
          Number.isInteger(maxRetries) &&
          maxRetries >= attempt;
        state.queue.push(
          event(now, "status_changed", "running", {
            detail: counted
              ? `the provider is retrying (attempt ${attempt} of ${maxRetries})`
              : "the provider is retrying",
          }),
        );
        return;
      }
      // Plugin install, hook and compact envelopes are not mapped: no normalized
      // event can state them without inventing a meaning.
      return;
    }
    if (type === "assistant") {
      if (state.terminal) return;
      const message = envelope.message;
      const content = isRecord(message) && Array.isArray(message.content) ? message.content : [];
      const paths = changedPathsOf(state, content);
      let browserStarted = false;
      for (const block of content) {
        if (!isRecord(block) || block.type !== "tool_use" || typeof block.name !== "string") continue;
        const input = isRecord(block.input) ? block.input : {};
        if (!isBrowserActivitySignal({
          name: block.name,
          ...(typeof input.command === "string" ? { command: input.command } : {}),
        })) continue;
        if (typeof block.id === "string" && !state.browserToolIds.has(block.id)) {
          const wasIdle = state.browserToolIds.size === 0;
          state.browserToolIds.add(block.id);
          if (wasIdle) state.queue.push(event(now, "browser_activity", "running", { browserActivity: "started" }));
        }
        browserStarted = true;
      }
      if (paths.length > 0) {
        state.queue.push(event(now, "files_changed", "running", { changedPaths: paths }));
      }
      if (browserStarted || paths.length > 0) return;
      // Text and thinking blocks are transcript: the event says only that the
      // agent produced something. `detail` never carries the blocks' text.
      const hasToolUse = content.some((block) => isRecord(block) && block.type === "tool_use");
      const hasText = content.some((block) => isRecord(block) && block.type === "text");
      if (hasToolUse || hasText) {
        state.queue.push(event(now, "progress_summary", "running"));
      }
      return;
    }
    if (type === "user") {
      const message = envelope.message;
      const content = isRecord(message) && Array.isArray(message.content) ? message.content : [];
      for (const block of content) {
        if (!isRecord(block) || block.type !== "tool_result" || typeof block.tool_use_id !== "string") continue;
        if (state.browserToolIds.delete(block.tool_use_id)) {
          if (state.browserToolIds.size === 0) state.queue.push(event(now, "browser_activity", "running", { browserActivity: "finished" }));
        }
      }
      return;
    }
    // `user` envelopes carry echoed prompts and tool results — transcript text.
    // Anything else (partial `stream_event`s, control frames) is not mapped.
  };

  const consume = async (state: RunState): Promise<void> => {
    try {
      for await (const envelope of jsonLines(state.providerProcess.stdout)) {
        if (!isRecord(envelope)) continue;
        if (envelope.type === "result") {
          if (state.terminal) return;
          if (typeof envelope.session_id === "string" && envelope.session_id !== "") {
            state.sessionId = envelope.session_id;
          }
          const success = envelope.subtype === "success" && envelope.is_error !== true;
          const agentState: AgentState = success ? "completed" : "failed";
          finishAs(state, agentState);
          if (!success) state.queue.push(event(now, "session_error", "failed"));
          state.queue.push(event(now, "session_finished", agentState));
          state.queue.close();
          return;
        }
        if (!state.terminal) mapEnvelope(state, envelope);
      }
      // The stream ended without a `result`: the run died, it did not finish.
      // Only THIS path closes the queue when it is the one ending the run. A
      // `stop()` in flight has already claimed the ending (`finishAs` set
      // `terminal`) and still owes a terminal event; closing here would drop
      // that event into a closed queue (the MCP cleanup added an await to the
      // stop path, which made a previously latent race deterministic).
      if (!state.terminal) {
        finishAs(state, "failed");
        state.queue.push(event(now, "session_error", "failed"));
        state.queue.close();
      }
    } catch {
      // A malformed line or a read failure is the same fact as an early exit:
      // this run cannot be read any further, and it did not finish.
      if (!state.terminal) {
        finishAs(state, "failed");
        state.queue.push(event(now, "session_error", "failed"));
        state.queue.close();
      }
    } finally {
      // The run is over: this run's MCP configuration has no reader left.
      await state.cleanup();
    }
  };

  const start = async (input: AgentStartInput): Promise<AgentOutcome<AgentRun>> => {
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
    const executable = resolveClaudeExecutable(options);
    if (executable === undefined) return { ok: false, reason: "not_available" };
    let resumeSession: string | undefined;
    if (input.resume !== undefined) {
      const previous = runs.get(input.resume.fromRunId);
      if (previous === undefined) return { ok: false, reason: "unknown_run" };
      // `--resume` needs the provider's id, and a run that crashed before
      // `system/init` never reported one. Resuming is impossible then, and
      // starting fresh would silently be a different conversation.
      if (previous.sessionId === undefined) return { ok: false, reason: "invalid_input" };
      resumeSession = previous.sessionId;
    }
    let mcpConfig: { readonly path: string; readonly directory: string } | undefined;
    if (input.mcpServers !== undefined && input.mcpServers.length > 0) {
      try {
        mcpConfig = await writeMcpConfig(
          input.mcpServers,
          options.mcpConfigRoot ?? tmpdir(),
        );
      } catch {
        // A configuration that could not be written is a run that cannot have
        // its tools: starting it and pretending they exist would be a lie the
        // model would discover as a missing tool.
        return { ok: false, reason: "invalid_input" };
      }
    }
    const args = [
      "--print",
      "--output-format",
      "stream-json",
      "--verbose",
      // The lane's whole point is an agent that edits a checkout. `acceptEdits`
      // is documented to write files without prompting (headless.md), and it is
      // the narrowest documented mode that does. It is not `bypassPermissions`:
      // shell commands, network access and anything else that would prompt still
      // need an allow rule, and with nobody to answer they are denied.
      "--permission-mode",
      "acceptEdits",
      ...(input.model === undefined ? [] : ["--model", input.model]),
      ...(resumeSession === undefined ? [] : ["--resume", resumeSession]),
      // The MCP configuration of this run, in this run's temporary directory.
      ...(mcpConfig === undefined ? [] : ["--mcp-config", mcpConfig.path]),
      // Last, positional, as every documented example writes it.
      input.instructions,
    ];
    let providerProcess: AgentProcess;
    try {
      providerProcess = await options.process.launch({
        executable,
        args,
        cwd: input.workspaceRoot,
        // Declared, not inherited: the bridge's environment policy owns the
        // allowlist (AGENTS.md §5.3). Nothing here merges the parent's.
        env: {},
      });
    } catch {
      await removeMcpConfig(mcpConfig?.directory);
      return { ok: false, reason: "not_available" };
    }
    // Both CLIs read stdin when it is a pipe: `codex exec` appends it as a block
    // and waits for EOF (measured: it never proceeds while the pipe is open), and
    // `claude -p` waits 3 seconds before giving up. Closing it now says "there is
    // no more input" — which is true: this run's prompt was the command argument.
    await providerProcess.endInput().catch(() => undefined);
    issued += 1;
    const run: AgentRun = { runId: `claude-run-${issued}` };
    const settled = deferred();
    const state: RunState = {
      run,
      providerProcess,
      workspaceRoot: input.workspaceRoot,
      queue: createEventQueue(),
      sessionId: undefined,
      terminal: false,
      endedAs: undefined,
      settled: settled.promise,
      settle: settled.resolve,
      cleanup: async () => {
        await removeMcpConfig(mcpConfig?.directory);
      },
      browserToolIds: new Set(),
    };
    runs.set(run.runId, state);
    state.queue.push(event(now, "session_started", "running"));
    void consume(state);
    return { ok: true, value: run };
  };

  /**
   * No message can be delivered mid-run in this mode.
   *
   * The prompt was the command line's argument, and the documented way to send
   * another message to a live process is streaming input (`--input-format
   * stream-json`), which this adapter does not start. Refusing is the honest
   * answer; writing to stdin would be a write nothing reads.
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

  /**
   * Terminate the process — the documented stop for this mode.
   *
   * The documented signal for a `claude -p` run is SIGTERM: it exits 143, leaves
   * the in-progress turn unfinished and records no result (headless.md, "Stop a
   * run with SIGTERM"), which is what the port's `stop` sends. So the provider
   * never agreed to cancel, and `graceful` is `false` — `cancellation: true` on
   * the manifest means "a person can stop it", not "it cancels itself".
   */
  const stop = async (input: {
    readonly run: AgentRun;
  }): Promise<AgentOutcome<AgentStopResult>> => {
    const state = runs.get(input.run.runId);
    if (state === undefined) return { ok: false, reason: "unknown_run" };
    if (state.terminal) return { ok: false, reason: "already_finished" };
    // Claim the ending before the kill: the consume loop must not race a
    // `session_error` in for a run this adapter is ending deliberately.
    finishAs(state, "cancelled");
    const stopped = await state.providerProcess.stop().catch(() => undefined);
    // Publish the terminal event BEFORE the cleanup await: the stream's end is
    // racing this path, and the event is the one thing a caller is waiting on.
    if (stopped === undefined) {
      state.queue.push(event(now, "session_error", "failed"));
      state.queue.close();
      await state.cleanup();
      return { ok: false, reason: "invalid_input" };
    }
    state.queue.push(event(now, "session_finished", "cancelled"));
    state.queue.close();
    await state.cleanup();
    return {
      ok: true,
      value: { runId: state.run.runId, state: "cancelled", graceful: false },
    };
  };

  return {
    providerId: "claude-code",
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
