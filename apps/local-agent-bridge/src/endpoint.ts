import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";

/** The file a Unix-domain bridge is reached through, next to the session file. */
const SOCKET_FILE_NAME = "bridge.sock";
/** The Windows prefix that makes a string a named pipe rather than a path. */
const PIPE_PREFIX = "\\\\.\\pipe\\";

/**
 * The address a bridge listens on and its clients connect to.
 *
 * `node:net` refuses to bind a Unix-socket path on this platform (measured: `listen EACCES` on
 * Node 24 / Windows 11, 2026-11-03), so Windows uses a named pipe. The name is derived from the
 * session directory rather than random, so the guarantee POSIX gets from one directory holding one
 * socket still holds: a second bridge on the same directory finds the address in use and refuses to
 * start instead of taking a live bridge's place. It is a hash and not the path itself because the
 * pipe name is world-visible and a session directory is a user's private path.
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
