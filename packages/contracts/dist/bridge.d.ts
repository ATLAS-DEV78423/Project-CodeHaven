import { z } from "zod";
/** The protocol version the bridge and the desktop extension agree on. */
export declare const BRIDGE_PROTOCOL_VERSION = 1;
/** The maximum length of one frame line on the wire. */
export declare const BRIDGE_MAX_MESSAGE_BYTES = 65536;
/** The most workspaces one frame can carry. */
export declare const BRIDGE_MAX_WORKSPACES = 16;
/** The longest workspace root one frame can carry. */
export declare const BRIDGE_MAX_WORKSPACE_ROOT_LENGTH = 1024;
/**
 * The caps of the shapes below keep a legal payload inside a legal frame.
 *
 * A request or a result that fits the schema must also fit the frame the
 * bridge and the client exchange, or a legal payload would be refused as an
 * oversized frame. The workspace root, the argument list, and the workspace
 * count are therefore capped so that the largest legal payload stays well
 * below `BRIDGE_MAX_MESSAGE_BYTES`.
 */
export declare const bridgeCommandSchema: z.ZodEnum<{
    handshake: "handshake";
    "workspace.list": "workspace.list";
    "process.launch": "process.launch";
    "process.stop": "process.stop";
    "git.status": "git.status";
}>;
export declare const bridgeWorkspaceSchema: z.ZodObject<{
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    root: z.ZodString;
}, z.core.$strict>;
/** A launch is approved by a person, never by the bridge itself. */
export declare const bridgeApprovalSchema: z.ZodObject<{
    approvedAt: z.ZodString;
    approvedBy: z.ZodLiteral<"user">;
}, z.core.$strict>;
export declare const handshakePayloadSchema: z.ZodObject<{
    token: z.ZodString;
    protocolVersion: z.ZodNumber;
    clientVersion: z.ZodString;
}, z.core.$strict>;
export declare const handshakeResultSchema: z.ZodObject<{
    protocolVersion: z.ZodLiteral<1>;
    bridgeVersion: z.ZodString;
    workspaces: z.ZodArray<z.ZodObject<{
        workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
        root: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const workspaceListResultSchema: z.ZodObject<{
    workspaces: z.ZodArray<z.ZodObject<{
        workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
        root: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const processLaunchPayloadSchema: z.ZodObject<{
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    executable: z.ZodString;
    args: z.ZodArray<z.ZodString>;
    cwd: z.ZodString;
    approval: z.ZodObject<{
        approvedAt: z.ZodString;
        approvedBy: z.ZodLiteral<"user">;
    }, z.core.$strict>;
}, z.core.$strict>;
export declare const processLaunchResultSchema: z.ZodObject<{
    processId: z.ZodString;
    pid: z.ZodNumber;
    startedAt: z.ZodString;
}, z.core.$strict>;
export declare const processStopPayloadSchema: z.ZodObject<{
    processId: z.ZodString;
}, z.core.$strict>;
export declare const processStopResultSchema: z.ZodObject<{
    processId: z.ZodString;
    exitCode: z.ZodNullable<z.ZodNumber>;
    signal: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export declare const gitStatusPayloadSchema: z.ZodObject<{
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
}, z.core.$strict>;
export declare const gitStatusResultSchema: z.ZodObject<{
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    repositoryRoot: z.ZodString;
    branch: z.ZodNullable<z.ZodString>;
    head: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export declare const bridgeRequestSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    id: z.ZodString;
    command: z.ZodLiteral<"handshake">;
    payload: z.ZodObject<{
        token: z.ZodString;
        protocolVersion: z.ZodNumber;
        clientVersion: z.ZodString;
    }, z.core.$strict>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    command: z.ZodLiteral<"workspace.list">;
    payload: z.ZodObject<{}, z.core.$strict>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    command: z.ZodLiteral<"process.launch">;
    payload: z.ZodObject<{
        workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
        executable: z.ZodString;
        args: z.ZodArray<z.ZodString>;
        cwd: z.ZodString;
        approval: z.ZodObject<{
            approvedAt: z.ZodString;
            approvedBy: z.ZodLiteral<"user">;
        }, z.core.$strict>;
    }, z.core.$strict>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    command: z.ZodLiteral<"process.stop">;
    payload: z.ZodObject<{
        processId: z.ZodString;
    }, z.core.$strict>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    command: z.ZodLiteral<"git.status">;
    payload: z.ZodObject<{
        workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    }, z.core.$strict>;
}, z.core.$strict>], "command">;
export declare const bridgeResponseSchema: z.ZodObject<{
    id: z.ZodString;
    status: z.ZodEnum<{
        error: "error";
        ok: "ok";
    }>;
    payload: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    error: z.ZodOptional<z.ZodObject<{
        code: z.ZodEnum<{
            unauthorized: "unauthorized";
            forbidden: "forbidden";
            not_found: "not_found";
            invalid_request: "invalid_request";
            conflict: "conflict";
            rate_limited: "rate_limited";
            unsupported: "unsupported";
            internal: "internal";
        }>;
        message: z.ZodString;
        correlationId: z.ZodOptional<z.ZodString>;
        details: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const bridgeSessionFileSchema: z.ZodObject<{
    socketPath: z.ZodString;
    token: z.ZodString;
    protocolVersion: z.ZodLiteral<1>;
    bridgeVersion: z.ZodString;
    pid: z.ZodNumber;
    workspaces: z.ZodArray<z.ZodObject<{
        workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
        root: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
/** The name of the session file the bridge writes and the extension reads. */
export declare const BRIDGE_SESSION_FILE_NAME = "session.json";
/** The per-user directory the session file lives in. */
export declare function bridgeSessionDirectoryName(username: string): string;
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
export type BridgeRequest = z.infer<typeof bridgeRequestSchema>;
export type BridgeResponse = z.infer<typeof bridgeResponseSchema>;
export type BridgeSessionFile = z.infer<typeof bridgeSessionFileSchema>;
//# sourceMappingURL=bridge.d.ts.map