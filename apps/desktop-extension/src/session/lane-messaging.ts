import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentMcpServer } from "@codehaven/agent-core";

/**
 * The lane's messaging files: the MCP server's configuration, and the
 * credential that server calls the message routes with.
 *
 * WHY THE AGENT PULLS ITS MESSAGES
 *
 * The single show path is the agent's own `get_messages` call. The extension
 * does not write message bodies into an agent's stdin: that would be a second
 * show path and a second delivery rule, and two rules disagree exactly when
 * it matters.
 *
 * WHY THE TOKEN IS IN A FILE AND NOT IN THE ARGUMENTS
 *
 * A token on a command line is in every process listing; a token in an
 * environment variable is in every child's environment. The token lives in one
 * file, written per run, and only the file's *path* travels — in the MCP
 * server's arguments, and in the configuration file that names the capability
 * file.
 *
 * WHY THE FILES LIVE IN A TEMPORARY DIRECTORY
 *
 * Never inside the lane's git worktree: a secret in a worktree is a secret a
 * commit can capture. Never in the user's home directory. The directory is
 * created fresh per run under the OS temp directory and removed when the run
 * ends.
 *
 * ON WINDOWS, `0600` IS INERT
 *
 * NTFS has no such bit, so the mode below does not protect anything there
 * (AGENTS.md §6.2). What protects the file is the directory's inherited ACL
 * and the token's own secrecy. The mode is set anyway because it is the
 * correct request on the platforms where it means something.
 */

/**
 * Why messaging is not available to this run.
 *
 * A code, never a sentence: the caller decides what to say, and no path, no
 * token and no server body can be expressed here (AGENTS.md §5.3).
 */
export type LaneMessagingReason =
  /** The credential could not be minted. */
  | "capability_unavailable"
  /** The built messaging program is not where it is expected. */
  | "server_unavailable"
  /** The files could not be written. */
  | "files_unavailable"
  /** The run failed before messaging was ever considered. */
  | "not_attempted";

/** What the run reports about messaging. */
export type LaneMessagingOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: LaneMessagingReason };

/** The three paths one run wrote, all absolute. */
export type LaneMcpFiles = {
  /** The built program the provider is asked to start. */
  readonly serverPath: string;
  /** The configuration file the program is pointed at. */
  readonly configPath: string;
  /** The credential file the configuration names. */
  readonly capabilityPath: string;
  /** The temporary directory that holds both files. */
  readonly directory: string;
};

/**
 * The refusal, as an error.
 *
 * A fixed sentence and a bounded code: the sentence names no path, and the
 * code is the only thing the caller may show or record.
 */
export class LaneMessagingUnavailable extends Error {
  readonly reason: Exclude<LaneMessagingReason, "not_attempted">;

  constructor(reason: Exclude<LaneMessagingReason, "not_attempted">) {
    super("The lane's messaging could not be prepared.");
    this.name = "LaneMessagingUnavailable";
    this.reason = reason;
  }
}

/** Where the built messaging program lives, relative to the extension's root. */
const MCP_SERVER_RELATIVE = path.join("agent-mcp", "dist", "server.js");

/** The names of the two files, as the program and the configuration agree on them. */
const CAPABILITY_FILE = "capability.json";
const CONFIG_FILE = "config.json";

/**
 * The directory this module was loaded from.
 *
 * The extension ships as a CommonJS bundle, so `__dirname` is the directory
 * the bundle lives in; the sources are ESM, where `import.meta.dirname` is.
 * Both are asked, and neither is assumed: a bundle that erases `import.meta`
 * must still find its own directory.
 */
const moduleDirectory = (): string | undefined => {
  const commonjs = typeof __dirname === "string" ? __dirname : undefined;
  if (commonjs !== undefined) {
    return commonjs;
  }
  const meta = import.meta as ImportMeta & { readonly dirname?: string };
  return typeof meta.dirname === "string" ? meta.dirname : undefined;
};

/** The directory and every ancestor of it, nearest first. */
const ancestors = (directory: string): readonly string[] => {
  const chain: string[] = [];
  let current = directory;
  for (;;) {
    chain.push(current);
    const parent = path.dirname(current);
    if (parent === current) {
      return chain;
    }
    current = parent;
  }
};

/** True when the path is a file this machine can read. */
const isFile = async (candidate: string): Promise<boolean> => {
  try {
    const info = await stat(candidate);
    return info.isFile();
  } catch {
    return false;
  }
};

/**
 * Where the built messaging program is.
 *
 * The program is a sibling of the extension's package — `agent-mcp` next to
 * `desktop-extension` — and it is a separate program, not a library: it is
 * never imported here, because importing it would bundle it into the
 * extension and its `dist/server.js` would not exist where the path says it
 * does.
 *
 * The search walks up from this module's own directory and looks for the
 * sibling at each level, so it finds the program whether this file is running
 * from the bundle (`<extension>/dist`) or from the sources
 * (`<extension>/src/session`).
 *
 * `undefined` means the program is not installed on this machine. That is a
 * bounded reason, never a crash.
 */
export const resolveAgentMcpServerPath = async (): Promise<string | undefined> => {
  const directory = moduleDirectory();
  if (directory === undefined) {
    return undefined;
  }
  for (const ancestor of ancestors(directory)) {
    const candidate = path.resolve(ancestor, "..", MCP_SERVER_RELATIVE);
    if (await isFile(candidate)) {
      return candidate;
    }
  }
  return undefined;
};

/**
 * What the run may be told about where the messaging program lives.
 *
 * The default is the program beside the extension's package. A caller that
 * ships it somewhere else names it here; so does a test.
 */
export type LaneMessagingOptions = {
  /** The built messaging program. Defaults to the one beside the extension. */
  readonly serverPath?: string;
};

/** What one run's messaging files are written from. */
export type WriteLaneMcpFilesInput = {
  /** The capability's token. It goes in the capability file and nowhere else. */
  readonly token: string;
  /** Where the message routes live. */
  readonly apiUrl: string;
  /** The workspace the lane belongs to. */
  readonly workspaceId: string;
  /** The lane the capability speaks for. */
  readonly laneId: string;
  /** The session the lane belongs to. */
  readonly sessionId: string;
  /** The built program to name. Defaults to the one beside the extension. */
  readonly serverPath?: string;
  /** Where the temporary directory is created. Defaults to the OS temp dir. */
  readonly tempRoot?: string;
};

/**
 * Write the two files one run's messaging needs.
 *
 * The capability file holds the token and nothing else; the configuration
 * file holds where the API is, which lane and session this is, and the path of
 * the capability file. Neither the token nor the token's path is in the
 * configuration's own arguments.
 *
 * Throws `LaneMessagingUnavailable` — a bounded reason, never a path — when
 * the program is not installed or the files cannot be written. The caller
 * treats that as "this run has no messaging", not as a failed lane.
 */
export const writeLaneMcpFiles = async (input: WriteLaneMcpFilesInput): Promise<LaneMcpFiles> => {
  const serverPath = input.serverPath ?? (await resolveAgentMcpServerPath());
  if (serverPath === undefined) {
    throw new LaneMessagingUnavailable("server_unavailable");
  }

  let directory: string;
  try {
    directory = await mkdtemp(path.join(input.tempRoot ?? tmpdir(), "codehaven-lane-"));
  } catch {
    throw new LaneMessagingUnavailable("files_unavailable");
  }

  const capabilityPath = path.join(directory, CAPABILITY_FILE);
  const configPath = path.join(directory, CONFIG_FILE);
  try {
    // The token, alone. `0600` is inert on NTFS and correct elsewhere.
    await writeFile(capabilityPath, JSON.stringify({ token: input.token }), {
      encoding: "utf8",
      mode: 0o600,
    });
    // The configuration names the capability file; it never carries the token.
    await writeFile(
      configPath,
      JSON.stringify({
        apiUrl: input.apiUrl,
        workspaceId: input.workspaceId,
        laneId: input.laneId,
        sessionId: input.sessionId,
        capabilityFile: capabilityPath,
      }),
      { encoding: "utf8", mode: 0o600 },
    );
  } catch {
    await removeLaneMcpFiles(directory);
    throw new LaneMessagingUnavailable("files_unavailable");
  }

  return { serverPath, configPath, capabilityPath, directory };
};

/**
 * Remove the temporary directory and everything in it.
 *
 * Never throws: a failed cleanup is not a failed run, and a run that ended
 * well must not be reported as broken because a file was locked.
 */
export const removeLaneMcpFiles = async (directory: string): Promise<void> => {
  try {
    await rm(directory, { recursive: true, force: true });
  } catch {
    // Nothing to do: the directory stays, and it holds an expired credential.
  }
};

/**
 * The MCP server the provider is asked to start for this run.
 *
 * One server, named `codehaven`, and its arguments name the configuration
 * file — never the credential itself. The name is a configuration key for
 * every provider, so it is a plain word.
 */
export const laneMcpServer = (files: LaneMcpFiles): AgentMcpServer => ({
  name: "codehaven",
  command: "node",
  args: [files.serverPath, "--config", files.configPath],
});
