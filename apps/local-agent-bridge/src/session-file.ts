import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type BridgeSessionFile, bridgeSessionFileSchema } from "@codehaven/contracts";

/** The name of the session file inside the session directory. */
export const SESSION_FILE_NAME = "session.json";

/**
 * Write the session file into `directory` and return its path.
 * The directory is 0700 and the file is 0600, so only the owner can read the token.
 * The modes are enforced, not merely requested: a directory or file that already
 * exists keeps its own mode otherwise. An existing `session.json` is removed first,
 * so a planted symlink is replaced instead of written through.
 */
export const writeSessionFile = (directory: string, session: BridgeSessionFile): string => {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const file = path.join(directory, SESSION_FILE_NAME);
  rmSync(file, { force: true });
  writeFileSync(file, JSON.stringify(session), { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
};

/** Read the session file and validate it against the contract. Throws on invalid content. */
export const readSessionFile = (file: string): BridgeSessionFile =>
  bridgeSessionFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));

/** Delete the session file; a missing file is not an error. */
export const removeSessionFile = (file: string): void => {
  rmSync(file, { force: true });
};
