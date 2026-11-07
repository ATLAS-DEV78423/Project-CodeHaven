/// <reference types="node" />
import { readFile } from "node:fs/promises";

/**
 * The lane capability, as it is written to disk.
 *
 * THE FILE, NOT THE TOKEN
 *
 * The extension writes one file per run whose whole content is the token:
 *
 *     { "token": "<the lane capability token>" }
 *
 * The path of that file travels in the server's command line; the token
 * itself never appears in an argument, in an environment value, in a log or in
 * an error (Ruling 6, AGENTS.md §5.3). A token in argv is a token in a
 * process listing; a token in an env var is a token every child can read.
 *
 * The shape is exactly one field because the file is written by another
 * component and this server spends it: the workspace, the lane and the expiry
 * are the API's business, not this file's.
 */
export type LaneCapability = {
  readonly token: string;
};

/**
 * A capability that could not be read.
 *
 * A fixed sentence, never the value: the file holds a bearer token, and a
 * refusal must not repeat what it refused.
 */
export class LaneCapabilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LaneCapabilityError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Read the capability file.
 *
 * Called at request time, not once at startup: the file is the credential's
 * home, and a credential that is rotated on disk is a credential this server
 * must pick up without being restarted.
 */
export const readLaneCapability = async (path: string): Promise<LaneCapability> => {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    throw new LaneCapabilityError("the lane capability file could not be read");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new LaneCapabilityError("the lane capability file is not JSON");
  }
  if (!isRecord(parsed) || typeof parsed.token !== "string" || parsed.token.length === 0) {
    throw new LaneCapabilityError("the lane capability file has no token");
  }
  return { token: parsed.token };
};
