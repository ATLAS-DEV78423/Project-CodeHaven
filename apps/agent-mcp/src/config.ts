/// <reference types="node" />
import { readFile } from "node:fs/promises";
import {
  hasControlCharacter,
  type LaneId,
  laneIdSchema,
  type SessionId,
  sessionIdSchema,
  type WorkspaceId,
  workspaceIdSchema,
} from "@codehaven/contracts";

/**
 * This server's configuration — the file the extension writes for one run.
 *
 * WHAT IS IN IT, AND WHAT IS NOT
 *
 * The file names the API, the workspace, the lane, the session and the *path*
 * of the capability file:
 *
 *     { "apiUrl": "...", "workspaceId": "...", "laneId": "...",
 *       "sessionId": "...", "capabilityFile": "<absolute path>" }
 *
 * The capability itself is not in it: the token lives in the capability file
 * and only its path travels here (Ruling 6). Nothing comes from the
 * environment either — a launch declares its whole environment, and
 * `LAUNCH_ENV_ALLOWLIST` is closed, so this server is configured by a file
 * (AGENTS.md §5.3).
 */
export type AgentMcpConfig = {
  /** The API's base URL, e.g. `http://127.0.0.1:8787`. */
  readonly apiUrl: string;
  /** The workspace every request is scoped to. */
  readonly workspaceId: WorkspaceId;
  /** The lane this server speaks as. It never comes from the model. */
  readonly laneId: LaneId;
  /** The session this run belongs to. */
  readonly sessionId: SessionId;
  /** The absolute path of the capability file. The path travels; the token does not. */
  readonly capabilityFile: string;
};

/**
 * A configuration that could not be used.
 *
 * The message names the fault and never the value: a path can be a secret, and
 * a refused path must not appear in an error (AGENTS.md §5.3).
 */
export class AgentMcpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentMcpConfigError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An absolute path, in either separator, without a control character. */
const isPath = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  !hasControlCharacter(value) &&
  /^(?:[A-Za-z]:[\\/]|\/)/.test(value);

/** An `http` or `https` URL with a host. */
const isApiUrl = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length === 0) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.host.length > 0;
  } catch {
    return false;
  }
};

/** The id shapes the contract already defines — not a second set of rules. */
const readId = <T>(schema: { parse: (value: unknown) => T }, value: unknown): T | undefined => {
  try {
    return schema.parse(value);
  } catch {
    return undefined;
  }
};

/**
 * Read and check the configuration file.
 *
 * Every failure is a fixed sentence: the file's path and its contents are
 * never echoed, because a path can be a secret and a value can be another
 * lane's business.
 */
export const readConfigFile = async (path: string): Promise<AgentMcpConfig> => {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    throw new AgentMcpConfigError("the configuration file could not be read");
  }
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    throw new AgentMcpConfigError("the configuration file is not JSON");
  }
  if (!isRecord(value)) {
    throw new AgentMcpConfigError("the configuration file is not an object");
  }
  const { apiUrl, workspaceId, laneId, sessionId, capabilityFile } = value;
  if (!isApiUrl(apiUrl)) {
    throw new AgentMcpConfigError("the configuration file has no usable apiUrl");
  }
  const workspace = readId(workspaceIdSchema, workspaceId);
  if (workspace === undefined) {
    throw new AgentMcpConfigError("the configuration file has no usable workspaceId");
  }
  const lane = readId(laneIdSchema, laneId);
  if (lane === undefined) {
    throw new AgentMcpConfigError("the configuration file has no usable laneId");
  }
  const session = readId(sessionIdSchema, sessionId);
  if (session === undefined) {
    throw new AgentMcpConfigError("the configuration file has no usable sessionId");
  }
  if (!isPath(capabilityFile)) {
    throw new AgentMcpConfigError("the configuration file has no usable capabilityFile");
  }
  return {
    apiUrl,
    workspaceId: workspace,
    laneId: lane,
    sessionId: session,
    capabilityFile,
  };
};
