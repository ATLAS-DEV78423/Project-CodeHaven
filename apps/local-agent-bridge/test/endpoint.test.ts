import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { bridgeEndpoint, isNamedPipe } from "../src/endpoint.ts";

test("the endpoint is stable for one session directory", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-"));
  assert.equal(bridgeEndpoint(directory), bridgeEndpoint(directory));
});

test("two session directories get two endpoints", () => {
  const first = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-a-"));
  const second = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-b-"));
  assert.notEqual(bridgeEndpoint(first), bridgeEndpoint(second));
});

test("the endpoint is the socket file beside the session file outside Windows", {
  skip: process.platform === "win32",
}, () => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-"));
  assert.equal(bridgeEndpoint(directory), path.join(directory, "bridge.sock"));
  assert.equal(isNamedPipe(bridgeEndpoint(directory)), false);
});

test("the endpoint is a named pipe on Windows", { skip: process.platform !== "win32" }, () => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-"));
  const endpoint = bridgeEndpoint(directory);
  assert.equal(isNamedPipe(endpoint), true);
  assert.match(endpoint, /^\\\\\.\\pipe\\codehaven-[0-9a-f]{32}$/);
  // The name is derived from the directory, so the same directory always reaches the same bridge —
  // and a second bridge on it still finds the address taken and refuses, exactly as on POSIX.
  assert.equal(
    endpoint.split("codehaven-")[1],
    createHash("sha256").update(realpathSync(directory)).digest("hex").slice(0, 32),
  );
});

test("a pipe name is a pipe wherever it came from", () => {
  assert.equal(isNamedPipe("\\\\.\\pipe\\codehaven-0".padEnd(32, "0")), true);
  assert.equal(isNamedPipe("/run/user/1000/bridge.sock"), false);
  assert.equal(isNamedPipe(path.join(tmpdir(), "bridge.sock")), false);
});
