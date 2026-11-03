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
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { bridgeSessionDirectoryPath, bridgeSessionFileSchema } from "@codehaven/contracts";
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
  // other users' hands: mode 0700 anywhere, and on Windows the local app-data root whose security
  // descriptor the OS already restricts. `privateRoot()` is that root — the same one production
  // resolves, because it calls the same rule — and it says which is which.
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

test("the default session directory sits in the root this platform restricts", () => {
  // Production's default, built by `bridgeSessionDirectoryPath` — the single composition both call
  // sites now call (`main.ts`'s `defaultSessionDir` and the extension's `defaultSessionFilePath`) —
  // with this machine's real values. It asserts the shared rule and the platform's branch of it,
  // and it creates nothing: no bridge is spawned, because a bridge on the default directory would
  // collide with an operator's live bridge on the same machine.
  const directory = bridgeSessionDirectoryPath({
    platform: process.platform,
    localAppData: process.env.LOCALAPPDATA,
    homeDirectory: os.homedir(),
    tempDirectory: os.tmpdir(),
    username: os.userInfo().username,
  });
  const root = privateRoot();
  // `path.resolve` drops a trailing separator, so an environment-supplied root compares the way
  // `path.join` composed it.
  const privateRootPath = path.resolve(root);

  assert.equal(directory.startsWith(`${privateRootPath}${path.sep}`), true);
  if (process.platform === "win32") {
    // The whole point of the rule: here the temp directory's descriptor can name other accounts,
    // so the default has to sit somewhere else.
    assert.notEqual(root, os.tmpdir(), "the token's root must not be the temp directory");
    return;
  }
  // Outside Windows the temp directory is the right root, because the 0700 the bridge sets on the
  // directory it creates inside it is enforced there; the two tests above assert that mode.
  assert.equal(root, os.tmpdir(), "the private root is the temp directory on this platform");
});

test("the root production resolves names no principal but this user", () => {
  if (process.platform === "win32") {
    // The real-machine half of the rule, and the falsifiable one. It asserts on the root itself,
    // which already exists, so the test creates nothing. Point the same assertion at `%TEMP%` by
    // hand and it fails on this machine: that descriptor grants `Modify` to two further account
    // SIDs, and that is the defect which moved the default out of the temp directory.
    assertPrivateDirectory(privateRoot());
    return;
  }
  // Outside Windows the root is the shared temp dir and its own mode carries nothing; the guarantee
  // is the 0700 on the directory the bridge creates inside it, asserted above.
  assert.equal(privateRoot(), os.tmpdir());
});

test("both default resolvers compose the directory with the shared rule", () => {
  // The bridge runs `main()` on import and the extension imports `vscode`, so neither default
  // resolver is callable from a test. Without this the whole rule lives in `packages/contracts` and
  // a call site reverted to a hand-joined temp path leaves every gate green — which is the drift
  // this file exists to stop. The assertion is on the wiring, the way
  // `apps/api/test/composition.test.ts` asserts the composition root's ports.
  const mainSource = new URL("../src/main.ts", import.meta.url);
  const writers = [
    { file: mainSource, label: "the bridge" },
    // The reader and the writer must land on the same directory, so they share the rule.
    {
      file: new URL("../../desktop-extension/src/extension.ts", import.meta.url),
      label: "the extension",
    },
  ];
  for (const { file, label } of writers) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /bridgeSessionDirectoryPath\(/, `${label} composes the default`);
    // Handing `os.tmpdir()` to the rule as an input is correct; joining it yourself is the defect.
    assert.doesNotMatch(
      source,
      /path\.join\(\s*(?:\w+\.)?tmpdir\(\)/,
      `${label} must not join the temp directory itself`,
    );
    assert.doesNotMatch(
      source,
      /codehaven-bridge-\$\{/,
      `${label} must not re-implement the directory name`,
    );
  }

  // The writer also refuses a directory it cannot make absolute, BEFORE it creates one:
  // `path.resolve` anchors a relative value at the process's cwd — the repository the person pointed
  // the bridge at — and `assertSessionDirectory` returns quietly when the path does not exist yet, so
  // nothing downstream catches it. One anchored pattern, not two first-match indices: an unrelated
  // `isAbsolute` check elsewhere in the file must not be able to satisfy this, and a wording fix that
  // keeps the behaviour must not break it. The message is pinned as a literal that interpolates
  // nothing, because a refused path never reaches a log line or an error response (AGENTS.md §5.3).
  const bridgeSource = readFileSync(mainSource, "utf8");
  const guard = /if \(!path\.isAbsolute\(\w+\)\) \{\s*throw new StartupError\("[^"$]*"\)/.exec(
    bridgeSource,
  );
  assert.ok(
    guard !== null,
    "the bridge refuses a session directory it cannot make absolute, with a fixed message that names no path",
  );
  const firstCreation = bridgeSource.indexOf("mkdirSync(");
  assert.ok(
    firstCreation !== -1 && firstCreation > guard.index,
    "the refusal comes before the directory holding the token is created",
  );
});
