import { type BridgeSessionFile, BRIDGE_SESSION_FILE_NAME as SESSION_FILE_NAME } from "@codehaven/contracts";
/**
 * The name of the session file inside the session directory.
 *
 * The convention lives in the contracts, so the bridge and the extension
 * cannot drift apart.
 */
export { SESSION_FILE_NAME };
/**
 * Write the session file into `directory` and return its path.
 * The directory is 0700 and the file is 0600, so only the owner can read the token.
 * The modes are enforced, not merely requested: a directory or file that already
 * exists keeps its own mode otherwise. An existing `session.json` is removed first,
 * so a planted symlink is replaced instead of written through.
 */
export declare const writeSessionFile: (directory: string, session: BridgeSessionFile) => string;
/** Read the session file and validate it against the contract. Throws on invalid content. */
export declare const readSessionFile: (file: string) => BridgeSessionFile;
/** Delete the session file; a missing file is not an error. */
export declare const removeSessionFile: (file: string) => void;
//# sourceMappingURL=session-file.d.ts.map