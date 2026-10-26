import assert from "node:assert/strict";
import test from "node:test";
import {
  AGENT_EVENT_BUFFER_MAX,
  AGENT_INSTRUCTIONS_MAX,
  agentDetectionResultSchema,
  agentPollResultSchema,
  agentSendPayloadSchema,
  agentStartPayloadSchema,
  agentStopResultSchema,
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
  LAUNCH_ENV_ALLOWLIST,
  LAUNCH_ENV_MAX_LENGTH,
  LAUNCH_ENV_MAX_VARIABLES,
  processLaunchPayloadSchema,
} from "../src/bridge.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const TOKEN = "0123456789abcdef0123456789abcdef";
const COMMIT = "b".repeat(40);

const HANDSHAKE_PAYLOAD = {
  token: TOKEN,
  protocolVersion: BRIDGE_PROTOCOL_VERSION,
  clientVersion: "1.0.0",
};

const LAUNCH_PAYLOAD = {
  workspaceId: UUID,
  env: { PATH: "/bin" },
  approval: {
    approvedAt: "2026-10-20T10:00:00.000Z",
    approvedBy: "user",
    executable: "/bin/echo",
    args: ["a", "b"],
    cwd: "/tmp/ws",
  },
};

test("the protocol version is 2, because the agent commands are in it", () => {
  assert.equal(BRIDGE_PROTOCOL_VERSION, 2);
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
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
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

  assert.equal(payload.approval.executable, "/bin/echo");
  assert.equal(payload.approval.approvedBy, "user");
  assert.deepEqual(payload.approval.args, ["a", "b"]);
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

test("the approval names the command, so a launch has no second copy of it", () => {
  // A top-level executable is not part of the shape: the command exists once.
  const result = processLaunchPayloadSchema.safeParse({
    ...LAUNCH_PAYLOAD,
    executable: "/bin/sh",
  });

  assert.equal(result.success, false);
});

test("a launch defaults to an empty environment, never an inherited one", () => {
  const { env: _env, ...withoutEnv } = LAUNCH_PAYLOAD;
  const payload = processLaunchPayloadSchema.parse(withoutEnv);

  assert.deepEqual(payload.env, {});
});

test("a launch refuses a variable outside the allowlist", () => {
  const result = processLaunchPayloadSchema.safeParse({
    ...LAUNCH_PAYLOAD,
    env: { PATH: "/bin", AWS_SECRET_ACCESS_KEY: "x" },
  });

  assert.equal(result.success, false);
});

test("a launch refuses a variable that injects code or redirects git", () => {
  for (const name of ["NODE_OPTIONS", "LD_PRELOAD", "GIT_DIR"]) {
    const result = processLaunchPayloadSchema.safeParse({
      ...LAUNCH_PAYLOAD,
      env: { [name]: "x" },
    });
    assert.equal(result.success, false, name);
  }
});

test("a launch carries a bounded number of variables", () => {
  const env = Object.fromEntries(
    Array.from({ length: LAUNCH_ENV_MAX_VARIABLES + 1 }, (_unused, index) => [
      // A long name is legal in shape; the count is what refuses it.
      `PATH${index}`,
      "x",
    ]),
  );
  const result = processLaunchPayloadSchema.safeParse({ ...LAUNCH_PAYLOAD, env });

  assert.equal(result.success, false);
});

test("a launch environment is bounded in total length", () => {
  const result = processLaunchPayloadSchema.safeParse({
    ...LAUNCH_PAYLOAD,
    env: { PATH: "x".repeat(LAUNCH_ENV_MAX_LENGTH) },
  });

  assert.equal(result.success, false);
});

test("the allowlist carries no credential and no injection variable", () => {
  const names = LAUNCH_ENV_ALLOWLIST as readonly string[];

  for (const name of names) {
    assert.equal(/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/.test(name), false, name);
  }
  for (const name of ["NODE_OPTIONS", "NODE_PATH", "LD_PRELOAD", "GIT_DIR"]) {
    assert.equal(names.includes(name), false, name);
  }
  assert.equal(names.includes("PATH"), true);
});

test("a launch argument is capped in length", () => {
  const result = processLaunchPayloadSchema.safeParse({
    ...LAUNCH_PAYLOAD,
    approval: { ...LAUNCH_PAYLOAD.approval, args: ["x".repeat(1025)] },
  });

  assert.equal(result.success, false);
});

test("a launch carries a bounded number of arguments", () => {
  const result = processLaunchPayloadSchema.safeParse({
    ...LAUNCH_PAYLOAD,
    approval: {
      ...LAUNCH_PAYLOAD.approval,
      args: Array.from({ length: 33 }, () => "x"),
    },
  });

  assert.equal(result.success, false);
});

test("a legal launch payload fits a legal frame", () => {
  // The largest legal command and the largest legal environment at once.
  const payload = {
    ...LAUNCH_PAYLOAD,
    env: { PATH: "x".repeat(LAUNCH_ENV_MAX_LENGTH - 4) },
    approval: {
      ...LAUNCH_PAYLOAD.approval,
      executable: "x".repeat(4096),
      cwd: "x".repeat(4096),
      args: Array.from({ length: 32 }, () => "x".repeat(1024)),
    },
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
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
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
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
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
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
    bridgeVersion: "0.1.0",
    workspaces: [{ workspaceId: UUID, root: "/tmp/ws" }],
  });

  assert.equal(result.protocolVersion, 2);
});

test("a handshake result needs the agreed protocol version", () => {
  const result = handshakeResultSchema.safeParse({
    protocolVersion: 1,
    bridgeVersion: "0.1.0",
    workspaces: [{ workspaceId: UUID, root: "/tmp/ws" }],
  });

  assert.equal(result.success, false);
});

test("the agent commands are in the closed union, and a well-formed one parses", () => {
  assert.equal(
    bridgeRequestSchema.safeParse({ id: "1", command: "agent.detect", payload: {} }).success,
    false,
  );
  assert.equal(
    bridgeRequestSchema.safeParse({
      id: "1",
      command: "agent.detect",
      payload: { providerId: "opencode" },
    }).success,
    true,
  );
  for (const command of ["agent.start", "agent.poll", "agent.send", "agent.stop"]) {
    assert.equal(bridgeCommandSchema.safeParse(command).success, true, command);
  }
});

test("an agent start names a workspace, never a cwd or an environment", () => {
  const base = {
    providerId: "opencode",
    workspaceId: UUID,
    laneId: UUID,
    instructions: "memory only",
  };
  assert.equal(agentStartPayloadSchema.safeParse(base).success, true);
  assert.equal(agentStartPayloadSchema.safeParse({ ...base, cwd: "/tmp/w" }).success, false);
  assert.equal(
    agentStartPayloadSchema.safeParse({ ...base, env: { PATH: "/bin" } }).success,
    false,
  );
});

test("instructions beyond the prompt budget are refused, not truncated", () => {
  const base = { providerId: "opencode", workspaceId: UUID, laneId: UUID };
  assert.equal(
    agentStartPayloadSchema.safeParse({
      ...base,
      instructions: "x".repeat(AGENT_INSTRUCTIONS_MAX),
    }).success,
    true,
  );
  assert.equal(
    agentStartPayloadSchema.safeParse({
      ...base,
      instructions: "x".repeat(AGENT_INSTRUCTIONS_MAX + 1),
    }).success,
    false,
  );
});

test("a poll result carries run-local sequences from one", () => {
  const event = {
    type: "session_started",
    agentState: "running",
    occurredAt: "2026-10-26T10:00:00.000Z",
  };
  assert.equal(
    agentPollResultSchema.safeParse({ events: [{ sequence: 1, event }], finished: false }).success,
    true,
  );
  assert.equal(
    agentPollResultSchema.safeParse({ events: [{ sequence: 0, event }], finished: false }).success,
    false,
  );
});

test("a poll result cannot carry more events than one run keeps", () => {
  const event = {
    type: "progress_summary",
    agentState: "running",
    occurredAt: "2026-10-26T10:00:00.000Z",
  };
  const events = Array.from({ length: AGENT_EVENT_BUFFER_MAX }, (_, index) => ({
    sequence: index + 1,
    event,
  }));
  assert.equal(agentPollResultSchema.safeParse({ events, finished: false }).success, true);
  assert.equal(
    agentPollResultSchema.safeParse({
      events: [...events, { sequence: AGENT_EVENT_BUFFER_MAX + 1, event }],
      finished: false,
    }).success,
    false,
  );
});

test("a detection result says availability, and carries no path", () => {
  assert.deepEqual(agentDetectionResultSchema.parse({ available: false }), { available: false });
});

test("a stop result uses the agent-state vocabulary", () => {
  assert.equal(
    agentStopResultSchema.safeParse({ runId: "r1", state: "cancelled", graceful: false }).success,
    true,
  );
  assert.equal(
    agentStopResultSchema.safeParse({ runId: "r1", state: "killed", graceful: false }).success,
    false,
  );
});

test("an approval message needs its id, and a text message needs its text", () => {
  assert.equal(
    agentSendPayloadSchema.safeParse({
      runId: "r1",
      message: { kind: "approval", decision: "approve" },
    }).success,
    false,
  );
  assert.equal(
    agentSendPayloadSchema.safeParse({ runId: "r1", message: { kind: "text", text: "go" } })
      .success,
    true,
  );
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
