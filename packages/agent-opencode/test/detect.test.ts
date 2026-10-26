import assert from "node:assert/strict";
import test from "node:test";
import { detectOpenCode, openCodeCandidates } from "../src/detect.ts";

const noFiles = { exists: () => false };

test("an OPENCODE_BIN that exists is the only candidate considered", () => {
  const candidates = openCodeCandidates({
    platform: "linux",
    env: { OPENCODE_BIN: "/opt/oc/opencode", HOME: "/home/x" },
    exists: (path) => path === "/opt/oc/opencode",
  });
  assert.deepEqual(candidates, ["/opt/oc/opencode"]);
});

test("on win32 the npm shim's real executable is a candidate, and no .cmd is ever returned", () => {
  const candidates = openCodeCandidates({
    platform: "win32",
    env: { APPDATA: "C:\\Users\\x\\AppData\\Roaming" },
    exists: () => true,
  });
  assert.ok(
    candidates.some((path) => path.endsWith("@opencode/cli/bin/opencode.exe")),
    "the probed install path is missing",
  );
  assert.equal(candidates.filter((path) => path.endsWith(".cmd")).length, 0);
});

test("nothing found is reported as unavailable, not as an error", () => {
  assert.deepEqual(detectOpenCode({ platform: "linux", env: {}, ...noFiles }), { available: false });
});

test("a found binary is available, and no version is claimed before a handshake", () => {
  const detection = detectOpenCode({
    platform: "linux",
    env: { OPENCODE_BIN: "/opt/oc/opencode" },
    exists: () => true,
  });
  assert.deepEqual(detection, { available: true });
});
