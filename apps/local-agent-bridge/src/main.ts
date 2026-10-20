import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { BRIDGE_PROTOCOL_VERSION, createLogger } from "@codehaven/contracts";
import { BRIDGE_VERSION, createBridgeServer } from "./server.ts";
import { removeSessionFile, writeSessionFile } from "./session-file.ts";
import { createWorkspaceRegistry } from "./workspace.ts";

interface Options {
  socket: string | null;
  workspaces: string[];
  version: boolean;
}

const USAGE = "usage: --socket <path> --workspace <root> [--workspace <root> ...]";

/**
 * Read the command line.
 *
 * The arguments are read from the array, never from a shell string, so an
 * argument is never interpreted as a command.
 */
const parseArgs = (argv: string[]): Options => {
  const options: Options = { socket: null, workspaces: [], version: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--version") {
      options.version = true;
      continue;
    }
    if (argument === "--socket" || argument === "--workspace") {
      const value = argv[index + 1];
      if (value === undefined) {
        throw new Error(`${argument} needs a value`);
      }
      index += 1;
      if (argument === "--socket") {
        options.socket = value;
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
  if (options.socket === null || options.workspaces.length === 0) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }

  const socketPath = path.resolve(options.socket);
  const sessionDirectory = path.dirname(socketPath);
  mkdirSync(sessionDirectory, { recursive: true, mode: 0o700 });
  const workspaces = createWorkspaceRegistry(options.workspaces);
  const token = randomBytes(32).toString("hex");
  const logger = createLogger((line) => {
    process.stderr.write(`${line}\n`);
  });
  const server = createBridgeServer({ token, workspaces, logger });

  // The socket listens before the session file appears, so a client that reads
  // the file never finds a socket that is not there yet.
  await server.listen(socketPath);
  const sessionFile = writeSessionFile(sessionDirectory, {
    socketPath,
    token,
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
    bridgeVersion: BRIDGE_VERSION,
    pid: process.pid,
    workspaces: workspaces.workspaces,
  });
  process.stdout.write(`${sessionFile}\n`);

  const shutdown = async (): Promise<void> => {
    await server.close();
    removeSessionFile(sessionFile);
    rmSync(socketPath, { force: true });
    process.exit(0);
  };
  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
};

try {
  await main();
} catch (error) {
  process.stderr.write(
    `the bridge could not start: ${error instanceof Error ? error.message : "unknown error"}\n`,
  );
  process.exit(1);
}
