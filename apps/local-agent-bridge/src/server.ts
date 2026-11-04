import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import {
  AGENT_MAX_LINE_LENGTH,
  type AgentLaunchPayload,
  agentLaunchResultSchema,
  agentStopResultSchema,
  applyResultSchema,
  BRIDGE_MAX_MESSAGE_BYTES,
  BRIDGE_PROTOCOL_VERSION,
  type BridgeAgentEvent,
  type BridgeResponse,
  bridgeRequestSchema,
  type ErrorCode,
  type ErrorEnvelope,
  gitDiffResultSchema,
  gitIdentityResultSchema,
  gitMergePreviewResultSchema,
  gitStatusResultSchema,
  handshakeResultSchema,
  type Logger,
  laneStateResultSchema,
  parseContract,
  processLaunchResultSchema,
  processStopResultSchema,
  snapshotCreateResultSchema,
  snapshotFetchResultSchema,
  snapshotPushResultSchema,
  workspaceListResultSchema,
  worktreeCreateResultSchema,
  worktreeListResultSchema,
  worktreeRemoveResultSchema,
} from "@codehaven/contracts";
import { tokensMatch } from "./auth.ts";
import { createGitApplyManager, GitApplyError, type GitApplyManager } from "./commands/apply.ts";
import { gitIdentity, gitStatus } from "./commands/git.ts";
import {
  createGitSnapshotManager,
  GitSnapshotError,
  type GitSnapshotManager,
} from "./commands/snapshot.ts";
import {
  createGitTransportManager,
  GitTransportError,
  type GitTransportManager,
} from "./commands/transport.ts";
import {
  createGitWorktreeManager,
  GitWorktreeError,
  type GitWorktreeManager,
} from "./commands/worktree.ts";
import {
  type InteractiveProcess,
  ProcessRegistry,
  ProcessSpawnError,
  type StoppedProcess,
} from "./process-registry.ts";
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

/** One interactive agent process, and the connection that asked for it. */
interface RunningAgent {
  readonly process: InteractiveProcess;
  readonly socket: Socket;
  finished: boolean;
}

/** What an approved launch resolved to, or the refusal to send. */
type ApprovedCommand =
  | {
      readonly ok: true;
      readonly executable: string;
      readonly args: string[];
      readonly cwd: string;
    }
  | { readonly ok: false; readonly code: ErrorCode; readonly message: string };

const gitFailureResponse = (
  error: GitWorktreeError,
): Pick<ErrorEnvelope, "code" | "message" | "details"> => {
  switch (error.code) {
    case "dirty":
      return {
        code: "conflict",
        message: "the repository has uncommitted changes",
        details: { gitCode: "git_dirty" },
      };
    case "detached":
      return {
        code: "invalid_request",
        message: "the repository HEAD is not a usable branch",
        details: { gitCode: "git_stale" },
      };
    case "missing_object":
      return {
        code: "not_found",
        message: "the requested Git object was not found",
        details: { gitCode: "git_missing" },
      };
    case "stale_base":
      return {
        code: "conflict",
        message: "the repository base is stale",
        details: { gitCode: "git_stale" },
      };
    case "unsafe_path":
    case "unsafe_branch":
      return {
        code: "invalid_request",
        message: "the managed worktree is not safe",
        details: { gitCode: "git_unsafe" },
      };
    case "not_found":
      return { code: "not_found", message: "the managed worktree was not found" };
    case "recovery_required":
      return {
        code: "internal",
        message: "the Git operation requires recovery",
        details: { gitCode: "git_recovery_required" },
      };
    case "git_failed":
      return { code: "internal", message: "the local Git operation failed" };
  }
};

const snapshotFailureResponse = (
  error: GitSnapshotError,
): Pick<ErrorEnvelope, "code" | "message" | "details"> => {
  switch (error.code) {
    case "not_found":
      return { code: "not_found", message: "the lane worktree was not found" };
    case "missing_object":
      return {
        code: "not_found",
        message: "the requested Git object was not found",
        details: { gitCode: "git_missing" },
      };
    case "stale_base":
      return {
        code: "conflict",
        message: "the lane has moved past the base this snapshot names",
        details: { gitCode: "git_stale" },
      };
    case "empty_snapshot":
      return {
        code: "conflict",
        message: "the lane has nothing to snapshot",
        details: { gitCode: "git_dirty" },
      };
    case "unsafe_ref":
      return {
        code: "conflict",
        message: "the snapshot ref cannot be created safely",
        details: { gitCode: "git_unsafe" },
      };
    case "recovery_required":
      return {
        code: "internal",
        message: "the Git operation requires recovery",
        details: { gitCode: "git_recovery_required" },
      };
    case "git_failed":
      return { code: "internal", message: "the local Git operation failed" };
  }
};

const applyFailureResponse = (
  error: GitApplyError,
): Pick<ErrorEnvelope, "code" | "message" | "details"> => {
  switch (error.code) {
    case "not_found":
      return { code: "not_found", message: "the lane worktree was not found" };
    case "missing_object":
      return {
        code: "not_found",
        message: "the requested Git object was not found",
        details: { gitCode: "git_missing" },
      };
    case "stale_base":
      return {
        code: "conflict",
        message: "the target lane has moved past the snapshot's base",
        details: { gitCode: "git_stale" },
      };
    case "dirty_target":
      return {
        code: "conflict",
        message: "the target lane has uncommitted changes",
        details: { gitCode: "git_dirty" },
      };
    case "unsafe_path":
      return {
        code: "invalid_request",
        message: "the managed worktree is not safe",
        details: { gitCode: "git_unsafe" },
      };
    case "recovery_required":
      // A merge a person must finish is a state, not a server fault: the caller
      // can act on it, so it travels as a `409` with a machine-readable code.
      return {
        code: "conflict",
        message: "the Git operation requires recovery",
        details: { gitCode: "git_recovery_required" },
      };
    case "git_failed":
      return { code: "internal", message: "the local Git operation failed" };
  }
};

const transportFailureResponse = (
  error: GitTransportError,
): Pick<ErrorEnvelope, "code" | "message" | "details"> => {
  switch (error.code) {
    case "not_found":
      return {
        code: "not_found",
        message: "the snapshot is not on this machine or that remote",
      };
    case "stale_ref":
      return {
        code: "conflict",
        message: "the snapshot ref already names a different commit",
        details: { gitCode: "git_stale" },
      };
    case "git_failed":
      return { code: "internal", message: "the local Git operation failed" };
  }
};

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
  const agents = new Map<string, RunningAgent>();
  const worktreeManagers = new Map<string, GitWorktreeManager>();
  const snapshotManagers = new Map<string, GitSnapshotManager>();
  const applyManagers = new Map<string, GitApplyManager>();
  const transportManagers = new Map<string, GitTransportManager>();
  const sockets = new Set<Socket>();
  let server: Server | undefined;

  const send = (socket: Socket, response: BridgeResponse): void => {
    socket.write(`${JSON.stringify(response)}\n`);
  };

  /** Push one agent frame: the only shape that carries no request id. */
  const sendAgentEvent = (socket: Socket, event: BridgeAgentEvent): void => {
    if (socket.destroyed || socket.writableEnded) {
      return;
    }
    socket.write(`${JSON.stringify(event)}\n`);
  };

  /**
   * Validate an approved launch and resolve its cwd.
   *
   * The command is read from the approval and from nowhere else, and both the
   * workspace root and the cwd are resolved through the filesystem so a
   * symlink cannot smuggle a launch out of the approved root. A plain launch
   * and an agent launch share this, so they cannot drift apart.
   *
   * THE TRUST BOUNDARY IS THE TOKEN, NOT `approvedBy`.
   *
   * The handshake above already authenticated this connection, so `approvedBy:
   * "user"` is a provenance record, not the check that lets a launch run. The
   * human gate lives in the surface that holds the token (the extension's
   * `createConfirmedProcessPort`, whose `confirm` is required to compile), and a
   * process that holds the token could always launch directly — the same
   * capability class as any authenticated client. Verifying inside the bridge
   * that a *person*, not just the token, approved a given frame is a
   * cross-process approval-attestation protocol, and that design is a
   * `AGENTS.md` §9 human decision: it is deliberately not invented here. What
   * the bridge owns and enforces is the workspace, the cwd and the closed
   * environment allowlist.
   */
  const approvedCommand = (
    payload: AgentLaunchPayload,
  ): { approved: ApprovedCommand; workspaceRoot?: string } => {
    const workspace = approvedWorkspace(payload.workspaceId);
    if (workspace === undefined) {
      return {
        approved: { ok: false, code: "invalid_request", message: "the workspace is not approved" },
      };
    }
    const { executable, args, cwd } = payload.approval;
    const resolved = workspaces.resolveCwd(payload.workspaceId, cwd);
    if (resolved === null) {
      return {
        approved: {
          ok: false,
          code: "invalid_request",
          message: "the cwd is outside the approved workspace",
        },
      };
    }
    let realRoot: string;
    let realCwd: string;
    try {
      realRoot = realpathSync(workspace.root);
      realCwd = realpathSync(resolved);
    } catch {
      return {
        approved: { ok: false, code: "invalid_request", message: "the cwd does not exist" },
      };
    }
    if (!isInside(realRoot, realCwd)) {
      return {
        approved: {
          ok: false,
          code: "invalid_request",
          message: "the cwd is outside the approved workspace",
        },
      };
    }
    return { approved: { ok: true, executable, args, cwd: realCwd }, workspaceRoot: realRoot };
  };

  /**
   * Relay one interactive process until it exits.
   *
   * A line longer than the frame limit ends the run instead of being truncated:
   * half an ACP message is not a message, and the surface must be able to say
   * that the transport failed rather than pretend the provider said less.
   */
  const relayAgent = (agentId: string, agent: RunningAgent): void => {
    let buffered = "";
    const finish = (exitCode: number | null, signal: string | null): void => {
      if (agent.finished) {
        return;
      }
      agent.finished = true;
      agents.delete(agentId);
      sendAgentEvent(agent.socket, { event: "agent.exit", agentId, exitCode, signal });
    };
    const stopForOverflow = async (): Promise<void> => {
      try {
        await agent.process.stop();
      } catch {
        // The child may already be gone; the exit frame is still owed.
      }
    };
    void (async () => {
      try {
        for await (const chunk of agent.process.stdout) {
          buffered += chunk;
          let index = buffered.indexOf("\n");
          while (index >= 0) {
            const line = buffered.slice(0, index).replace(/\r$/, "");
            buffered = buffered.slice(index + 1);
            if (line.length > AGENT_MAX_LINE_LENGTH) {
              await stopForOverflow();
              return;
            }
            sendAgentEvent(agent.socket, { event: "agent.stdout", agentId, line });
            index = buffered.indexOf("\n");
          }
          if (buffered.length > AGENT_MAX_LINE_LENGTH) {
            await stopForOverflow();
            return;
          }
        }
      } catch (error) {
        logger.error("bridge.agent.relay.failed", {
          errorClass: error instanceof Error ? error.name : "unknown",
        });
      }
    })();
    void agent.process.wait().then(({ exitCode, signal }) => finish(exitCode, signal));
  };

  const refuse = (
    socket: Socket,
    id: string,
    code: ErrorCode,
    message: string,
    close: boolean,
    details?: Record<string, unknown>,
  ): void => {
    send(socket, { id, status: "error", error: { code, message, details } });
    logger.warn("bridge.request.refused", {
      code,
      ...(details?.gitCode === undefined ? {} : { gitCode: details.gitCode }),
    });
    if (close) {
      socket.end();
    }
  };

  const approvedWorkspace = (workspaceId: string) =>
    workspaces.workspaces.find((entry) => entry.workspaceId === workspaceId);

  const managerFor = (workspaceId: string): GitWorktreeManager | undefined => {
    const workspace = approvedWorkspace(workspaceId);
    if (workspace === undefined) {
      return undefined;
    }
    let manager = worktreeManagers.get(workspaceId);
    if (manager === undefined) {
      manager = createGitWorktreeManager({ root: workspace.root });
      worktreeManagers.set(workspaceId, manager);
    }
    return manager;
  };

  const snapshotManagerFor = (workspaceId: string): GitSnapshotManager | undefined => {
    const workspace = approvedWorkspace(workspaceId);
    if (workspace === undefined) {
      return undefined;
    }
    let manager = snapshotManagers.get(workspaceId);
    if (manager === undefined) {
      manager = createGitSnapshotManager({ root: workspace.root });
      snapshotManagers.set(workspaceId, manager);
    }
    return manager;
  };

  const applyManagerFor = (workspaceId: string): GitApplyManager | undefined => {
    const workspace = approvedWorkspace(workspaceId);
    if (workspace === undefined) {
      return undefined;
    }
    let manager = applyManagers.get(workspaceId);
    if (manager === undefined) {
      manager = createGitApplyManager({ root: workspace.root });
      applyManagers.set(workspaceId, manager);
    }
    return manager;
  };

  const transportManagerFor = (workspaceId: string): GitTransportManager | undefined => {
    const workspace = approvedWorkspace(workspaceId);
    if (workspace === undefined) {
      return undefined;
    }
    let manager = transportManagers.get(workspaceId);
    if (manager === undefined) {
      manager = createGitTransportManager({ root: workspace.root });
      transportManagers.set(workspaceId, manager);
    }
    return manager;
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
          // The command is read from the approval and from nowhere else: what a
          // person approved and what this process starts are one object.
          const { approved } = approvedCommand(payload);
          if (!approved.ok) {
            refuse(socket, requestId, approved.code, approved.message, false);
            return;
          }
          const launched = processes.launch({
            executable: approved.executable,
            args: approved.args,
            cwd: approved.cwd,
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
        case "agent.launch": {
          // The same approval contract as a plain launch; only the stdio the
          // child receives differs, and the caller does not choose it.
          const { approved } = approvedCommand(payload);
          if (!approved.ok) {
            refuse(socket, requestId, approved.code, approved.message, false);
            return;
          }
          let launched: InteractiveProcess;
          try {
            launched = processes.launchInteractive({
              executable: approved.executable,
              args: approved.args,
              cwd: approved.cwd,
              env: payload.env,
              logger,
            });
          } catch {
            refuse(socket, requestId, "internal", "the agent could not be started", false);
            return;
          }
          try {
            await processes.waitForSpawn(launched.processId);
          } catch (error) {
            const code = error instanceof ProcessSpawnError ? error.code : "internal";
            refuse(socket, requestId, code, "the agent could not be started", false);
            return;
          }
          const agent: RunningAgent = { process: launched, socket, finished: false };
          agents.set(launched.processId, agent);
          relayAgent(launched.processId, agent);
          const result = parseContract(agentLaunchResultSchema, {
            agentId: launched.processId,
            pid: launched.pid,
            startedAt: launched.startedAt,
          });
          send(socket, { id: requestId, status: "ok", payload: result });
          logger.info("bridge.agent.launched", { agentId: result.agentId });
          return;
        }
        case "agent.write": {
          const agent = agents.get(payload.agentId);
          if (agent === undefined) {
            refuse(socket, requestId, "not_found", "the agent is not running", false);
            return;
          }
          try {
            await agent.process.writeLine(payload.line);
          } catch {
            refuse(socket, requestId, "internal", "the agent is not accepting input", false);
            return;
          }
          send(socket, { id: requestId, status: "ok", payload: {} });
          return;
        }
        case "agent.endInput": {
          const agent = agents.get(payload.agentId);
          if (agent === undefined) {
            refuse(socket, requestId, "not_found", "the agent is not running", false);
            return;
          }
          try {
            await agent.process.endInput();
          } catch {
            refuse(socket, requestId, "internal", "the agent input could not be closed", false);
            return;
          }
          send(socket, { id: requestId, status: "ok", payload: {} });
          return;
        }
        case "agent.stop": {
          const agent = agents.get(payload.agentId);
          if (agent === undefined) {
            refuse(socket, requestId, "not_found", "the agent is not running", false);
            return;
          }
          let stopped: StoppedProcess;
          try {
            stopped = await agent.process.stop();
          } catch {
            refuse(socket, requestId, "internal", "the agent could not be stopped", false);
            return;
          }
          const result = parseContract(agentStopResultSchema, {
            agentId: payload.agentId,
            exitCode: stopped.exitCode,
            signal: stopped.signal,
          });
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
        case "git.diff": {
          const manager = managerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const result = parseContract(gitDiffResultSchema, await manager.diff(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.snapshot.create": {
          const manager = snapshotManagerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const result = parseContract(snapshotCreateResultSchema, await manager.create(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.apply": {
          const manager = applyManagerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          // A conflict is a returned result, not an error envelope: the merge
          // happened and both sides are on disk for a person to resolve.
          const result = parseContract(applyResultSchema, await manager.apply(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.merge.preview": {
          const manager = applyManagerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          // A preview is a read. It never returns an error envelope for a
          // conflict, because a conflict is the answer the caller asked for.
          const result = parseContract(gitMergePreviewResultSchema, await manager.preview(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.lane.state": {
          const manager = applyManagerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          // A read, like the preview: a lane mid-merge is a state to report,
          // not a failure. It shares the apply manager because the facts it
          // answers live in the worktree the manager already resolves.
          const result = parseContract(laneStateResultSchema, await manager.laneState(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.push": {
          const manager = transportManagerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const result = parseContract(snapshotPushResultSchema, await manager.push(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.fetch": {
          const manager = transportManagerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const result = parseContract(snapshotFetchResultSchema, await manager.fetch(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.worktree.create": {
          const manager = managerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const result = parseContract(worktreeCreateResultSchema, await manager.create(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.worktree.list": {
          const manager = managerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const result = parseContract(worktreeListResultSchema, await manager.list(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.worktree.remove": {
          const manager = managerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const result = parseContract(worktreeRemoveResultSchema, await manager.remove(payload));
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
      if (error instanceof GitWorktreeError) {
        const failure = gitFailureResponse(error);
        refuse(socket, requestId, failure.code, failure.message, false, failure.details);
        return;
      }
      if (error instanceof GitSnapshotError) {
        const failure = snapshotFailureResponse(error);
        refuse(socket, requestId, failure.code, failure.message, false, failure.details);
        return;
      }
      if (error instanceof GitApplyError) {
        const failure = applyFailureResponse(error);
        refuse(socket, requestId, failure.code, failure.message, false, failure.details);
        return;
      }
      if (error instanceof GitTransportError) {
        const failure = transportFailureResponse(error);
        refuse(socket, requestId, failure.code, failure.message, false, failure.details);
        return;
      }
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
      // The connection owned these runs: an agent must not outlive the client
      // that asked for it, or a restarted editor would leave orphans behind.
      for (const [agentId, agent] of agents) {
        if (agent.socket !== socket) {
          continue;
        }
        agents.delete(agentId);
        agent.finished = true;
        void agent.process.stop().catch(() => {});
      }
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
