import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The two guarantees the bridge's suites assert, stated once, in the currency the running platform
 * actually keeps. Every file that tests them imports these helpers rather than carrying its own
 * copy of the rule.
 *
 * **Only this user reaches the token.** Outside Windows that is a mode bit: `0700` on the directory
 * the session file lives in, `0600` on the file. Inside Windows there is no such bit — `chmodSync`
 * changes nothing a reader can see (measured 2026-11-03: `0700`, `0755` and `0644` all report `666`
 * here). What restricts a directory to its owner there is its security descriptor, the one `icacls`
 * prints, which a fresh directory inherits from this user's own app-data root.
 *
 * **A planted link cannot lead a write or a launch out of an approved directory.** Windows refuses a
 * symlink without Developer Mode (`EPERM`, measured: the registry key is absent on this machine) and
 * allows a junction with no privilege. `lstat` reports a junction as a symbolic link and
 * `realpath` resolves it to its target, so a guard under test sees the same thing it sees on POSIX.
 */

/** The root Windows restricts to this account; `node:os` has no accessor for it. */
const appData = (): string => process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");

/**
 * Where a test puts a fixture that has to be private to this user.
 *
 * Outside Windows it is the temp directory — the mode bits carry the guarantee there, and `chmod`
 * works on any path. On Windows it is app-data, because the descriptor inherited from it is what
 * carries the guarantee, and `os.tmpdir()` is not that directory: measured here, `%TEMP%` hands
 * `Modify` to two further account SIDs, so a session file written into it is readable by another
 * local account.
 */
export const privateRoot = (): string => (process.platform === "win32" ? appData() : os.tmpdir());

/** The mode bits of `target` itself, not whatever it points at. */
const modeOf = (target: string): string => (lstatSync(target).mode & 0o777).toString(8);

/**
 * The access entries of `target`'s security descriptor, normalised and sorted.
 *
 * `icacls` prints the path it was given on the first entry's line, so that prefix comes off before
 * the entries are compared; everything else is taken as the platform printed it.
 */
const securityDescriptor = (target: string): string[] => {
  const printed = path.resolve(target);
  return execFileSync("icacls.exe", [printed], { encoding: "utf8" })
    .split(/\r?\n/)
    .map((line) => (line.startsWith(`${printed} `) ? line.slice(printed.length + 1) : line).trim())
    .filter((line) => line.includes(":("))
    .sort();
};

/** True when an entry names this account, or a principal that is not another user of the machine. */
const isOwnPrincipal = (entry: string): boolean => {
  const name = entry.slice(0, entry.indexOf(":(")).trim().toLowerCase();
  if (name === "nt authority\\system" || name === "builtin\\administrators") return true;
  // Creator-owner rights attach to whoever made the object, which is this account's own write.
  if (name === "creator owner") return true;
  return name.split("\\").pop() === os.userInfo().username.toLowerCase();
};

/** The entries that name someone who is not this user, SYSTEM or an administrator. */
const foreignEntries = (target: string): string[] =>
  securityDescriptor(target).filter((entry) => !isOwnPrincipal(entry));

/**
 * The Windows form of `0700` and `0600`: the path is its own object, it sits under the app-data root
 * whose descriptor the OS restricts, and that descriptor names no account beyond this one.
 */
const assertWindowsPrivate = (target: string): void => {
  assert.equal(
    lstatSync(target).isSymbolicLink(),
    false,
    "a planted link carries no permissions of its own",
  );
  const resolved = path.resolve(realpathSync(target));
  const privateRootPath = path.resolve(appData());
  assert.ok(
    resolved === privateRootPath || resolved.startsWith(privateRootPath + path.sep),
    `the token must live under this user's app data, not ${resolved}`,
  );
  assert.deepEqual(
    foreignEntries(target),
    [],
    "another principal can reach the directory holding the bridge token",
  );
};

/** The directory is private to this user: mode `0700`, or the descriptor that means it here. */
export const assertPrivateDirectory = (directory: string): void => {
  if (process.platform !== "win32") {
    assert.equal(modeOf(directory), "700");
    return;
  }
  assert.equal(lstatSync(directory).isDirectory(), true);
  assertWindowsPrivate(directory);
};

/** The file is private to this user: mode `0600`, or the descriptor that means it here. */
export const assertPrivateFile = (file: string): void => {
  if (process.platform !== "win32") {
    assert.equal(modeOf(file), "600");
    return;
  }
  assert.equal(lstatSync(file).isFile(), true);
  assertWindowsPrivate(file);
};

/**
 * The permission state of `target`: its mode bits outside Windows, its security descriptor inside
 * them. A test that claims the bridge left a directory alone compares this value before the run
 * with the same value after it, which is the only form of that claim this platform can hold.
 */
export const permissionsOf = (target: string): string =>
  process.platform === "win32" ? securityDescriptor(target).join("\n") : modeOf(target);

/** Plant a directory link at `link` pointing at `target`, of the kind this platform allows. */
export const plantDirectoryLink = (target: string, link: string): void => {
  symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
};
