import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import {
  type AgentDetection,
  type AgentPollPayload,
  type AgentPollResult,
  type AgentSendPayload,
  type AgentStartPayload,
  type AgentStartResult,
  type AgentStopPayload,
  type AgentStopResult,
  agentDetectionResultSchema,
  agentPollResultSchema,
  agentSendResultSchema,
  agentStartResultSchema,
  agentStopResultSchema,
  BRIDGE_MAX_MESSAGE_BYTES,
  BRIDGE_PROTOCOL_VERSION,
  type BridgeCommand,
  type BridgeResponse,
  type BridgeSessionFile,
  type BridgeWorkspace,
  bridgeResponseSchema,
  bridgeSessionFileSchema,
  ContractValidationError,
  type GitIdentityResult,
  type GitStatusResult,
  gitIdentityResultSchema,
  gitStatusResultSchema,
  handshakeResultSchema,
  type ProcessLaunchResult,
  type ProcessStopResult,
  type ProviderId,
  parseContract,
  processLaunchResultSchema,
  processStopResultSchema,
  workspaceListResultSchema,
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
  gitIdentity(workspaceId: string): Promise<GitIdentityResult>;
  /** Whether this machine has the provider. "No" is an answer, not an error. */
  agentDetect(providerId: ProviderId): Promise<AgentDetection>;
  agentStart(input: AgentStartPayload): Promise<AgentStartResult>;
  agentPoll(input: AgentPollPayload): Promise<AgentPollResult>;
  agentSend(input: AgentSendPayload): Promise<void>;
  agentStop(input: AgentStopPayload): Promise<AgentStopResult>;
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
          : new BridgeError(envelope.code, envelope.message, envelope.correlationId),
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

  const gitIdentity = async (workspaceId: string): Promise<GitIdentityResult> => {
    const payload = await request("git.identity", { workspaceId });
    return parseResult(() => parseContract(gitIdentityResultSchema, payload));
  };

  // The agent commands take the contract's own payload types: unlike a launch,
  // there is nothing for the client to compose, and a second input shape would
  // be a second rule for what a start is.
  const agentDetect = async (providerId: ProviderId): Promise<AgentDetection> => {
    const payload = await request("agent.detect", { providerId });
    return parseResult(() => parseContract(agentDetectionResultSchema, payload));
  };

  const agentStart = async (input: AgentStartPayload): Promise<AgentStartResult> => {
    const payload = await request("agent.start", input);
    return parseResult(() => parseContract(agentStartResultSchema, payload));
  };

  const agentPoll = async (input: AgentPollPayload): Promise<AgentPollResult> => {
    const payload = await request("agent.poll", input);
    return parseResult(() => parseContract(agentPollResultSchema, payload));
  };

  const agentSend = async (input: AgentSendPayload): Promise<void> => {
    const payload = await request("agent.send", input);
    // The answer carries nothing, but it is still checked: a bridge that
    // answered with a shape the protocol does not allow has failed.
    parseResult(() => parseContract(agentSendResultSchema, payload));
  };

  const agentStop = async (input: AgentStopPayload): Promise<AgentStopResult> => {
    const payload = await request("agent.stop", input);
    return parseResult(() => parseContract(agentStopResultSchema, payload));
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
    agentDetect,
    agentStart,
    agentPoll,
    agentSend,
    agentStop,
    close,
  };
};
