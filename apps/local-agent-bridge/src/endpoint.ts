import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { connect, type Socket } from "node:net";
import path from "node:path";

/** The file a Unix-domain bridge is reached through, next to the session file. */
const SOCKET_FILE_NAME = "bridge.sock";
/** The Windows prefix that makes a string a named pipe rather than a path. */
const PIPE_PREFIX = "\\\\.\\pipe\\";
/** How long a probe waits for an answer before it calls the address silent. */
const PROBE_TIMEOUT_MS = 2_000;

/**
 * The address a bridge listens on and its clients connect to.
 *
 * `node:net` refuses to bind a Unix-socket path on this platform (measured: `listen EACCES` on
 * Node 24 / Windows 11, 2026-11-03), so Windows uses a named pipe. The name is derived from the
 * session directory rather than random, so the guarantee POSIX gets from one directory holding one
 * socket still holds: a second bridge on the same directory finds the address in use and refuses to
 * start instead of taking a live bridge's place. It is a hash and not the path itself because the
 * pipe name is world-visible and a session directory is a user's private path.
 *
 * The pipe name changes if the directory moves. Move means restart, so a client
 * never chases a moved bridge.
 */
export const bridgeEndpoint = (sessionDirectory: string): string => {
  if (process.platform !== "win32") {
    return path.join(sessionDirectory, SOCKET_FILE_NAME);
  }
  return `${PIPE_PREFIX}codehaven-${createHash("sha256")
    .update(realpathSync(sessionDirectory))
    .digest("hex")
    .slice(0, 32)}`;
};

/** True when `endpoint` is a named pipe: no file exists at it, and none may be removed from it. */
export const isNamedPipe = (endpoint: string): boolean => endpoint.startsWith(PIPE_PREFIX);

/**
 * What an address did when a fresh connection tried it.
 *
 * - `answered` — something accepted the connection.
 * - `refused` — the platform answered at once that nothing is there (no listener, no file behind
 *   the path, no pipe of that name).
 * - `silent` — neither, inside `timeoutMs`: the name is held by a process that never completes the
 *   connection.
 */
export type AddressProbe = "answered" | "refused" | "silent";

/**
 * Ask one address whether it answers, and say so in three states.
 *
 * Both the bridge's "is another bridge already here" probe and the suites' reachability assertion
 * ask this one question, and they ask it of one currency: a named pipe is not a file, so
 * `existsSync` answers nothing about it while a connect answers everything (AGENTS.md §5.2). The
 * timeout is the whole of the probe's honesty — a holder that neither accepts nor refuses used to
 * leave the promise pending, and startup with it — so every attempt settles in three states or not
 * at all. Each caller reads the answer in its own direction: the bridge treats anything but
 * `refused` as taken and refuses to start (fail closed), while a test waiting for a live bridge
 * reads `answered` and nothing else.
 *
 * `open` is `node:net`'s own connector. A test that needs an address which never answers injects a
 * socket that never connects, because no portable fixture can wedge a real pipe name.
 */
export const probeBridgeAddress = (
  endpoint: string,
  timeoutMs: number = PROBE_TIMEOUT_MS,
  open: (endpoint: string) => Socket = connect,
): Promise<AddressProbe> =>
  new Promise<AddressProbe>((resolve) => {
    const socket = open(endpoint);
    let timer: NodeJS.Timeout | undefined;
    let settled = false;
    const settle = (outcome: AddressProbe): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(outcome);
    };
    timer = setTimeout(() => settle("silent"), timeoutMs);
    timer.unref();
    socket.setTimeout(timeoutMs);
    socket.once("timeout", () => settle("silent"));
    socket.once("connect", () => settle("answered"));
    socket.once("error", () => settle("refused"));
  });
