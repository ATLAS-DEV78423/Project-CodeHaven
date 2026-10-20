import type { BridgeStatus } from "./model.ts";

/**
 * What the shell knows about the local bridge right now.
 *
 * The status is the set the shell model draws, so the manager's state goes
 * straight into the model.
 */
export type BridgeState = { status: BridgeStatus; detail: string };

/** What the manager says when the bridge is not running. */
const IDLE_DETAIL = "The local bridge is not running.";

/**
 * The manager of the local bridge connection.
 *
 * The manager owns the shell's view of the bridge. It starts idle, it
 * connects only when the caller says so, and it refuses to connect in a
 * workspace that is not trusted.
 *
 * Every detail it reports is a fixed string. A failed connection can carry a
 * token or a path, so the failure text never repeats what the error said.
 */
export const createBridgeManager = (options: {
  sessionFilePath: string;
  isTrusted: () => boolean;
  connect: (sessionFilePath: string) => Promise<void>;
  onChange: (state: BridgeState) => void;
}): {
  readonly state: BridgeState;
  connectNow(): Promise<void>;
  disconnect(): void;
} => {
  let state: BridgeState = { status: "idle", detail: IDLE_DETAIL };

  /** Move to a new state and tell the caller once. */
  const setState = (next: BridgeState): void => {
    state = next;
    options.onChange(next);
  };

  /**
   * Connect to the bridge, on the caller's explicit request.
   *
   * An untrusted workspace never connects: the manager refuses and says why.
   */
  const connectNow = async (): Promise<void> => {
    if (!options.isTrusted()) {
      setState({
        status: "refused",
        detail: "This workspace is not trusted, so the local bridge stays disconnected.",
      });
      return;
    }
    setState({ status: "connecting", detail: "Connecting to the local bridge." });
    try {
      await options.connect(options.sessionFilePath);
    } catch {
      setState({
        status: "failed",
        detail: "The local bridge could not be reached. Run the local bridge, then try again.",
      });
      return;
    }
    setState({ status: "connected", detail: "The local bridge is connected." });
  };

  /** Drop the connection and go back to idle. */
  const disconnect = (): void => {
    setState({ status: "idle", detail: IDLE_DETAIL });
  };

  return {
    get state(): BridgeState {
      return state;
    },
    connectNow,
    disconnect,
  };
};
