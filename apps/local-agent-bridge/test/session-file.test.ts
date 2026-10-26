import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { BRIDGE_PROTOCOL_VERSION, bridgeSessionFileSchema } from "@codehaven/contracts";
import { readSessionFile, removeSessionFile, writeSessionFile } from "../src/session-file.ts";

const SESSION = bridgeSessionFileSchema.parse({
  socketPath: "/tmp/bridge.sock",
  token: "0123456789abcdef0123456789abcdef",
  protocolVersion: BRIDGE_PROTOCOL_VERSION,
  bridgeVersion: "0.1.0",
  pid: 4242,
  workspaces: [{ workspaceId: "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55", root: "/tmp/ws" }],
});

const tempDir = (t: TestContext): string => {
  const base = mkdtempSync(path.join(tmpdir(), "codehaven-bridge-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
};

test("writeSessionFile creates a 0700 directory and a 0600 session file", (t) => {
  const directory = path.join(tempDir(t), "session-dir");

  const file = writeSessionFile(directory, SESSION);

  assert.equal(file, path.join(directory, "session.json"));
  assert.equal(statSync(directory).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("writeSessionFile corrects the modes of a pre-existing directory and file", (t) => {
  const directory = path.join(tempDir(t), "session-dir");
  mkdirSync(directory);
  chmodSync(directory, 0o755);
  const file = path.join(directory, "session.json");
  writeFileSync(file, "{}");
  chmodSync(file, 0o644);

  writeSessionFile(directory, SESSION);

  assert.equal(statSync(directory).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("writeSessionFile replaces a planted symlink instead of writing through it", (t) => {
  const base = tempDir(t);
  const directory = path.join(base, "session-dir");
  mkdirSync(directory);
  const victim = path.join(base, "victim.txt");
  writeFileSync(victim, "original");
  symlinkSync(victim, path.join(directory, "session.json"));

  const file = writeSessionFile(directory, SESSION);

  assert.equal(readFileSync(victim, "utf8"), "original");
  assert.equal(lstatSync(file).isFile(), true);
  assert.equal(statSync(file).mode & 0o777, 0o600);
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
