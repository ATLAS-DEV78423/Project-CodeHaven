import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { createServer, Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { bridgeEndpoint, isNamedPipe, probeBridgeAddress } from "../src/endpoint.ts";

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
  // AGENTS.md §5.1: a skip names the platform property it cannot express. Here the property is a
  // comparison against a socket *file*, and this platform's address is a pipe name with no file.
  skip:
    process.platform === "win32"
      ? "the address rule returns a named pipe here, so there is no socket file beside the session file to compare against"
      : false,
}, () => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-"));
  assert.equal(bridgeEndpoint(directory), path.join(directory, "bridge.sock"));
  assert.equal(isNamedPipe(bridgeEndpoint(directory)), false);
});

test("the endpoint is a named pipe on Windows", {
  // The mirror of the case above, named for the same rule: on every other platform the address rule
  // returns a socket path, so there is no pipe to assert the shape of.
  skip:
    process.platform !== "win32"
      ? "the address rule returns a socket path outside Windows, so there is no named pipe to assert the shape of"
      : false,
}, () => {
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

test("the probe tells a free address from a listening one", async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-probe-"));
  const endpoint = bridgeEndpoint(directory);
  assert.equal(await probeBridgeAddress(endpoint), "refused", "nothing is behind the address yet");

  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(endpoint, () => resolve());
  });
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  assert.equal(await probeBridgeAddress(endpoint), "answered");
});

test("the probe calls an address that never answers silent", async () => {
  // The case that used to wedge the bridge's startup: a process holding the name that neither accepts
  // the connection nor refuses it left the probe pending, so `main()` never reached its listen. No
  // portable fixture can wedge a real pipe name, so the never-connecting socket comes through the
  // seam `probeBridgeAddress` documents — and what this pins is that every attempt settles: the
  // bridge's own refusal then reads `silent` the same way it reads `answered`, and fails closed.
  const outcome = await probeBridgeAddress(
    "\\\\.\\pipe\\codehaven-an-address-that-never-answers",
    25,
    () => new Socket(),
  );

  assert.equal(outcome, "silent");
});
