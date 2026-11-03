import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { bridgeSessionFileSchema } from "@codehaven/contracts";
import { readSessionFile, removeSessionFile, writeSessionFile } from "../src/session-file.ts";
import {
  assertPrivateDirectory,
  assertPrivateFile,
  plantDirectoryLink,
  privateRoot,
} from "./platform-privacy.ts";

const SESSION = bridgeSessionFileSchema.parse({
  socketPath: "/tmp/bridge.sock",
  token: "0123456789abcdef0123456789abcdef",
  protocolVersion: 1,
  bridgeVersion: "0.1.0",
  pid: 4242,
  workspaces: [{ workspaceId: "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55", root: "/tmp/ws" }],
});

const tempDir = (t: TestContext): string => {
  // A session file holds the bridge token, so the fixture sits where the platform keeps it out of
  // other users' hands: mode 0700 anywhere, and on Windows the app-data root whose security
  // descriptor the OS already restricts — `privateRoot()` says which is which.
  const base = mkdtempSync(path.join(privateRoot(), "codehaven-bridge-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
};

test("writeSessionFile creates a 0700 directory and a 0600 session file", (t) => {
  const directory = path.join(tempDir(t), "session-dir");

  const file = writeSessionFile(directory, SESSION);

  assert.equal(file, path.join(directory, "session.json"));
  assertPrivateDirectory(directory);
  assertPrivateFile(file);
});

test("writeSessionFile corrects the modes of a pre-existing directory and file", (t) => {
  const directory = path.join(tempDir(t), "session-dir");
  mkdirSync(directory);
  chmodSync(directory, 0o755);
  const file = path.join(directory, "session.json");
  writeFileSync(file, "{}");
  chmodSync(file, 0o644);

  writeSessionFile(directory, SESSION);

  // Outside Windows these are the corrections: a loose pre-existing path is tightened by the write.
  // Here `chmodSync` changed no bit when it loosened them, so what the assertions below can hold is
  // the end state — the token's directory and file are private to this user after the write.
  assertPrivateDirectory(directory);
  assertPrivateFile(file);
});

test("writeSessionFile replaces a planted link instead of writing through it", (t) => {
  const base = tempDir(t);
  const directory = path.join(base, "session-dir");
  mkdirSync(directory);
  // Something else's file stands behind the planted path: a write that followed the link would put
  // the session record there instead of replacing the path. A junction is the link Windows allows
  // without Developer Mode and a directory symlink its POSIX twin, so the plant is a directory link
  // on both — `lstat` sees one reparse point either way, and `writeFileSync` on a link that leads to
  // a directory fails rather than following it, which is what the missing-removal case looks like.
  const refuge = path.join(base, "refuge");
  mkdirSync(refuge);
  const victim = path.join(refuge, "victim.txt");
  writeFileSync(victim, "original");
  plantDirectoryLink(refuge, path.join(directory, "session.json"));

  const file = writeSessionFile(directory, SESSION);

  assert.equal(readFileSync(victim, "utf8"), "original");
  assert.equal(existsSync(path.join(refuge, "session.json")), false);
  assert.equal(lstatSync(file).isFile(), true);
  assertPrivateFile(file);
});

test("readSessionFile returns what was written", (t) => {
  const directory = path.join(tempDir(t), "session-dir");
  const file = writeSessionFile(directory, SESSION);

  assert.deepEqual(readSessionFile(file), SESSION);
});

test("readSessionFile throws on invalid JSON", (t) => {
  const file = path.join(tempDir(t), "broken.json");
  writeFileSync(file, "not json at all");

  assert.throws(() => readSessionFile(file));
});

test("readSessionFile throws when a required field is missing", (t) => {
  const file = path.join(tempDir(t), "no-token.json");
  const { token: _token, ...withoutToken } = SESSION;
  writeFileSync(file, JSON.stringify(withoutToken));

  assert.throws(() => readSessionFile(file));
});

test("removeSessionFile deletes the file and tolerates a missing one", (t) => {
  const directory = path.join(tempDir(t), "session-dir");
  const file = writeSessionFile(directory, SESSION);

  removeSessionFile(file);
  assert.equal(existsSync(file), false);
  assert.doesNotThrow(() => removeSessionFile(file));
});
