import type { BridgeStatus } from "./model.ts";
/**
 * What the shell knows about the local bridge right now.
 *
 * The status is the set the shell model draws, so the manager's state goes
 * straight into the model.
 */
export type BridgeState = {
    status: BridgeStatus;
    detail: string;
};
/**
 * The manager of the local bridge connection.
 *
 * The manager owns the shell's view of the bridge. It starts idle, it
 * connects only when the caller says so, and it refuses to connect in a
 * workspace that is not trusted.
 *
 * A connect takes time, and the world moves while it does. The manager
 * therefore counts its attempts: a completion that carries an older number is
 * stale and lands on nothing, and a workspace that loses its trust while the
 * connect is in flight ends refused rather than connected.
 *
 * `onChange` must not throw. The manager reports every change to it, and a
 * consumer that throws cannot break the state machine, so the throw is
 * swallowed here — but the consumer still misses the change.
 */
export declare const createBridgeManager: (options: {
    sessionFilePath: string;
    isTrusted: () => boolean;
    connect: (sessionFilePath: string) => Promise<void>;
    onChange: (state: BridgeState) => void;
}) => {
    readonly state: BridgeState;
    connectNow(): Promise<void>;
    disconnect(): void;
};
//# sourceMappingURL=bridge-manager.d.ts.map