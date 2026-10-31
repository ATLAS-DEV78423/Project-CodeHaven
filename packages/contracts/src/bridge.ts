import { z } from "zod";
import { errorEnvelopeSchema } from "./errors.ts";
import {
  applyPayloadSchema,
  gitDiffPayloadSchema,
  gitDiffResultSchema,
  gitMergePreviewPayloadSchema,
  laneStatePayloadSchema,
  snapshotCreatePayloadSchema,
  snapshotFetchPayloadSchema,
  snapshotPushPayloadSchema,
  worktreeCreatePayloadSchema,
  worktreeCreateResultSchema,
  worktreeListPayloadSchema,
  worktreeListResultSchema,
  worktreeRemovePayloadSchema,
  worktreeRemoveResultSchema,
} from "./git.ts";
import { workspaceIdSchema } from "./ids.ts";
import { repositoryIdentitySchema } from "./repository.ts";
import { isoTimestampSchema } from "./schemas.ts";

/** The protocol version the bridge and the desktop extension agree on. */
export const BRIDGE_PROTOCOL_VERSION = 1;

/** The maximum length of one frame line on the wire. */
export const BRIDGE_MAX_MESSAGE_BYTES = 65_536;

/** The most workspaces one frame can carry. */
export const BRIDGE_MAX_WORKSPACES = 16;

/** The longest workspace root one frame can carry. */
export const BRIDGE_MAX_WORKSPACE_ROOT_LENGTH = 1024;

/**
 * The caps of the shapes below keep a legal payload inside a legal frame.
 *
 * A request or a result that fits the schema must also fit the frame the
 * bridge and the client exchange, or a legal payload would be refused as an
 * oversized frame. The workspace root, the argument list, and the workspace
 * count are therefore capped so that the largest legal payload stays well
 * below `BRIDGE_MAX_MESSAGE_BYTES`.
 */

export const bridgeCommandSchema = z.enum([
  "handshake",
  "workspace.list",
  "process.launch",
  "process.stop",
  "git.status",
  "git.identity",
  "git.diff",
  "git.worktree.create",
  "git.worktree.list",
  "git.worktree.remove",
  "git.snapshot.create",
  "git.apply",
  "git.lane.state",
  "git.merge.preview",
  "git.push",
  "git.fetch",
  "agent.launch",
  "agent.write",
  "agent.endInput",
  "agent.stop",
]);

export const bridgeWorkspaceSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  root: z.string().min(1).max(BRIDGE_MAX_WORKSPACE_ROOT_LENGTH),
});

/**
 * The environment variables a launch may pass to a child.
 *
 * A launch declares its whole environment and inherits nothing: a child that
 * received the bridge's environment would receive every credential the person
 * running the bridge happens to have exported. The list is names only, and it
 * is deliberately closed:
 *
 * - what a child needs to find and run its own tools (`PATH`, `PATHEXT`,
 *   `COMSPEC`, `SYSTEMROOT`, `WINDIR`);
 * - the user's home and scratch space, which is where a provider keeps its
 *   config and its temporary files;
 * - locale and time zone, which change what a provider prints;
 * - the config roots of the three providers this repository targets.
 *
 * Nothing that carries a credential is here — a provider authenticates through
 * its own config file, not through an inherited API key. Nothing that injects
 * code is here either (`NODE_OPTIONS`, `LD_PRELOAD`, `DYLD_*`), and neither is
 * `GIT_*`, which could redirect the repository a child operates on.
 */
export const LAUNCH_ENV_ALLOWLIST = [
  "PATH",
  "PATHEXT",
  "COMSPEC",
  "SYSTEMROOT",
  "WINDIR",
  "HOME",
  "USERPROFILE",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "TZ",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "APPDATA",
  "LOCALAPPDATA",
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_DIR",
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
] as const;

/** The most variables one launch may declare. */
export const LAUNCH_ENV_MAX_VARIABLES = 32;

/**
 * The most characters the declared environment may occupy, names and values
 * together.
 *
 * A per-variable cap alone would either refuse a real `PATH` or let 32 long
 * variables overflow the frame; one budget over the whole environment keeps
 * the largest legal launch inside `BRIDGE_MAX_MESSAGE_BYTES`.
 */
export const LAUNCH_ENV_MAX_LENGTH = 16_384;

/**
 * The environment a launch declares.
 *
 * A variable outside {@link LAUNCH_ENV_ALLOWLIST} makes the whole launch
 * invalid rather than being dropped: a caller that believes it passed a value
 * must learn that it did not, and a silently filtered environment is the
 * failure this shape exists to prevent.
 */
export const launchEnvSchema = z
  .record(z.string().min(1).max(64), z.string().max(LAUNCH_ENV_MAX_LENGTH))
  .superRefine((env, context) => {
    const names = Object.keys(env);
    if (names.length > LAUNCH_ENV_MAX_VARIABLES) {
      context.addIssue({
        code: "custom",
        message: `a launch declares at most ${LAUNCH_ENV_MAX_VARIABLES} variables`,
      });
    }
    for (const name of names) {
      if (!(LAUNCH_ENV_ALLOWLIST as readonly string[]).includes(name)) {
        // The name is not a value, so naming it here is safe: this message is
        // local to the process that built the frame, never sent to a client.
        context.addIssue({ code: "custom", message: `${name} is not an allowlisted variable` });
      }
    }
    const length = Object.entries(env).reduce(
      (total, [name, value]) => total + name.length + value.length,
      0,
    );
    if (length > LAUNCH_ENV_MAX_LENGTH) {
      context.addIssue({
        code: "custom",
        message: `a launch environment is at most ${LAUNCH_ENV_MAX_LENGTH} characters`,
      });
    }
  });

/**
 * A launch is approved by a person, and the approval names the command.
 *
 * The command lives here and nowhere else in the frame. When the approval
 * carried only `approvedAt`/`approvedBy` it named nothing about what it
 * approved; when the command was repeated beside it, the two copies could
 * disagree. Keeping one copy makes "approved one command, ran another"
 * unrepresentable instead of merely checked.
 */
export const bridgeApprovalSchema = z.strictObject({
  approvedAt: isoTimestampSchema,
  approvedBy: z.literal("user"),
  executable: z.string().min(1).max(4096),
  args: z.array(z.string().max(1024)).max(32),
  cwd: z.string().min(1).max(4096),
});

export const handshakePayloadSchema = z.strictObject({
  token: z.string().min(16).max(256),
  // The shape carries any positive protocol version. Which version a bridge
  // supports is the server's policy, so the version is compared there and not
  // pinned by the shape.
  protocolVersion: z.number().int().positive(),
  clientVersion: z.string().min(1).max(64),
});

export const handshakeResultSchema = z.strictObject({
  protocolVersion: z.literal(BRIDGE_PROTOCOL_VERSION),
  bridgeVersion: z.string().min(1).max(64),
  workspaces: z.array(bridgeWorkspaceSchema).max(BRIDGE_MAX_WORKSPACES),
});

export const workspaceListResultSchema = z.strictObject({
  workspaces: z.array(bridgeWorkspaceSchema).max(BRIDGE_MAX_WORKSPACES),
});

/**
 * A launch request: which workspace, what environment, and the approved
 * command.
 *
 * There is no top-level `executable`, `args` or `cwd`. They exist once, inside
 * the approval, so the thing a person approves and the thing the bridge runs
 * are the same bytes.
 */
export const processLaunchPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  env: launchEnvSchema.default({}),
  approval: bridgeApprovalSchema,
});

export const processLaunchResultSchema = z.strictObject({
  processId: z.string().min(1).max(64),
  pid: z.number().int().positive(),
  startedAt: isoTimestampSchema,
});

export const processStopPayloadSchema = z.strictObject({
  processId: z.string().min(1).max(64),
});

/**
 * The longest provider output line the bridge will relay.
 *
 * A frame is at most {@link BRIDGE_MAX_MESSAGE_BYTES}, and a line is JSON-
 * escaped inside it, so a line near the frame limit could not be delivered at
 * all. A provider line above this cap is a transport failure rather than a
 * silently truncated frame: half an ACP message is worse than none.
 */
export const AGENT_MAX_LINE_LENGTH = 32_768;

/**
 * An interactive agent process: the same launch contract as `process.launch`.
 *
 * The command lives once, inside the approval, for the same reason a plain
 * launch keeps it there: what a person approved and what the bridge runs must
 * be the same object. The only difference from `process.launch` is the stdio
 * the child is given, which the caller does not choose.
 */
export const agentLaunchPayloadSchema = processLaunchPayloadSchema;

export const agentLaunchResultSchema = z.strictObject({
  agentId: z.string().min(1).max(64),
  pid: z.number().int().positive(),
  startedAt: isoTimestampSchema,
});

export const agentWritePayloadSchema = z.strictObject({
  agentId: z.string().min(1).max(64),
  line: z.string().max(AGENT_MAX_LINE_LENGTH),
});

/**
 * Close the agent's stdin: "there is no more input".
 *
 * No payload beyond the agent id, because the request carries nothing to write.
 * It exists because a CLI that reads stdin when it is a pipe either waits for
 * EOF (`codex exec`) or waits out a timeout (`claude -p`), and an adapter that
 * sends its prompt as an argument still has to say the input is over.
 */
export const agentEndInputPayloadSchema = z.strictObject({
  agentId: z.string().min(1).max(64),
});

export const agentStopPayloadSchema = z.strictObject({
  agentId: z.string().min(1).max(64),
});

export const agentStopResultSchema = z.strictObject({
  agentId: z.string().min(1).max(64),
  exitCode: z.number().int().nullable(),
  signal: z.string().max(32).nullable(),
});

/**
 * A bridge-initiated agent frame.
 *
 * Notifications are the one frame shape that carries no request id: the bridge
 * pushes output and the child's exit while the connection is otherwise idle.
 * A client that receives one answers nothing.
 */
export const agentOutputEventSchema = z.strictObject({
  event: z.literal("agent.stdout"),
  agentId: z.string().min(1).max(64),
  line: z.string().max(AGENT_MAX_LINE_LENGTH),
});

export const agentExitEventSchema = z.strictObject({
  event: z.literal("agent.exit"),
  agentId: z.string().min(1).max(64),
  exitCode: z.number().int().nullable(),
  signal: z.string().max(32).nullable(),
});

export const bridgeAgentEventSchema = z.discriminatedUnion("event", [
  agentOutputEventSchema,
  agentExitEventSchema,
]);

export const processStopResultSchema = z.strictObject({
  processId: z.string().min(1).max(64),
  exitCode: z.number().int().nullable(),
  signal: z.string().max(32).nullable(),
});

export const gitStatusPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
});

export const gitStatusResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  repositoryRoot: z.string().min(1).max(4096),
  branch: z.string().min(1).max(255).nullable(),
  head: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .nullable(),
});

/**
 * The local repository identity proposal, read from an approved workspace.
 *
 * Distinct from `git.status`, which answers "what is checked out" for the
 * memory freshness resolver. This answers "which repository is this, and is it
 * enough to link" — and it carries canonical remote URLs only, because the
 * bridge is the last place a credential-bearing remote exists.
 */
export const gitIdentityPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
});

export const gitIdentityResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  identity: repositoryIdentitySchema,
});

/** The identifier a request and its response share. */
const requestIdSchema = z.string().min(1).max(64);
export const bridgeRequestSchema = z.discriminatedUnion("command", [
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("handshake"),
    payload: handshakePayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("workspace.list"),
    payload: z.strictObject({}),
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("process.launch"),
    payload: processLaunchPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("process.stop"),
    payload: processStopPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.status"),
    payload: gitStatusPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.identity"),
    payload: gitIdentityPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.diff"),
    payload: gitDiffPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.worktree.create"),
    payload: worktreeCreatePayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.worktree.list"),
    payload: worktreeListPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.worktree.remove"),
    payload: worktreeRemovePayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.snapshot.create"),
    payload: snapshotCreatePayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.apply"),
    payload: applyPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.lane.state"),
    payload: laneStatePayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.merge.preview"),
    payload: gitMergePreviewPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.push"),
    payload: snapshotPushPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.fetch"),
    payload: snapshotFetchPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("agent.launch"),
    payload: agentLaunchPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("agent.write"),
    payload: agentWritePayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("agent.endInput"),
    payload: agentEndInputPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("agent.stop"),
    payload: agentStopPayloadSchema,
  }),
]);

export const bridgeResponseSchema = z
  .strictObject({
    id: requestIdSchema,
    status: z.enum(["ok", "error"]),
    payload: z.record(z.string(), z.unknown()).optional(),
    error: errorEnvelopeSchema.optional(),
  })
  .refine(
    (response) => (response.status === "ok") !== (response.error !== undefined),
    "a response is either ok or an error",
  );

export const bridgeSessionFileSchema = z.strictObject({
  socketPath: z.string().min(1).max(4096),
  token: z.string().min(16).max(256),
  protocolVersion: z.literal(BRIDGE_PROTOCOL_VERSION),
  bridgeVersion: z.string().min(1).max(64),
  pid: z.number().int().positive(),
  workspaces: z.array(bridgeWorkspaceSchema).min(1).max(64),
});

/** The name of the session file the bridge writes and the extension reads. */
export const BRIDGE_SESSION_FILE_NAME = "session.json";

/** The per-user directory the session file lives in. */
export function bridgeSessionDirectoryName(username: string): string {
  return `codehaven-bridge-${username}`;
}

export type BridgeCommand = z.infer<typeof bridgeCommandSchema>;
export type BridgeWorkspace = z.infer<typeof bridgeWorkspaceSchema>;
export type BridgeApproval = z.infer<typeof bridgeApprovalSchema>;
export type HandshakePayload = z.infer<typeof handshakePayloadSchema>;
export type HandshakeResult = z.infer<typeof handshakeResultSchema>;
export type WorkspaceListResult = z.infer<typeof workspaceListResultSchema>;
export type ProcessLaunchPayload = z.infer<typeof processLaunchPayloadSchema>;
export type ProcessLaunchResult = z.infer<typeof processLaunchResultSchema>;
export type ProcessStopPayload = z.infer<typeof processStopPayloadSchema>;
export type ProcessStopResult = z.infer<typeof processStopResultSchema>;
export type GitStatusPayload = z.infer<typeof gitStatusPayloadSchema>;
export type GitStatusResult = z.infer<typeof gitStatusResultSchema>;
export type GitIdentityPayload = z.infer<typeof gitIdentityPayloadSchema>;
export type GitIdentityResult = z.infer<typeof gitIdentityResultSchema>;
export type GitDiffPayload = z.infer<typeof gitDiffPayloadSchema>;
export type GitDiffResult = z.infer<typeof gitDiffResultSchema>;
export type WorktreeCreatePayload = z.infer<typeof worktreeCreatePayloadSchema>;
export type WorktreeCreateResult = z.infer<typeof worktreeCreateResultSchema>;
export type WorktreeListPayload = z.infer<typeof worktreeListPayloadSchema>;
export type WorktreeListResult = z.infer<typeof worktreeListResultSchema>;
export type WorktreeRemovePayload = z.infer<typeof worktreeRemovePayloadSchema>;
export type WorktreeRemoveResult = z.infer<typeof worktreeRemoveResultSchema>;
export type AgentLaunchPayload = z.infer<typeof agentLaunchPayloadSchema>;
export type AgentLaunchResult = z.infer<typeof agentLaunchResultSchema>;
export type AgentWritePayload = z.infer<typeof agentWritePayloadSchema>;
export type AgentEndInputPayload = z.infer<typeof agentEndInputPayloadSchema>;
export type AgentStopPayload = z.infer<typeof agentStopPayloadSchema>;
export type AgentStopResult = z.infer<typeof agentStopResultSchema>;
export type AgentOutputEvent = z.infer<typeof agentOutputEventSchema>;
export type AgentExitEvent = z.infer<typeof agentExitEventSchema>;
export type BridgeAgentEvent = z.infer<typeof bridgeAgentEventSchema>;
export type BridgeRequest = z.infer<typeof bridgeRequestSchema>;
export type BridgeResponse = z.infer<typeof bridgeResponseSchema>;
export type BridgeSessionFile = z.infer<typeof bridgeSessionFileSchema>;

export {
  gitDiffPayloadSchema,
  gitDiffResultSchema,
  worktreeCreatePayloadSchema,
  worktreeCreateResultSchema,
  worktreeListPayloadSchema,
  worktreeListResultSchema,
  worktreeRemovePayloadSchema,
  worktreeRemoveResultSchema,
};
