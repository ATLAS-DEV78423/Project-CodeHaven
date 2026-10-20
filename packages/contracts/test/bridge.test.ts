import assert from "node:assert/strict";
import test from "node:test";
import {
  BRIDGE_MAX_MESSAGE_BYTES,
  BRIDGE_MAX_WORKSPACE_ROOT_LENGTH,
  BRIDGE_MAX_WORKSPACES,
  BRIDGE_PROTOCOL_VERSION,
  BRIDGE_SESSION_FILE_NAME,
  bridgeCommandSchema,
  bridgeRequestSchema,
  bridgeResponseSchema,
  bridgeSessionDirectoryName,
  bridgeSessionFileSchema,
  gitStatusResultSchema,
  handshakeResultSchema,
  processLaunchPayloadSchema,
} from "../src/bridge.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const TOKEN = "0123456789abcdef0123456789abcdef";
const COMMIT = "b".repeat(40);

const HANDSHAKE_PAYLOAD = {
  token: TOKEN,
  protocolVersion: 1,
  clientVersion: "1.0.0",
};

const LAUNCH_PAYLOAD = {
  workspaceId: UUID,
  executable: "/bin/echo",
  args: ["a", "b"],
  cwd: "/tmp/ws",
  approval: { approvedAt: "2026-10-20T10:00:00.000Z", approvedBy: "user" },
};

test("the protocol version is 1", () => {
  assert.equal(BRIDGE_PROTOCOL_VERSION, 1);
});

test("the frame cap is 64 KiB", () => {
  assert.equal(BRIDGE_MAX_MESSAGE_BYTES, 65_536);
});

test("the workspace caps are the exported limits", () => {
  const workspaces = Array.from({ length: BRIDGE_MAX_WORKSPACES }, () => ({
    workspaceId: UUID,
    root: "/tmp/ws",
  }));
  const result = {
    protocolVersion: 1,
    bridgeVersion: "0.1.0",
    workspaces,
  };

  assert.equal(handshakeResultSchema.safeParse(result).success, true);
  assert.equal(
    handshakeResultSchema.safeParse({
      ...result,
      workspaces: [...workspaces, ...workspaces].slice(0, BRIDGE_MAX_WORKSPACES + 1),
    }).success,
    false,
  );
  assert.equal(
    handshakeResultSchema.safeParse({
      ...result,
      workspaces: [{ workspaceId: UUID, root: `/${"r".repeat(BRIDGE_MAX_WORKSPACE_ROOT_LENGTH)}` }],
    }).success,
    false,
  );
  assert.equal(
    handshakeResultSchema.safeParse({
      ...result,
      workspaces: [
        { workspaceId: UUID, root: `/${"r".repeat(BRIDGE_MAX_WORKSPACE_ROOT_LENGTH - 1)}` },
      ],
    }).success,
    true,
  );
});

test("a command is one of the known ones", () => {
  assert.equal(bridgeCommandSchema.parse("handshake"), "handshake");
  assert.equal(bridgeCommandSchema.safeParse("process.run").success, false);
  assert.equal(bridgeCommandSchema.safeParse("HANDshake").success, false);
});

test("a handshake request parses", () => {
  const request = bridgeRequestSchema.parse({
    id: "r1",
    command: "handshake",
    payload: HANDSHAKE_PAYLOAD,
  });

  assert.equal(request.id, "r1");
  assert.equal(request.command, "handshake");
});

test("a handshake request needs a full token", () => {
  const result = bridgeRequestSchema.safeParse({
    id: "r1",
    command: "handshake",
    payload: { ...HANDSHAKE_PAYLOAD, token: TOKEN.slice(0, 15) },
  });

  assert.equal(result.success, false);
});

test("a handshake request carries a positive protocol version", () => {
  // The shape accepts any positive version. Which version a bridge supports is
  // the server's policy, so the version is compared there and not pinned here.
  const accepted = bridgeRequestSchema.safeParse({
    id: "r1",
    command: "handshake",
    payload: { ...HANDSHAKE_PAYLOAD, protocolVersion: 2 },
  });

  assert.equal(accepted.success, true);

  for (const version of [0, -1, 1.5]) {
    const rejected = bridgeRequestSchema.safeParse({
      id: "r1",
      command: "handshake",
      payload: { ...HANDSHAKE_PAYLOAD, protocolVersion: version },
    });

    assert.equal(rejected.success, false);
  }
});

test("a handshake request needs a client version", () => {
  const result = bridgeRequestSchema.safeParse({
    id: "r1",
    command: "handshake",
    payload: { ...HANDSHAKE_PAYLOAD, clientVersion: "" },
  });

  assert.equal(result.success, false);
});

test("a request rejects an undeclared top-level key", () => {
  const result = bridgeRequestSchema.safeParse({
    id: "r1",
    command: "handshake",
    payload: HANDSHAKE_PAYLOAD,
    extra: true,
  });

  assert.equal(result.success, false);
});

test("a request rejects a payload that does not match its command", () => {
  const result = bridgeRequestSchema.safeParse({
    id: "r1",
    command: "process.launch",
    payload: HANDSHAKE_PAYLOAD,
  });

  assert.equal(result.success, false);
});

test("a request rejects an unknown command", () => {
  const result = bridgeRequestSchema.safeParse({
    id: "r1",
    command: "not.a.command",
    payload: {},
  });

  assert.equal(result.success, false);
});

test("a workspace list request carries no payload fields", () => {
  const result = bridgeRequestSchema.safeParse({
    id: "r1",
    command: "workspace.list",
    payload: { extra: 1 },
  });

  assert.equal(result.success, false);
});

test("a launch payload parses", () => {
  const payload = processLaunchPayloadSchema.parse(LAUNCH_PAYLOAD);

  assert.equal(payload.executable, "/bin/echo");
  assert.equal(payload.approval.approvedBy, "user");
});

test("a launch payload needs an approval", () => {
  const { approval: _approval, ...withoutApproval } = LAUNCH_PAYLOAD;

  assert.equal(processLaunchPayloadSchema.safeParse(withoutApproval).success, false);
});

test("a launch payload is approved by a user only", () => {
  const result = processLaunchPayloadSchema.safeParse({
    ...LAUNCH_PAYLOAD,
    approval: { ...LAUNCH_PAYLOAD.approval, approvedBy: "system" },
  });

  assert.equal(result.success, false);
});

test("a launch payload carries no environment", () => {
  const result = processLaunchPayloadSchema.safeParse({ ...LAUNCH_PAYLOAD, env: { PATH: "/bin" } });

  assert.equal(result.success, false);
});

test("a launch argument is capped in length", () => {
  const result = processLaunchPayloadSchema.safeParse({
    ...LAUNCH_PAYLOAD,
    args: ["x".repeat(1025)],
  });

  assert.equal(result.success, false);
});

test("a launch carries a bounded number of arguments", () => {
  const result = processLaunchPayloadSchema.safeParse({
    ...LAUNCH_PAYLOAD,
    args: Array.from({ length: 33 }, () => "x"),
  });

  assert.equal(result.success, false);
});

test("a legal launch payload fits a legal frame", () => {
  const payload = {
    ...LAUNCH_PAYLOAD,
    args: Array.from({ length: 32 }, () => "x".repeat(1024)),
  };

  const frame = JSON.stringify({ id: "r1", command: "process.launch", payload });

  assert.equal(Buffer.byteLength(frame, "utf8") <= BRIDGE_MAX_MESSAGE_BYTES, true);
});

test("a legal workspace list fits a legal frame", () => {
  const payload = {
    workspaces: Array.from({ length: 16 }, () => ({
      workspaceId: UUID,
      root: `/${"r".repeat(1023)}`,
    })),
  };

  const frame = JSON.stringify({ id: "r1", command: "workspace.list", payload });

  assert.equal(Buffer.byteLength(frame, "utf8") <= BRIDGE_MAX_MESSAGE_BYTES, true);
});

test("an ok response parses", () => {
  const response = bridgeResponseSchema.parse({
    id: "r1",
    status: "ok",
    payload: { any: "thing" },
  });

  assert.equal(response.status, "ok");
});

test("an error response parses", () => {
  const response = bridgeResponseSchema.parse({
    id: "r1",
    status: "error",
    error: { code: "unauthorized", message: "bad token" },
  });

  assert.equal(response.status, "error");
});

test("a response is either ok or an error, never both", () => {
  const result = bridgeResponseSchema.safeParse({
    id: "r1",
    status: "ok",
    payload: {},
    error: { code: "unauthorized", message: "bad token" },
  });

  assert.equal(result.success, false);
});

test("a response rejects an undeclared key", () => {
  const result = bridgeResponseSchema.safeParse({
    id: "r1",
    status: "ok",
    payload: {},
    extra: true,
  });

  assert.equal(result.success, false);
});

test("a session file parses", () => {
  const session = bridgeSessionFileSchema.parse({
    socketPath: "/tmp/x/bridge.sock",
    token: TOKEN,
    protocolVersion: 1,
    bridgeVersion: "0.1.0",
    pid: 4242,
    workspaces: [{ workspaceId: UUID, root: "/tmp/ws" }],
  });

  assert.equal(session.pid, 4242);
});

test("a session file lists its workspaces", () => {
  const result = bridgeSessionFileSchema.safeParse({
    socketPath: "/tmp/x/bridge.sock",
    token: TOKEN,
    protocolVersion: 1,
    bridgeVersion: "0.1.0",
    pid: 4242,
  });

  assert.equal(result.success, false);
});

test("the session file name is the shared convention", () => {
  assert.equal(BRIDGE_SESSION_FILE_NAME, "session.json");
});

test("the session directory belongs to one user", () => {
  assert.equal(bridgeSessionDirectoryName("ada"), "codehaven-bridge-ada");
});

test("a handshake result parses", () => {
  const result = handshakeResultSchema.parse({
    protocolVersion: 1,
    bridgeVersion: "0.1.0",
    workspaces: [{ workspaceId: UUID, root: "/tmp/ws" }],
  });

  assert.equal(result.protocolVersion, 1);
});

test("a handshake result needs the agreed protocol version", () => {
  const result = handshakeResultSchema.safeParse({
    protocolVersion: 2,
    bridgeVersion: "0.1.0",
    workspaces: [{ workspaceId: UUID, root: "/tmp/ws" }],
  });

  assert.equal(result.success, false);
});

test("a git status result parses", () => {
  const result = gitStatusResultSchema.parse({
    workspaceId: UUID,
    repositoryRoot: "/tmp/ws",
    branch: "main",
    head: COMMIT,
  });

  assert.equal(result.branch, "main");
});

test("a git status result needs a branch or none at all", () => {
  const result = gitStatusResultSchema.safeParse({
    workspaceId: UUID,
    repositoryRoot: "/tmp/ws",
    branch: "",
    head: COMMIT,
  });

  assert.equal(result.success, false);
});

test("a git status result needs a lowercase commit hash", () => {
  const result = gitStatusResultSchema.safeParse({
    workspaceId: UUID,
    repositoryRoot: "/tmp/ws",
    branch: "main",
    head: COMMIT.toUpperCase(),
  });

  assert.equal(result.success, false);
});
