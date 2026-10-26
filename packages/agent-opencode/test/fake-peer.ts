import { PassThrough } from "node:stream";
import type { AgentLaunch, LaunchedAgentProcess } from "@codehaven/agent-core";

/**
 * A provider on the other end of the pipe, scripted.
 *
 * The adapter is proved against this, not against the real binary: the tests
 * must run on a machine where OpenCode is not installed, and a test that needs
 * the network to reach a hosted model proves something else besides.
 *
 * What it answers is what `docs/compatibility/opencode-acp.md` recorded a real
 * OpenCode 2.0.32 answering.
 */

export type FakePeerOptions = {
  /** The `session/update` kinds to emit while the prompt is running. */
  readonly updates: readonly Record<string, unknown>[];
  /** The `stopReason` the prompt answers with. Defaults to `end_turn`. */
  readonly stopReason?: string;
  /** Ask for permission mid-run, which this adapter's manifest denies. */
  readonly requestPermission?: boolean;
  /** Wait for `session/cancel` before answering the prompt. */
  readonly waitForCancel?: boolean;
  /** Wait for `session/cancel` and then ignore it, as a stuck provider would. */
  readonly ignoreCancel?: boolean;
  /**
   * Die mid-run without answering the prompt, after this many updates.
   *
   * Any defined value kills the run: the number only chooses how many of the
   * scripted updates precede the death, and a value past all of them dies after
   * the last one rather than reaching the stop reason.
   */
  readonly crashAfterUpdates?: number;
  /** The exit code reported when the child ends. */
  readonly exitCode?: number;
  /** End the output without answering the prompt, as a closed pipe does. */
  readonly closeWithoutStop?: boolean;
};

export type FakePeer = {
  readonly launch: AgentLaunch;
  /** Every frame the adapter wrote, parsed, in the order it arrived. */
  readonly frames: readonly Record<string, unknown>[];
  /** What `launch` was called with, and how many times. */
  readonly launchInput: {
    readonly executable: string;
    readonly args: readonly string[];
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly calls: number;
  };
  /** True once the client answered a `session/request_permission`. */
  readonly permissionAnswered: boolean;
  /** True once the adapter killed the process. */
  readonly killed: boolean;
};

const SESSION_ID = "ses_test";

const frame = (value: Record<string, unknown>): string => `${JSON.stringify(value)}\n`;

export const startFakePeer = (options: FakePeerOptions): FakePeer => {
  const frames: Record<string, unknown>[] = [];
  let launchInput: FakePeer["launchInput"] = {
    executable: "",
    args: [],
    cwd: "",
    env: {},
    calls: 0,
  };
  let permissionAnswered = false;
  let killed = false;

  const launch: AgentLaunch = async (input): Promise<LaunchedAgentProcess> => {
    launchInput = {
      executable: input.executable,
      args: [...input.args],
      cwd: input.cwd,
      env: { ...input.env },
      calls: launchInput.calls + 1,
    };

    const toAgent = new PassThrough();
    const fromAgent = new PassThrough();
    let nextRequestId = 100;
    let answerPrompt: ((reason: string) => void) | undefined;
    let ended = false;

    let resolveExited: (value: { code: number | null; signal: string | null }) => void = () => {};
    const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
      resolveExited = resolve;
    });

    const end = (code: number | null): void => {
      if (ended) {
        return;
      }
      ended = true;
      fromAgent.end();
      resolveExited({ code, signal: null });
    };

    toAgent.on("error", () => {});
    fromAgent.on("error", () => {});

    const answer = (id: unknown, result: unknown): void => {
      if (!ended && typeof id === "number") {
        fromAgent.write(frame({ jsonrpc: "2.0", id, result }));
      }
    };

    const emit = (update: Record<string, unknown>, count: number): boolean => {
      fromAgent.write(
        frame({ jsonrpc: "2.0", method: "session/update", params: { sessionId: SESSION_ID, update } }),
      );
      return options.crashAfterUpdates !== undefined && count >= options.crashAfterUpdates;
    };

    const runPrompt = (id: unknown): void => {
      let count = 0;
      for (const update of options.updates) {
        count += 1;
        if (emit(update, count)) {
          // The provider dies mid-run: no stop reason will ever arrive.
          end(options.exitCode ?? 1);
          return;
        }
      }
      if (options.crashAfterUpdates !== undefined) {
        // Died before it could answer: no stop reason will ever arrive.
        end(options.exitCode ?? 1);
        return;
      }
      if (options.requestPermission) {
        nextRequestId += 1;
        const requestId = nextRequestId;
        fromAgent.write(
          frame({
            jsonrpc: "2.0",
            id: requestId,
            method: "session/request_permission",
            params: {
              sessionId: SESSION_ID,
              toolCall: { title: "Run tests" },
              options: [
                { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
                { optionId: "reject_once", name: "Reject", kind: "reject_once" },
              ],
            },
          }),
        );
        answerPrompt = (reason) => answer(id, { stopReason: reason });
        return;
      }
      if (options.closeWithoutStop) {
        end(options.exitCode ?? 0);
        return;
      }
      if (options.waitForCancel === true || options.ignoreCancel === true) {
        // `ignoreCancel` alone still means "hold the prompt open": a provider
        // that answers before anyone cancels cannot be tested for ignoring it.
        answerPrompt = (reason) => answer(id, { stopReason: reason });
        return;
      }
      answer(id, { stopReason: options.stopReason ?? "end_turn" });
    };

    let buffered = "";
    toAgent.setEncoding("utf8");
    toAgent.on("data", (chunk: string) => {
      buffered += chunk;
      let index = buffered.indexOf("\n");
      while (index >= 0) {
        const line = buffered.slice(0, index);
        buffered = buffered.slice(index + 1);
        if (line.length > 0) {
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(line) as Record<string, unknown>;
          } catch {
            index = buffered.indexOf("\n");
            continue;
          }
          frames.push(parsed);
          const method = parsed.method;
          if (typeof method === "string") {
            switch (method) {
              case "initialize":
                answer(parsed.id, {
                  protocolVersion: 1,
                  agentCapabilities: { loadSession: true, sessionCapabilities: {} },
                  agentInfo: { name: "OpenCode", version: "2.0.32" },
                });
                break;
              case "session/new":
                answer(parsed.id, { sessionId: SESSION_ID });
                break;
              case "session/load":
                answer(parsed.id, { sessionId: SESSION_ID });
                break;
              case "session/prompt":
                runPrompt(parsed.id);
                break;
              case "session/cancel":
                if (answerPrompt !== undefined && options.ignoreCancel !== true) {
                  const answerOnce = answerPrompt;
                  answerPrompt = undefined;
                  answerOnce("cancelled");
                }
                break;
              default:
                break;
            }
          } else if (typeof parsed.id === "number" && permissionAnswered === false) {
            // A response from the client, and the only request this fixture makes.
            permissionAnswered = true;
            if (answerPrompt !== undefined && options.waitForCancel !== true) {
              const answerOnce = answerPrompt;
              answerPrompt = undefined;
              answerOnce(options.stopReason ?? "end_turn");
            }
          }
        }
        index = buffered.indexOf("\n");
      }
    });

    return {
      processId: "fake-process",
      input: toAgent,
      output: fromAgent,
      exited,
      kill: () => {
        killed = true;
        end(null);
      },
    };
  };

  return {
    launch,
    get frames() {
      return frames;
    },
    get launchInput() {
      return launchInput;
    },
    get permissionAnswered() {
      return permissionAnswered;
    },
    get killed() {
      return killed;
    },
  };
};
