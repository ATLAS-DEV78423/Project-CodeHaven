import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  type BridgeSessionFile,
  bridgeSessionFileSchema,
  BRIDGE_SESSION_FILE_NAME as SESSION_FILE_NAME,
} from "@codehaven/contracts";

/**
 * The name of the session file inside the session directory.
 *
 * The convention lives in the contracts, so the bridge and the extension
 * cannot drift apart.
 */
export { SESSION_FILE_NAME };

/**
 * Write the session file into `directory` and return its path.
 *
 * Who may read the token is a per-platform answer, and the modes are only half of it. On POSIX the
 * directory is 0700 and the file 0600, and they are enforced rather than requested: a directory or
 * file that already exists keeps its own mode otherwise, so both are chmodded after the write. On
 * Windows those calls are inert — NTFS reads every mode back as 438 or 493 — and the carrier is the
 * security descriptor the directory inherits, which the default-directory rule in
 * `@codehaven/contracts` chooses a root for. Nothing in this process sets or verifies that
 * descriptor; the suite asserts it (`test/platform-privacy.ts`), so an operator who points
 * `--session-dir` somewhere the platform does not restrict gets no refusal from here.
 *
 * An existing `session.json` is removed first, so a planted symlink is replaced instead of written
 * through.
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
