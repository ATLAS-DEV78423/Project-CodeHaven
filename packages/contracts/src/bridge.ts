import path from "node:path";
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

/** An absolute path on a local disk — neither a share nor a relative value dressed up as one. */
const isLocalAbsolute = (root: string): boolean =>
  root.length > 0 && path.win32.isAbsolute(root) && !root.startsWith("\\");

/**
 * Whether `root` is the temp directory or something inside it. A relative anything answers no, which
 * keeps this pure: resolving a relative string reads the process's cwd. The refusal of a relative
 * value is the composition's own ({@link bridgeSessionDirectoryPath}), so neither process that calls
 * this rule can act on one.
 *
 * An ancestor answers no too, which is the point: on a default profile the temp directory is a *child*
 * of local app data, and that is why app data carries the guarantee temp does not.
 */
const isInsideTemp = (root: string, temp: string): boolean => {
  if (!path.win32.isAbsolute(root) || !path.win32.isAbsolute(temp)) return false;
  // `resolve` drops any trailing separator and Windows compares case-insensitively, so two strings
  // name the same directory exactly when these agree.
  const rootPath = path.win32.resolve(root).toLowerCase();
  const tempPath = path.win32.resolve(temp).toLowerCase();
  if (rootPath === tempPath) return true;
  const inside = tempPath.endsWith(path.win32.sep) ? tempPath : tempPath + path.win32.sep;
  return rootPath.startsWith(inside);
};

/**
 * The root the per-user session directory sits in: the directory the platform restricts to this
 * user. On Windows that is the local app-data directory — the temp directory is not, its security
 * descriptor can name other accounts on the machine. Elsewhere the temp directory is fine because
 * the bridge sets 0700 on the directory it creates, which POSIX actually enforces.
 *
 * `LOCALAPPDATA` is used only when it is a local absolute directory outside the temp tree; every
 * rejected shape is a way the token leaves this account or this machine:
 * - not absolute (`""`, a blank, `AppData\Local`) joins to a path *under the process's working
 *   directory* — the repository the person pointed the bridge at — where a `git add -A`, a backup or
 *   a sync folder can carry the token out;
 * - the temp directory itself **or anything inside it**, in any casing: a child inherits the
 *   descriptor that names other accounts, which is the whole reason this root is not `os.tmpdir()`.
 *   Equality alone left the first case open;
 * - a leading backslash is a UNC share (`\\server\share`, `\\file.corp\Users$…`) or a
 *   current-drive-rooted path — the token would sit where this account's descriptor does not govern.
 * `??` and `||` each let the first group through. The fallback is joined with the win32 separator so
 * a win32 input read on a POSIX host yields one string rather than a mixed-separator one.
 *
 * The home join is then held to the same two rules, because each of them has no substitute: when it
 * too is the temp directory or inside it — a profile whose temp *is* its app data, a `TEMP` set to a
 * drive root — no root on this machine carries the guarantee, and when it is not a local absolute
 * directory — a roaming profile share, a relative `HOME`/`USERPROFILE` — the join would name a
 * directory this account's descriptor does not govern, or one the caller resolves against its own
 * working directory. Both refuse rather than writing the token somewhere this rule just said it
 * would not. Outside Windows the root is the temp directory verbatim, so the absoluteness of the
 * composed result is settled one step later, by {@link bridgeSessionDirectoryPath}, which both
 * processes call. An 8.3 short name (`\TEMP~1`), a `SUBST` drive or a junction into temp is invisible
 * to string comparison and is not caught here; only the descriptor check in the test helper sees
 * those.
 */
export function bridgeSessionDirectoryRoot(input: {
  readonly platform: NodeJS.Platform;
  readonly localAppData: string | undefined;
  readonly homeDirectory: string;
  readonly tempDirectory: string;
}): string {
  if (input.platform !== "win32") return input.tempDirectory;
  const temp = input.tempDirectory?.trim() ?? "";
  const candidate = input.localAppData?.trim() ?? "";
  if (isLocalAbsolute(candidate) && !isInsideTemp(candidate, temp)) return candidate;
  const fallback = path.win32.join(input.homeDirectory, "AppData", "Local");
  // The fallback is held to the same two rules as the candidate, not one of them. Temp-containment
  // alone left open the two shapes the candidate refuses: a domain-joined `os.homedir()` answers the
  // roaming profile (`\\file.corp\Users$\ada`), which `path.win32.isAbsolute` accepts and which puts
  // the token on a server, and a relative home composes a relative directory that the caller's
  // `path.resolve` anchors at its cwd. Both are the rule saying it refuses a shape and returning it.
  if (!isLocalAbsolute(fallback) || isInsideTemp(fallback, temp)) {
    throw new Error("no session directory root this platform restricts to this user");
  }
  return fallback;
}

/**
 * The session directory of one user: the private root with the per-user name under it.
 *
 * This is the composition both processes call, so the reader cannot look somewhere the writer did
 * not write. The separator follows `platform`, not the host process — the same rule the root now
 * uses — so a win32 input composes the identical string wherever the test runs it.
 *
 * It also carries the refusal both processes get. A directory the caller cannot make absolute is a
 * directory `path.resolve` anchors at the caller's cwd — the repository for the extension, the
 * launch directory for the bridge — and the token would land where a `git add -A`, a backup or a
 * sync folder carries it out; the reader would equally read a `session.json` planted there and
 * honour its token. The check belongs to the composition because that is where both processes meet
 * (AGENTS.md §5.2), and its message names no path: a refused value never reaches a log line or an
 * error response (§5.3).
 */
export function bridgeSessionDirectoryPath(input: {
  readonly platform: NodeJS.Platform;
  readonly localAppData: string | undefined;
  readonly homeDirectory: string;
  readonly tempDirectory: string;
  readonly username: string;
}): string {
  const join = input.platform === "win32" ? path.win32.join : path.posix.join;
  const isAbsolute = input.platform === "win32" ? path.win32.isAbsolute : path.posix.isAbsolute;
  const directory = join(
    bridgeSessionDirectoryRoot(input),
    bridgeSessionDirectoryName(input.username),
  );
  if (!isAbsolute(directory)) {
    throw new Error("no session directory root this platform restricts to this user");
  }
  return directory;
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
