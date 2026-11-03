import { randomBytes } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  rmSync,
  type Stats,
  statSync,
} from "node:fs";
import { connect } from "node:net";
import os from "node:os";
import path from "node:path";
import {
  BRIDGE_PROTOCOL_VERSION,
  bridgeSessionDirectoryPath,
  createLogger,
} from "@codehaven/contracts";
import { bridgeEndpoint, isNamedPipe } from "./endpoint.ts";
import { BRIDGE_VERSION, createBridgeServer } from "./server.ts";
import { removeSessionFile, SESSION_FILE_NAME, writeSessionFile } from "./session-file.ts";
import { createWorkspaceRegistry, type WorkspaceRegistry } from "./workspace.ts";

interface Options {
  socket: string | null;
  sessionDir: string | null;
  workspaces: string[];
  version: boolean;
}

const USAGE =
  "usage: [--socket <path>] [--session-dir <path>] --workspace <root> [--workspace <root> ...]";

/**
 * The account the session directory is named for.
 *
 * The reader in the extension falls back to `"user"` when `os.userInfo()` throws, and the writer has
 * to fall back the same way: a different username is a different directory, and a bridge that died
 * here — or wrote where nobody looks — is worse than one that shares the fallback name.
 */
const sessionUsername = (): string => {
  try {
    return os.userInfo().username;
  } catch {
    // A system without a passwd entry still gets a usable directory.
    return "user";
  }
};

/**
 * The private per-user directory the bridge keeps its session file in.
 *
 * `bridgeSessionDirectoryPath` is the one composition of the root rule and the name rule, and the
 * extension calls the same function: the file carries the token that launches processes, and both
 * processes have to agree on where it lives.
 *
 * That rule refuses a machine where every candidate root sits inside the temp directory. Here the
 * refusal becomes one the operator reads; its message names no path, because a refused value never
 * reaches a log line or an error response (AGENTS.md §5.3).
 */
const defaultSessionDir = (): string => {
  try {
    return bridgeSessionDirectoryPath({
      platform: process.platform,
      localAppData: process.env.LOCALAPPDATA,
      homeDirectory: os.homedir(),
      tempDirectory: os.tmpdir(),
      username: sessionUsername(),
    });
  } catch {
    throw new StartupError("no session directory root this platform restricts to this user");
  }
};

/**
 * A startup failure the bridge explains itself.
 *
 * Its message is written by the bridge and carries no path, so it can be
 * printed. A system error carries a filesystem path in its message and is
 * never printed.
 */
class StartupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StartupError";
  }
}

/**
 * The session directory must be a real directory that this user owns.
 *
 * The default sits in a root the bridge does not own — the temp dir outside Windows,
 * the app-data root inside them — where a symlink of the same name would send the
 * session file and the socket into a foreign directory.
 * A directory owned by another user is not the bridge's to lock down either.
 * Both are refused before the directory is created or changed.
 */
const assertSessionDirectory = (directory: string): void => {
  let stats: Stats;
  try {
    stats = lstatSync(directory);
  } catch {
    // The directory does not exist yet: the bridge creates it and owns it.
    return;
  }
  if (stats.isSymbolicLink()) {
    throw new StartupError("the session directory must not be a symbolic link");
  }
  if (!stats.isDirectory()) {
    throw new StartupError("the session directory must be a directory");
  }
  const uid = process.getuid?.();
  if (uid !== undefined && statSync(directory).uid !== uid) {
    throw new StartupError("the session directory must be owned by this user");
  }
};

/**
 * True when a bridge is already listening on the socket path.
 *
 * A crashed bridge leaves its socket file behind, and that file has to go
 * before the bridge can start again. A bridge that is still running must not
 * be taken over: the second start refuses instead.
 */
const isSocketInUse = (socketPath: string): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect(socketPath);
    const finish = (inUse: boolean): void => {
      socket.destroy();
      resolve(inUse);
    };
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });

/**
 * Read the command line.
 *
 * The arguments are read from the array, never from a shell string, so an
 * argument is never interpreted as a command.
 */
const parseArgs = (argv: string[]): Options => {
  const options: Options = { socket: null, sessionDir: null, workspaces: [], version: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--version") {
      options.version = true;
      continue;
    }
    if (argument === "--socket" || argument === "--session-dir" || argument === "--workspace") {
      const value = argv[index + 1];
      if (value === undefined) {
        throw new Error(`${argument} needs a value`);
      }
      index += 1;
      if (argument === "--socket") {
        options.socket = value;
      } else if (argument === "--session-dir") {
        options.sessionDir = value;
      } else {
        options.workspaces.push(value);
      }
      continue;
    }
    throw new Error("unknown argument");
  }
  return options;
};

const main = async (): Promise<void> => {
  const options = parseArgs(process.argv.slice(2));
  if (options.version) {
    process.stdout.write(`${BRIDGE_VERSION}\n`);
    return;
  }
  if (options.workspaces.length === 0) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }

  // The directory is refused while it is still the value the environment composed: `path.resolve`
  // would anchor a relative one at the process's working directory — the repository the person
  // pointed the bridge at — and `assertSessionDirectory` returns quietly when the path does not exist
  // yet, so nothing downstream would catch it. The root rule cannot fix this case; a relative home
  // directory, or an empty temp directory, has no local root to substitute. The message names no
  // path: a refused value never reaches a log line or an error response (AGENTS.md §5.3).
  const composedSessionDirectory = options.sessionDir ?? defaultSessionDir();
  if (!path.isAbsolute(composedSessionDirectory)) {
    throw new StartupError("a session directory must be an absolute path");
  }
  const sessionDirectory = path.resolve(composedSessionDirectory);
  assertSessionDirectory(sessionDirectory);
  mkdirSync(sessionDirectory, { recursive: true, mode: 0o700 });
  chmodSync(sessionDirectory, 0o700);
  // An explicit `--socket` still wins, so a runbook that names an address keeps working; omitted,
  // the address is the platform's and there is one rule for it rather than one per caller.
  // The default is named only after the directory exists, because it is derived from the
  // directory's real path and a fresh first run has not created that path yet. A pipe is not a
  // filesystem path: resolving one corrupts it, so only a plain path gets resolved.
  const socketPath =
    options.socket === null
      ? bridgeEndpoint(sessionDirectory)
      : isNamedPipe(options.socket)
        ? options.socket
        : path.resolve(options.socket);
  // The socket lives in the bridge's own private directory, next to the
  // session file that holds the token. A shared directory is never locked
  // down by the bridge, so the socket may not live in one. A pipe is inside
  // no directory: the private-directory rule holds there through the session
  // file that carries the token, and the address is a hash of it, not a path in it.
  if (!isNamedPipe(socketPath)) {
    const relative = path.relative(sessionDirectory, socketPath);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new StartupError("the socket must be inside the session directory");
    }
  }
  // The real paths decide: a symlinked subdirectory would put the socket
  // outside the private directory the bridge just locked down.
  if (!isNamedPipe(socketPath)) {
    const realSessionDirectory = realpathSync(sessionDirectory);
    let realSocketDirectory: string;
    try {
      realSocketDirectory = realpathSync(path.dirname(socketPath));
    } catch {
      throw new StartupError("the socket's directory does not exist");
    }
    const realRelative = path.relative(realSessionDirectory, realSocketDirectory);
    if (realRelative.startsWith("..") || path.isAbsolute(realRelative)) {
      throw new StartupError("the socket must be inside the session directory");
    }
  }

  let workspaces: WorkspaceRegistry;
  try {
    workspaces = createWorkspaceRegistry(options.workspaces);
  } catch (error) {
    // The registry's own messages name no path, so the operator learns why
    // the bridge refused to start.
    throw new StartupError(
      error instanceof Error ? error.message : "the workspace roots are not usable",
    );
  }
  const token = randomBytes(32).toString("hex");
  const logger = createLogger((line) => {
    process.stderr.write(`${line}\n`);
  });
  const server = createBridgeServer({ token, workspaces, logger });

  // The session file appears when it is written; a signal that arrives before
  // that leaves nothing to remove.
  let sessionFile: string | undefined;
  // Only the bridge that bound the socket may remove it. A bridge that
  // refused to start shares the path with the live bridge, and removing the
  // socket there would take the live bridge away from its clients while it
  // keeps running.
  let boundSocket = false;
  const ignoreFailure = (error: unknown): void => {
    logger.error("bridge.shutdown.failed", {
      errorClass: error instanceof Error ? error.name : "unknown",
    });
  };
  const shutdown = async (): Promise<void> => {
    try {
      await server.close();
    } catch (error) {
      ignoreFailure(error);
    }
    // The session file carries a live token, so it goes even when the server
    // could not be closed cleanly.
    if (sessionFile !== undefined) {
      try {
        removeSessionFile(sessionFile);
      } catch (error) {
        ignoreFailure(error);
      }
    }
    // The socket belongs to the bridge that bound it. A bridge that never
    // bound it must not remove the file, or the live bridge loses the socket
    // its clients connect to. A pipe has no file to remove, and removing its
    // name would take a live bridge's address.
    if (boundSocket && !isNamedPipe(socketPath)) {
      try {
        rmSync(socketPath, { force: true });
      } catch (error) {
        ignoreFailure(error);
      }
    }
    process.exit(0);
  };
  const handleSignal = (): void => {
    void shutdown().catch((error: unknown) => {
      ignoreFailure(error);
      process.exit(0);
    });
  };
  // The handlers are in place before the bridge serves and before it
  // announces itself. A signal that arrives in the first moments of the
  // bridge's life must still clean up, or a session file with a live token
  // and a stale socket are left behind.
  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);

  // A bridge that crashed leaves its socket file behind: Node unlinks a Unix
  // socket on a clean close, but a killed process never gets to. A bridge
  // that is still running must not be taken over, so the socket is probed
  // before anything is removed.
  if (await isSocketInUse(socketPath)) {
    throw new StartupError("another bridge is already listening on the socket");
  }
  if (!isNamedPipe(socketPath)) {
    rmSync(socketPath, { force: true });
  }
  rmSync(path.join(sessionDirectory, SESSION_FILE_NAME), { force: true });

  // The socket listens before the session file appears, so a client that reads
  // the file never finds a socket that is not there yet.
  await server.listen(socketPath);
  boundSocket = true;
  sessionFile = writeSessionFile(sessionDirectory, {
    socketPath,
    token,
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
    bridgeVersion: BRIDGE_VERSION,
    pid: process.pid,
    workspaces: workspaces.workspaces,
  });
  process.stdout.write(`${sessionFile}\n`);
};

try {
  await main();
} catch (error) {
  // A system error carries a filesystem path in its message, so only the
  // bridge's own message is printed and the log line carries the class alone.
  const logger = createLogger((line) => {
    process.stderr.write(`${line}\n`);
  });
  logger.error("bridge.startup.failed", {
    errorClass: error instanceof Error ? error.name : "unknown",
  });
  process.stderr.write(
    error instanceof StartupError
      ? `the bridge could not start: ${error.message}\n`
      : "the bridge could not start\n",
  );
  process.exit(1);
}
