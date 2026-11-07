import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bridgeSessionDirectoryRoot } from "@codehaven/contracts";
import { probeBridgeAddress } from "../src/endpoint.ts";

/**
 * The two guarantees the bridge's suites assert, stated once, in the currency the running platform
 * actually keeps. Every file that tests them imports these helpers rather than carrying its own
 * copy of the rule.
 *
 * The file carries one more shared helper, `isReachable`: a suite that claims the token is private
 * usually has to claim the address is free beside it, and the two are made of the same fixture, so
 * they live together rather than in a second file every suite has to import.
 *
 * **Only this user reaches the token.** Outside Windows that is a mode bit: `0700` on the directory
 * the session file lives in, `0600` on the file. Inside Windows there is no such bit — `chmodSync`
 * changes nothing a reader can see (measured 2026-11-03: `0700`, `0755` and `0644` all report `666`
 * here). What restricts a directory to its owner there is its security descriptor, the one `icacls`
 * prints, which a fresh directory inherits from the app-data root the OS restricts to this account.
 *
 * **A planted link cannot lead a write or a launch out of an approved directory.** Windows refuses a
 * symlink without Developer Mode (`EPERM`, measured: the registry key is absent on this machine) and
 * allows a junction with no privilege. `lstat` reports a junction as a symbolic link and
 * `realpath` resolves it to its target, so a guard under test sees the same thing it sees on POSIX.
 */

/**
 * Where a test puts a fixture that has to be private to this user.
 *
 * This is the root production uses, not a copy of the rule: `bridgeSessionDirectoryRoot` is the one
 * implementation, and a fixture that sat somewhere else would assert a property the product does
 * not have. Outside Windows it is the temp directory — the mode bits carry the guarantee there, and
 * `chmod` works on any path. On Windows it is the local app-data directory, because the descriptor
 * inherited from it is what carries the guarantee, and `os.tmpdir()` is not that directory: measured
 * here, `%TEMP%` hands `Modify` to two further account SIDs, so a session file written into it is
 * readable by another local account.
 */
export const privateRoot = (): string =>
  bridgeSessionDirectoryRoot({
    platform: process.platform,
    localAppData: process.env.LOCALAPPDATA,
    homeDirectory: os.homedir(),
    tempDirectory: os.tmpdir(),
  });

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
 * The Windows form of `0700` and `0600`: the path is its own object, it sits under the root
 * production resolves, and its security descriptor names no account beyond this one.
 *
 * **The descriptor below is the only carrier of privacy here.** No location assertion in this
 * repository can separate `%TEMP%` from `%LOCALAPPDATA%` on this machine — `%TEMP%` is a *child* of
 * `%LOCALAPPDATA%` (measured 2026-11-03), so any containment check a test could write passes for the
 * very directory this rule exists to reject.
 *
 * So the containment check is a **wiring check**, not a privacy one: a fixture is made under
 * `privateRoot()`, which is whatever root `bridgeSessionDirectoryRoot` answers, so this check passes
 * for any root the rule names and holds only that the fixture and production agree on it — which is
 * what makes the descriptor underneath a statement about the directory the bridge actually uses
 * rather than about a directory the test invented. Where a root is wrong it is the rule that refuses
 * it (an app-data value that is the temp directory, or a redirect to a share, falls back to the home
 * join — see `packages/contracts/test/bridge.test.ts`); this check cannot and does not claim to.
 */
const assertWindowsPrivate = (target: string): void => {
  assert.equal(
    lstatSync(target).isSymbolicLink(),
    false,
    "a planted link carries no permissions of its own",
  );
  // Anchored on `privateRoot()` itself, the root production resolves, so a fixture can never sit
  // outside it — and the check stops depending on `LOCALAPPDATA` and `os.homedir()` agreeing.
  const root = path.resolve(privateRoot());
  const resolved = path.resolve(realpathSync(target));
  assert.ok(
    resolved === root || resolved.startsWith(root + path.sep),
    `the fixture is not under the root production resolves: ${resolved}`,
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

/**
 * Ask the platform whether an address still answers, in the one currency both platforms share.
 *
 * A named pipe has no file to check, so `existsSync` says nothing about it; a fresh connect says
 * everything. This is the suites' half of `probeBridgeAddress` — reachable means it answered, and
 * nothing else — written once because the two suites that needed it each carried a byte-identical
 * copy of it, and the bridge's own startup probe carried a third without a timeout. One rule, one
 * implementation (AGENTS.md §5.2).
 */
export const isReachable = async (endpoint: string, timeoutMs = 2_000): Promise<boolean> =>
  (await probeBridgeAddress(endpoint, timeoutMs)) === "answered";

/** Plant a directory link at `link` pointing at `target`, of the kind this platform allows. */
export const plantDirectoryLink = (target: string, link: string): void => {
  symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
};
