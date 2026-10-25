import { z } from "zod";
import { errorEnvelopeSchema } from "./errors.ts";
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
]);

export const bridgeWorkspaceSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  root: z.string().min(1).max(BRIDGE_MAX_WORKSPACE_ROOT_LENGTH),
});

/** A launch is approved by a person, never by the bridge itself. */
export const bridgeApprovalSchema = z.strictObject({
  approvedAt: isoTimestampSchema,
  approvedBy: z.literal("user"),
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

export const processLaunchPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  executable: z.string().min(1).max(4096),
  args: z.array(z.string().max(1024)).max(32),
  cwd: z.string().min(1).max(4096),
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
export type BridgeRequest = z.infer<typeof bridgeRequestSchema>;
export type BridgeResponse = z.infer<typeof bridgeResponseSchema>;
export type BridgeSessionFile = z.infer<typeof bridgeSessionFileSchema>;
