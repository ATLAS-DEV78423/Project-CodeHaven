import type { BridgeStatus } from "./model.ts";

/**
 * What the shell knows about the local bridge right now.
 *
 * The status is the set the shell model draws, so the manager's state goes
 * straight into the model.
 */
export type BridgeState = { status: BridgeStatus; detail: string };

/**
 * The fixed details the manager reports.
 *
 * A failed connection can carry a token or a path, so the failure text never
 * repeats what the error said. Every detail the manager shows is one of
 * these.
 */
const DETAILS = {
  idle: "The local bridge is not running.",
  connecting: "Connecting to the local bridge.",
  connected: "The local bridge is connected.",
  failed: "The local bridge could not be reached. Run the local bridge, then try again.",
  refused: "This workspace is not trusted, so the local bridge stays disconnected.",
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
  let state: BridgeState = { status: "idle", detail: DETAILS.idle };
  // Counts the connect attempts. A completion that carries an older number
  // is stale: a disconnect or a newer attempt has overtaken it.
  let attempt = 0;
  // Whether a connect is still in flight. One connection at a time: a second
  // call while a connect is pending would open a second connection.
  let inFlight = false;

  /**
   * Move to a new state and tell the caller once.
   *
   * The caller gets a copy: a consumer that mutates what it receives cannot
   * corrupt the manager.
   */
  const setState = (next: BridgeState): void => {
    state = next;
    try {
      options.onChange({ ...next });
    } catch {
      // A consumer that throws must not break the state machine.
    }
  };

  /**
   * Connect to the bridge, on the caller's explicit request.
   *
   * An untrusted workspace never connects: the manager refuses and says why.
   */
  const connectNow = async (): Promise<void> => {
    if (inFlight) {
      // A connect is already pending. It owns the outcome; a second call
      // would open a second connection.
      return;
    }
    if (!options.isTrusted()) {
      setState({ status: "refused", detail: DETAILS.refused });
      return;
    }
    const mine = ++attempt;
    inFlight = true;
    setState({ status: "connecting", detail: DETAILS.connecting });
    try {
      await options.connect(options.sessionFilePath);
    } catch {
      if (mine === attempt) {
        setState({ status: "failed", detail: DETAILS.failed });
      }
      return;
    } finally {
      if (mine === attempt) {
        // Only the attempt that owns the flag may release it: a stale attempt
        // that settles after a disconnect must not release the flag of the
        // attempt that replaced it.
        inFlight = false;
      }
    }
    if (mine !== attempt) {
      // A disconnect overtook this attempt while it was in flight, so its
      // completion is stale and lands on nothing.
      return;
    }
    if (!options.isTrusted()) {
      // The workspace lost its trust while the connect was in flight.
      setState({ status: "refused", detail: DETAILS.refused });
      return;
    }
    setState({ status: "connected", detail: DETAILS.connected });
  };

  /** Drop the connection and go back to idle. */
  const disconnect = (): void => {
    // A pending connect may no longer land: the counter invalidates it, so
    // its resolution cannot overwrite a later state. The in-flight flag is
    // released as well, so a fresh connect can start right away — an explicit
    // disconnect is the user's intent to connect again.
    attempt++;
    inFlight = false;
    setState({ status: "idle", detail: DETAILS.idle });
  };

  return {
    get state(): BridgeState {
      return { ...state };
    },
    connectNow,
    disconnect,
  };
};
