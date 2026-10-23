import type { ShellHost } from "./host.ts";
/**
 * The transport the connect callback opens.
 *
 * The shell owns the handle and closes it; the manager only learns whether
 * the bridge is connected.
 */
export interface ShellClient {
    close(): void | Promise<void>;
}
/** What the shell needs to reach the local bridge. */
export interface ActivateShellOptions {
    sessionFilePath: string;
    /**
     * Opens the connection and hands the client to the shell.
     *
     * The client may be undefined: a caller that has no transport to close
     * says so. Whatever the callback hands over, the shell closes when the
     * bridge is no longer connected.
     */
    connect: (sessionFilePath: string) => Promise<ShellClient | undefined>;
}
/**
 * Activate the shell.
 *
 * The shell paints the status bar and the collaboration view, and it
 * registers the commands. It starts nothing: the bridge connects only when
 * the user asks for it, and never in a workspace that is not trusted.
 *
 * The wiring owns the transport. The connect callback hands the client
 * over, and the shell closes it whenever the bridge state leaves
 * "connected" — a disconnect, a failure, or a trust refusal must not leave
 * a socket open.
 */
export declare const activateShell: (host: ShellHost, options: ActivateShellOptions) => {
    dispose(): void;
};
//# sourceMappingURL=activate.d.ts.map