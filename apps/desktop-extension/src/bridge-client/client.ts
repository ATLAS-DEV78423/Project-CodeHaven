import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import {
  type AgentLaunchResult,
  type AgentStopResult,
  type ApplyPayload,
  type ApplyResult,
  agentLaunchResultSchema,
  agentStopResultSchema,
  applyPayloadSchema,
  applyResultSchema,
  BRIDGE_MAX_MESSAGE_BYTES,
  BRIDGE_PROTOCOL_VERSION,
  type BridgeAgentEvent,
  type BridgeCommand,
  type BridgeResponse,
  type BridgeSessionFile,
  type BridgeWorkspace,
  bridgeAgentEventSchema,
  bridgeResponseSchema,
  bridgeSessionFileSchema,
  ContractValidationError,
  type GitDiffPayload,
  type GitDiffResult,
  type GitIdentityResult,
  type GitMergePreviewPayload,
  type GitMergePreviewResult,
  type GitStatusResult,
  gitDiffPayloadSchema,
  gitDiffResultSchema,
  gitIdentityResultSchema,
  gitMergePreviewPayloadSchema,
  gitMergePreviewResultSchema,
  gitStatusResultSchema,
  handshakeResultSchema,
  type LaneStatePayload,
  type LaneStateResult,
  laneStatePayloadSchema,
  laneStateResultSchema,
  type ProcessLaunchResult,
  type ProcessStopResult,
  parseContract,
  processLaunchResultSchema,
  processStopResultSchema,
  type SnapshotCreatePayload,
  type SnapshotCreateResult,
  type SnapshotFetchPayload,
  type SnapshotFetchResult,
  type SnapshotPushPayload,
  type SnapshotPushResult,
  snapshotCreatePayloadSchema,
  snapshotCreateResultSchema,
  snapshotFetchPayloadSchema,
  snapshotFetchResultSchema,
  snapshotPushPayloadSchema,
  snapshotPushResultSchema,
  type WorkspaceId,
  type WorktreeCreatePayload,
  type WorktreeCreateResult,
  type WorktreeListResult,
  type WorktreeRemovePayload,
  type WorktreeRemoveResult,
  workspaceListResultSchema,
  worktreeCreatePayloadSchema,
  worktreeCreateResultSchema,
  worktreeListPayloadSchema,
  worktreeListResultSchema,
  worktreeRemovePayloadSchema,
  worktreeRemoveResultSchema,
} from "@codehaven/contracts";
import { BridgeError } from "./errors.ts";

/** The deadline for connecting, for the handshake, and for every request. */
const DEFAULT_TIMEOUT_MS = 10_000;

/** The version the client reports when the caller names none. */
const DEFAULT_CLIENT_VERSION = "0.1.0";

/** What a launch carries. */
export interface LaunchProcessInput {
  workspaceId: string;
  executable: string;
  args: string[];
  cwd: string;
  /** The environment to pass. Nothing is inherited from this process. */
  env: Record<string, string>;
}

/** The client's view of a bridge. */
export interface BridgeClient {
  listWorkspaces(): Promise<BridgeWorkspace[]>;
  launchProcess(input: LaunchProcessInput): Promise<ProcessLaunchResult>;
  stopProcess(processId: string): Promise<ProcessStopResult>;
  gitStatus(workspaceId: string): Promise<GitStatusResult>;
  /**
   * Which repository an approved root is a checkout of.
   *
   * Addressed by the id this bridge minted for that root: the tenant's control
   * plane id is a different value with the same shape, and the registry answers
   * nothing for it, so the brand on the parameter is what keeps the two spaces
   * apart at the call site.
   */
  gitIdentity(workspaceId: WorkspaceId): Promise<GitIdentityResult>;
  gitDiff(input: GitDiffPayload): Promise<GitDiffResult>;
  /** Commit a lane worktree into an immutable local snapshot ref. */
  createSnapshot(input: SnapshotCreatePayload): Promise<SnapshotCreateResult>;
  pushSnapshot(input: SnapshotPushPayload): Promise<SnapshotPushResult>;
  fetchSnapshot(input: SnapshotFetchPayload): Promise<SnapshotFetchResult>;
  /** Three-way merge a snapshot into another lane's worktree; nothing is committed. */
  applySnapshot(input: ApplyPayload): Promise<ApplyResult>;
  /** Compute that merge without performing it; the lane is left untouched. */
  gitMergePreview(input: GitMergePreviewPayload): Promise<GitMergePreviewResult>;
  /** Whether a lane is mid-merge, and which paths still conflict in it. */
  gitLaneState(input: LaneStatePayload): Promise<LaneStateResult>;
  createWorktree(input: WorktreeCreatePayload): Promise<WorktreeCreateResult>;
  listWorktrees(workspaceId: string): Promise<WorktreeListResult>;
  removeWorktree(input: WorktreeRemovePayload): Promise<WorktreeRemoveResult>;
  /** Start an interactive agent process; the same approval shape as a launch. */
  launchAgent(input: LaunchProcessInput): Promise<AgentLaunchResult>;
  /** Write one line to the agent's stdin. */
  writeAgent(agentId: string, line: string): Promise<void>;
  /** Close the agent's stdin: the run will read no more input. */
  endAgentInput(agentId: string): Promise<void>;
  /** Stop the agent, or observe the exit it already had. */
  stopAgent(agentId: string): Promise<AgentStopResult>;
  /**
   * Receive the agent's output and exit frames.
   *
   * The returned function unsubscribes. A connection that ends emits one
   * `agent.exit` with a null exit code and signal for every agent it started:
   * "the bridge went away" is not the same fact as "the agent exited 0".
   */
  onAgentEvent(listener: (event: BridgeAgentEvent) => void): () => void;
  close(): Promise<void>;
}

interface PendingRequest {
  resolve: (payload: unknown) => void;
  reject: (error: Error) => void;
}

/**
 * Validate a payload against its contract.
 *
 * A payload the contract rejects is an internal failure: the bridge answered
 * something the protocol does not allow.
 */
const parseResult = <T>(parse: () => T): T => {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ContractValidationError) {
      throw new BridgeError(
        "internal",
        "the bridge sent a payload that does not match the contract",
      );
    }
    throw error;
  }
};

const parseRequest = <T>(parse: () => T): T => {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ContractValidationError) {
      throw new BridgeError("invalid_request", "the request does not match the contract");
    }
    throw error;
  }
};

/**
 * Read the session file and check that this client can speak to the bridge.
 *
 * A missing file is `not_found`. The protocol version is read before the
 * contract, because the contract only accepts the current version and would
 * call an older file malformed rather than unsupported.
 */
const readSessionFile = (sessionFilePath: string): BridgeSessionFile => {
  let content: string;
  try {
    content = readFileSync(sessionFilePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new BridgeError("not_found", "the bridge session file was not found");
    }
    throw new BridgeError("internal", "the bridge session file could not be read");
  }

  let file: unknown;
  try {
    file = JSON.parse(content);
  } catch {
    throw new BridgeError("internal", "the bridge session file is not valid JSON");
  }

  const version =
    typeof file === "object" && file !== null
      ? (file as { protocolVersion?: unknown }).protocolVersion
      : undefined;
  if (version !== undefined && version !== BRIDGE_PROTOCOL_VERSION) {
    throw new BridgeError("unsupported", "the bridge protocol version is not supported");
  }

  return parseResult(() => parseContract(bridgeSessionFileSchema, file));
};

/**
 * Open the socket and wait for the connection.
 *
 * A bridge that is not there is an internal failure: the client cannot tell a
 * stopped bridge from a wrong path.
 */
const openSocket = (socketPath: string, timeoutMs: number): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const socket = connect(socketPath);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      reject(new BridgeError("internal", "the bridge did not answer in time"));
    }, timeoutMs);
    // The handler stays attached: a socket that fails later must never take
    // the process down with an unhandled error event.
    socket.on("error", () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(new BridgeError("internal", "the bridge could not be reached"));
    });
    socket.once("connect", () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(socket);
    });
  });

/**
 * Connect to the bridge, prove the token, and return a client.
 *
 * The session file carries the socket path and the one-time token. The
 * handshake proves the token before any other command is sent, so a client
 * that cannot authenticate never reaches a handler.
 */
export const connectBridge = async (options: {
  sessionFilePath: string;
  timeoutMs?: number;
  clientVersion?: string;
}): Promise<BridgeClient> => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const clientVersion = options.clientVersion ?? DEFAULT_CLIENT_VERSION;
  const session = readSessionFile(options.sessionFilePath);
  const socket = await openSocket(session.socketPath, timeoutMs);

  const pending = new Map<string, PendingRequest>();
  const agentListeners = new Set<(event: BridgeAgentEvent) => void>();
  const runningAgents = new Set<string>();
  let closed = false;
  let buffered = "";

  const failPending = (error: Error): void => {
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.reject(error);
    }
  };

  const handleFrame = (line: string): void => {
    let frame: unknown;
    try {
      frame = JSON.parse(line);
    } catch {
      failPending(new BridgeError("internal", "the bridge sent a frame that is not valid JSON"));
      socket.destroy();
      return;
    }
    // A notification carries no request id; it is the bridge pushing agent
    // output or an exit, so it is dispatched instead of settled.
    if (
      typeof frame === "object" &&
      frame !== null &&
      typeof (frame as { event?: unknown }).event === "string"
    ) {
      let event: BridgeAgentEvent;
      try {
        event = parseContract(bridgeAgentEventSchema, frame);
      } catch {
        failPending(
          new BridgeError(
            "internal",
            "the bridge sent an agent frame that does not match the contract",
          ),
        );
        socket.destroy();
        return;
      }
      if (event.event === "agent.exit") {
        runningAgents.delete(event.agentId);
      }
      for (const listener of agentListeners) {
        listener(event);
      }
      return;
    }
    let response: BridgeResponse;
    try {
      response = parseContract(bridgeResponseSchema, frame);
    } catch {
      failPending(
        new BridgeError("internal", "the bridge sent a frame that does not match the contract"),
      );
      socket.destroy();
      return;
    }
    const entry = pending.get(response.id);
    if (entry === undefined) {
      return;
    }
    pending.delete(response.id);
    if (response.status === "error") {
      const envelope = response.error;
      entry.reject(
        envelope === undefined
          ? new BridgeError("internal", "the bridge refused the request without a reason")
          : new BridgeError(
              envelope.code,
              envelope.message,
              envelope.correlationId,
              envelope.details,
            ),
      );
      return;
    }
    entry.resolve(response.payload ?? {});
  };

  /**
   * Refuse a frame that is longer than the limit.
   *
   * The bridge caps its own frames at the same size, so a frame this long is
   * one the bridge must never send: it is refused whole, whether it arrived
   * complete or is still growing.
   */
  const refuseOversized = (): void => {
    buffered = "";
    failPending(
      new BridgeError("internal", "the bridge sent a frame that is longer than the limit"),
    );
    socket.destroy();
  };

  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    buffered += chunk;
    let index = buffered.indexOf("\n");
    while (index >= 0) {
      const line = buffered.slice(0, index);
      buffered = buffered.slice(index + 1);
      if (line.trim() !== "") {
        // A finished frame is measured before it is handled, the same way the
        // bridge measures a finished frame it receives.
        if (Buffer.byteLength(line, "utf8") > BRIDGE_MAX_MESSAGE_BYTES) {
          refuseOversized();
          return;
        }
        handleFrame(line);
      }
      index = buffered.indexOf("\n");
    }
    // A frame that never ends would grow the buffer without bound.
    if (Buffer.byteLength(buffered, "utf8") > BRIDGE_MAX_MESSAGE_BYTES) {
      refuseOversized();
    }
  });
  socket.on("close", () => {
    closed = true;
    failPending(new BridgeError("internal", "the bridge connection was closed"));
    // The agents this client started can no longer report an exit. Saying so
    // is better than a wait that never settles, and null/null cannot be
    // mistaken for a clean run.
    for (const agentId of runningAgents) {
      for (const listener of agentListeners) {
        listener({ event: "agent.exit", agentId, exitCode: null, signal: null });
      }
    }
    runningAgents.clear();
  });

  /** Send one frame and settle on the response that carries the same id. */
  const request = async (command: BridgeCommand, payload: unknown): Promise<unknown> => {
    if (closed) {
      throw new BridgeError("internal", "the bridge client is closed");
    }
    const id = randomUUID();
    const frame = `${JSON.stringify({ id, command, payload })}\n`;
    // A frame the bridge would refuse as oversized is refused here instead:
    // the frame is never written, and the connection stays open.
    if (Buffer.byteLength(frame, "utf8") > BRIDGE_MAX_MESSAGE_BYTES) {
      throw new BridgeError(
        "invalid_request",
        "the request is longer than the bridge's frame limit",
      );
    }
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new BridgeError("internal", "the bridge did not answer in time"));
      }, timeoutMs);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      socket.write(frame);
    });
  };

  try {
    const handshake = await request("handshake", {
      token: session.token,
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      clientVersion,
    });
    parseResult(() => parseContract(handshakeResultSchema, handshake));
  } catch (error) {
    socket.destroy();
    throw error;
  }

  const listWorkspaces = async (): Promise<BridgeWorkspace[]> => {
    const payload = await request("workspace.list", {});
    return parseResult(() => parseContract(workspaceListResultSchema, payload)).workspaces;
  };

  const launchProcess = async (input: LaunchProcessInput): Promise<ProcessLaunchResult> => {
    const payload = await request("process.launch", {
      workspaceId: input.workspaceId,
      env: input.env,
      // The approval is built from the same values that are sent, so the
      // command a surface displayed and the command the bridge starts cannot
      // be two different commands.
      approval: {
        approvedAt: new Date().toISOString(),
        approvedBy: "user",
        executable: input.executable,
        args: input.args,
        cwd: input.cwd,
      },
    });
    return parseResult(() => parseContract(processLaunchResultSchema, payload));
  };

  const stopProcess = async (processId: string): Promise<ProcessStopResult> => {
    const payload = await request("process.stop", { processId });
    return parseResult(() => parseContract(processStopResultSchema, payload));
  };

  const gitStatus = async (workspaceId: string): Promise<GitStatusResult> => {
    const payload = await request("git.status", { workspaceId });
    return parseResult(() => parseContract(gitStatusResultSchema, payload));
  };

  const gitIdentity = async (workspaceId: WorkspaceId): Promise<GitIdentityResult> => {
    const payload = await request("git.identity", { workspaceId });
    return parseResult(() => parseContract(gitIdentityResultSchema, payload));
  };

  const gitDiff = async (input: GitDiffPayload): Promise<GitDiffResult> => {
    const requestPayload = parseRequest(() => parseContract(gitDiffPayloadSchema, input));
    const payload = await request("git.diff", requestPayload);
    return parseResult(() => parseContract(gitDiffResultSchema, payload));
  };

  const createSnapshot = async (input: SnapshotCreatePayload): Promise<SnapshotCreateResult> => {
    const requestPayload = parseRequest(() => parseContract(snapshotCreatePayloadSchema, input));
    const payload = await request("git.snapshot.create", requestPayload);
    return parseResult(() => parseContract(snapshotCreateResultSchema, payload));
  };

  const pushSnapshot = async (input: SnapshotPushPayload): Promise<SnapshotPushResult> => {
    const requestPayload = parseRequest(() => parseContract(snapshotPushPayloadSchema, input));
    const payload = await request("git.push", requestPayload);
    return parseResult(() => parseContract(snapshotPushResultSchema, payload));
  };

  const fetchSnapshot = async (input: SnapshotFetchPayload): Promise<SnapshotFetchResult> => {
    const requestPayload = parseRequest(() => parseContract(snapshotFetchPayloadSchema, input));
    const payload = await request("git.fetch", requestPayload);
    return parseResult(() => parseContract(snapshotFetchResultSchema, payload));
  };

  const applySnapshot = async (input: ApplyPayload): Promise<ApplyResult> => {
    const requestPayload = parseRequest(() => parseContract(applyPayloadSchema, input));
    const payload = await request("git.apply", requestPayload);
    return parseResult(() => parseContract(applyResultSchema, payload));
  };

  const gitMergePreview = async (input: GitMergePreviewPayload): Promise<GitMergePreviewResult> => {
    const requestPayload = parseRequest(() => parseContract(gitMergePreviewPayloadSchema, input));
    const payload = await request("git.merge.preview", requestPayload);
    return parseResult(() => parseContract(gitMergePreviewResultSchema, payload));
  };

  const gitLaneState = async (input: LaneStatePayload): Promise<LaneStateResult> => {
    const requestPayload = parseRequest(() => parseContract(laneStatePayloadSchema, input));
    const payload = await request("git.lane.state", requestPayload);
    return parseResult(() => parseContract(laneStateResultSchema, payload));
  };

  const createWorktree = async (input: WorktreeCreatePayload): Promise<WorktreeCreateResult> => {
    const requestPayload = parseRequest(() => parseContract(worktreeCreatePayloadSchema, input));
    const payload = await request("git.worktree.create", requestPayload);
    return parseResult(() => parseContract(worktreeCreateResultSchema, payload));
  };

  const listWorktrees = async (workspaceId: string): Promise<WorktreeListResult> => {
    const requestPayload = parseRequest(() =>
      parseContract(worktreeListPayloadSchema, { workspaceId }),
    );
    const payload = await request("git.worktree.list", requestPayload);
    return parseResult(() => parseContract(worktreeListResultSchema, payload));
  };

  const removeWorktree = async (input: WorktreeRemovePayload): Promise<WorktreeRemoveResult> => {
    const requestPayload = parseRequest(() => parseContract(worktreeRemovePayloadSchema, input));
    const payload = await request("git.worktree.remove", requestPayload);
    return parseResult(() => parseContract(worktreeRemoveResultSchema, payload));
  };

  const launchAgent = async (input: LaunchProcessInput): Promise<AgentLaunchResult> => {
    // The same approval the launch carries, built from the same values: what a
    // person approved and what the bridge starts cannot be two commands.
    const payload = await request("agent.launch", {
      workspaceId: input.workspaceId,
      env: input.env,
      approval: {
        approvedAt: new Date().toISOString(),
        approvedBy: "user",
        executable: input.executable,
        args: input.args,
        cwd: input.cwd,
      },
    });
    const result = parseResult(() => parseContract(agentLaunchResultSchema, payload));
    runningAgents.add(result.agentId);
    return result;
  };

  const writeAgent = async (agentId: string, line: string): Promise<void> => {
    await request("agent.write", { agentId, line });
  };

  const endAgentInput = async (agentId: string): Promise<void> => {
    await request("agent.endInput", { agentId });
  };

  const stopAgent = async (agentId: string): Promise<AgentStopResult> => {
    const payload = await request("agent.stop", { agentId });
    return parseResult(() => parseContract(agentStopResultSchema, payload));
  };

  const onAgentEvent = (listener: (event: BridgeAgentEvent) => void): (() => void) => {
    agentListeners.add(listener);
    return () => {
      agentListeners.delete(listener);
    };
  };

  const close = async (): Promise<void> => {
    closed = true;
    failPending(new BridgeError("internal", "the bridge client was closed"));
    await new Promise<void>((resolve) => {
      if (socket.destroyed) {
        resolve();
        return;
      }
      socket.end(() => resolve());
    });
  };

  return {
    listWorkspaces,
    launchProcess,
    stopProcess,
    gitStatus,
    gitIdentity,
    gitDiff,
    createSnapshot,
    pushSnapshot,
    fetchSnapshot,
    applySnapshot,
    gitMergePreview,
    gitLaneState,
    createWorktree,
    listWorktrees,
    removeWorktree,
    launchAgent,
    writeAgent,
    endAgentInput,
    stopAgent,
    onAgentEvent,
    close,
  };
};
