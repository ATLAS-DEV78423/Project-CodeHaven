import { type Logger } from "@codehaven/contracts";
import type { WorkspaceRegistry } from "./workspace.ts";
/** The version the bridge reports in a handshake and in the session file. */
export declare const BRIDGE_VERSION = "0.1.0";
/** The bridge's socket server. */
export interface BridgeServer {
    listen: (socketPath: string) => Promise<void>;
    close: () => Promise<void>;
}
/**
 * The bridge's NDJSON server.
 *
 * A connection that has not completed a handshake reaches no handler. The
 * server owns the launched processes, so closing it terminates them.
 */
export declare const createBridgeServer: (options: {
    token: string;
    workspaces: WorkspaceRegistry;
    logger: Logger;
}) => BridgeServer;
//# sourceMappingURL=server.d.ts.map