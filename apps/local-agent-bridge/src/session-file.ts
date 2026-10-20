import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type BridgeSessionFile, bridgeSessionFileSchema } from "@codehaven/contracts";

/**
 * Write the session file into `directory` and return its path.
 * The directory is 0700 and the file is 0600, so only the owner can read the token.
 */
export const writeSessionFile = (directory: string, session: BridgeSessionFile): string => {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, "session.json");
  writeFileSync(file, JSON.stringify(session), { mode: 0o600 });
  return file;
};

/** Read the session file and validate it against the contract. Throws on invalid content. */
export const readSessionFile = (file: string): BridgeSessionFile =>
  bridgeSessionFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));

/** Delete the session file; a missing file is not an error. */
export const removeSessionFile = (file: string): void => {
  rmSync(file, { force: true });
};
