import { type BridgeApproval, type BridgeWorkspace, type GitStatusResult, type ProcessLaunchResult, type ProcessStopResult } from "@codehaven/contracts";
/** What a launch carries. */
export interface LaunchProcessInput {
    workspaceId: string;
    executable: string;
    args: string[];
    cwd: string;
    approval: BridgeApproval;
}
/** The client's view of a bridge. */
export interface BridgeClient {
    listWorkspaces(): Promise<BridgeWorkspace[]>;
    launchProcess(input: LaunchProcessInput): Promise<ProcessLaunchResult>;
    stopProcess(processId: string): Promise<ProcessStopResult>;
    gitStatus(workspaceId: string): Promise<GitStatusResult>;
    close(): Promise<void>;
}
/**
 * Connect to the bridge, prove the token, and return a client.
 *
 * The session file carries the socket path and the one-time token. The
 * handshake proves the token before any other command is sent, so a client
 * that cannot authenticate never reaches a handler.
 */
export declare const connectBridge: (options: {
    sessionFilePath: string;
    timeoutMs?: number;
    clientVersion?: string;
}) => Promise<BridgeClient>;
//# sourceMappingURL=client.d.ts.map