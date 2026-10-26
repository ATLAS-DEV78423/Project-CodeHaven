import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import {
  BRIDGE_MAX_MESSAGE_BYTES,
  BRIDGE_PROTOCOL_VERSION,
  type BridgeResponse,
  bridgeRequestSchema,
  type ErrorCode,
  gitIdentityResultSchema,
  gitStatusResultSchema,
  handshakeResultSchema,
  type Logger,
  parseContract,
  processLaunchResultSchema,
  processStopResultSchema,
  workspaceListResultSchema,
} from "@codehaven/contracts";
import { tokensMatch } from "./auth.ts";
import { gitIdentity, gitStatus } from "./commands/git.ts";
import { ProcessRegistry, ProcessSpawnError, type StoppedProcess } from "./process-registry.ts";
import type { WorkspaceRegistry } from "./workspace.ts";

/** The version the bridge reports in a handshake and in the session file. */
export const BRIDGE_VERSION = "0.1.0";

/** The bridge's socket server. */
export interface BridgeServer {
  listen: (socketPath: string) => Promise<void>;
  close: () => Promise<void>;
}

interface ConnectionState {
  authenticated: boolean;
}

/** The request id of a frame, or a generated one when the frame carries none. */
const readId = (frame: unknown): string => {
  if (typeof frame === "object" && frame !== null) {
    const id = (frame as { id?: unknown }).id;
    if (typeof id === "string" && id.length > 0 && id.length <= 64) {
      return id;
    }
  }
  return randomUUID();
};

/**
 * The token of a handshake frame, however malformed the frame is.
 *
 * The strict request schema accepts any positive protocol version, so the
 * version is compared in the strict path. A frame whose shape cannot be parsed
 * at all is still refused on its token: a wrong token never reaches a handler.
 */
const readHandshakeToken = (frame: unknown): string | null => {
  if (typeof frame !== "object" || frame === null) {
    return null;
  }
  const command = (frame as { command?: unknown }).command;
  if (command !== "handshake") {
    return null;
  }
  const payload = (frame as { payload?: unknown }).payload;
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const token = (payload as { token?: unknown }).token;
  return typeof token === "string" ? token : null;
};

/** True when `candidate` is `root` itself or lies inside it. */
const isInside = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

/**
 * The bridge's NDJSON server.
 *
 * A connection that has not completed a handshake reaches no handler. The
 * server owns the launched processes, so closing it terminates them.
 */
export const createBridgeServer = (options: {
  token: string;
  workspaces: WorkspaceRegistry;
  logger: Logger;
}): BridgeServer => {
  const { token, workspaces, logger } = options;
  const processes = new ProcessRegistry();
  const sockets = new Set<Socket>();
  let server: Server | undefined;

  const send = (socket: Socket, response: BridgeResponse): void => {
    socket.write(`${JSON.stringify(response)}\n`);
  };

  const refuse = (
    socket: Socket,
    id: string,
    code: ErrorCode,
    message: string,
    close: boolean,
  ): void => {
    send(socket, { id, status: "error", error: { code, message } });
    logger.warn("bridge.request.refused", { code });
    if (close) {
      socket.end();
    }
  };

  const handleFrame = async (
    socket: Socket,
    state: ConnectionState,
    line: string,
  ): Promise<void> => {
    if (line.trim() === "") {
      return;
    }
    if (Buffer.byteLength(line, "utf8") > BRIDGE_MAX_MESSAGE_BYTES) {
      refuse(socket, randomUUID(), "invalid_request", "the frame is longer than the limit", true);
      return;
    }

    let frame: unknown;
    try {
      frame = JSON.parse(line);
    } catch {
      refuse(socket, randomUUID(), "invalid_request", "the frame is not valid JSON", false);
      return;
    }

    const id = readId(frame);
    const request = bridgeRequestSchema.safeParse(frame);
    if (!request.success) {
      // A frame whose shape cannot be parsed at all is still refused on its
      // token: a wrong token never reaches a handler.
      const presented = readHandshakeToken(frame);
      if (presented !== null && !tokensMatch(token, presented)) {
        refuse(socket, id, "unauthorized", "the handshake token is not valid", true);
        return;
      }
      refuse(socket, id, "invalid_request", "the frame is not a valid bridge request", false);
      return;
    }

    const { command, payload } = request.data;
    const requestId = request.data.id;
    if (command !== "handshake" && !state.authenticated) {
      refuse(socket, requestId, "unauthorized", "the connection must handshake first", true);
      return;
    }

    try {
      switch (command) {
        case "handshake": {
          if (!tokensMatch(token, payload.token)) {
            refuse(socket, requestId, "unauthorized", "the handshake token is not valid", true);
            return;
          }
          if (payload.protocolVersion !== BRIDGE_PROTOCOL_VERSION) {
            refuse(socket, requestId, "unsupported", "the protocol version is not supported", true);
            return;
          }
          const result = parseContract(handshakeResultSchema, {
            protocolVersion: BRIDGE_PROTOCOL_VERSION,
            bridgeVersion: BRIDGE_VERSION,
            workspaces: workspaces.workspaces,
          });
          state.authenticated = true;
          send(socket, { id: requestId, status: "ok", payload: result });
          logger.info("bridge.handshake.accepted", { count: result.workspaces.length });
          return;
        }
        case "workspace.list": {
          const result = parseContract(workspaceListResultSchema, {
            workspaces: workspaces.workspaces,
          });
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "process.launch": {
          const workspace = workspaces.workspaces.find(
            (entry) => entry.workspaceId === payload.workspaceId,
          );
          if (workspace === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          // The command is read from the approval and from nowhere else: what a
          // person approved and what this process starts are one object.
          const { executable, args, cwd } = payload.approval;
          const resolved = workspaces.resolveCwd(payload.workspaceId, cwd);
          if (resolved === null) {
            refuse(
              socket,
              requestId,
              "invalid_request",
              "the cwd is outside the approved workspace",
              false,
            );
            return;
          }
          // Both sides are resolved through the filesystem: a workspace root
          // reached through a symlink must not fail every containment check,
          // and a symlink inside the root must not smuggle a cwd out of it.
          let realRoot: string;
          let realCwd: string;
          try {
            realRoot = realpathSync(workspace.root);
            realCwd = realpathSync(resolved);
          } catch {
            refuse(socket, requestId, "invalid_request", "the cwd does not exist", false);
            return;
          }
          if (!isInside(realRoot, realCwd)) {
            refuse(
              socket,
              requestId,
              "invalid_request",
              "the cwd is outside the approved workspace",
              false,
            );
            return;
          }
          const launched = processes.launch({
            executable,
            args,
            cwd: realCwd,
            // The declared environment, never the bridge's: a child that
            // inherited this process's environment would inherit every
            // credential exported into it.
            env: payload.env,
            logger,
          });
          try {
            await processes.waitForSpawn(launched.processId);
          } catch (error) {
            const code = error instanceof ProcessSpawnError ? error.code : "internal";
            refuse(socket, requestId, code, "the process could not be started", false);
            return;
          }
          const result = parseContract(processLaunchResultSchema, launched);
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "process.stop": {
          if (!processes.has(payload.processId)) {
            refuse(socket, requestId, "not_found", "the process is not known", false);
            return;
          }
          let stopped: StoppedProcess;
          try {
            stopped = await processes.stop(payload.processId);
          } catch (error) {
            const code =
              error instanceof ProcessSpawnError && error.code === "not_found"
                ? "not_found"
                : "internal";
            refuse(socket, requestId, code, "the process could not be stopped", false);
            return;
          }
          const result = parseContract(processStopResultSchema, stopped);
          send(socket, { id: requestId, status: "ok", payload: result });
          logger.info("bridge.process.stopped", {
            processId: result.processId,
            exitCode: result.exitCode,
          });
          return;
        }
        case "git.status": {
          const workspace = workspaces.workspaces.find(
            (entry) => entry.workspaceId === payload.workspaceId,
          );
          if (workspace === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const status = await gitStatus(workspace.root);
          const result = parseContract(gitStatusResultSchema, {
            workspaceId: payload.workspaceId,
            repositoryRoot: status.repositoryRoot,
            branch: status.branch,
            head: status.head,
          });
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.identity": {
          const workspace = workspaces.workspaces.find(
            (entry) => entry.workspaceId === payload.workspaceId,
          );
          if (workspace === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          // The identity is derived from the checkout and canonicalized before
          // it is validated, so a credential-bearing remote cannot be in the
          // payload that leaves this process — the schema would refuse it.
          const identity = await gitIdentity(workspace.root);
          const result = parseContract(gitIdentityResultSchema, {
            workspaceId: payload.workspaceId,
            identity,
          });
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        default: {
          // A command the contract knows but this server does not answer is
          // refused, so the client never waits for a response that never comes.
          refuse(socket, requestId, "invalid_request", "the command is not supported", false);
          return;
        }
      }
    } catch (error) {
      logger.error("bridge.request.failed", {
        errorClass: error instanceof Error ? error.name : "unknown",
      });
      refuse(socket, requestId, "internal", "the request could not be completed", false);
    }
  };

  const handleConnection = (socket: Socket): void => {
    sockets.add(socket);
    const state: ConnectionState = { authenticated: false };
    let buffered = "";
    // The frames of one connection are answered in the order they arrive.
    let queue: Promise<void> = Promise.resolve();
    const enqueue = (task: () => void | Promise<void>): void => {
      queue = queue.then(task).catch((error: unknown) => {
        logger.error("bridge.frame.failed", {
          errorClass: error instanceof Error ? error.name : "unknown",
        });
      });
    };
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffered += chunk;
      let index = buffered.indexOf("\n");
      while (index >= 0) {
        const line = buffered.slice(0, index);
        buffered = buffered.slice(index + 1);
        enqueue(() => handleFrame(socket, state, line));
        index = buffered.indexOf("\n");
      }
      if (Buffer.byteLength(buffered, "utf8") > BRIDGE_MAX_MESSAGE_BYTES) {
        buffered = "";
        enqueue(() =>
          refuse(
            socket,
            randomUUID(),
            "invalid_request",
            "the frame is longer than the limit",
            true,
          ),
        );
      }
    });
    socket.on("error", () => {
      socket.destroy();
    });
    socket.on("close", () => {
      sockets.delete(socket);
    });
  };

  const listen = (socketPath: string): Promise<void> =>
    new Promise((resolve, reject) => {
      const created = createServer();
      const onError = (error: Error): void => {
        created.off("listening", onListening);
        reject(error);
      };
      const onListening = (): void => {
        created.off("error", onError);
        created.on("error", (error: Error) => {
          logger.error("bridge.server.error", { errorClass: error.name });
        });
        resolve();
      };
      created.once("error", onError);
      created.once("listening", onListening);
      created.on("connection", handleConnection);
      server = created;
      created.listen(socketPath);
    });

  const close = async (): Promise<void> => {
    for (const socket of sockets) {
      socket.destroy();
    }
    sockets.clear();
    const created = server;
    server = undefined;
    if (created?.listening === true) {
      await new Promise<void>((resolve) => {
        created.close(() => resolve());
      });
    }
    await processes.terminateAll();
  };

  return { listen, close };
};
