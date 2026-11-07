import assert from "node:assert/strict";
import path from "node:path";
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
  bridgeSessionDirectoryPath,
  bridgeSessionDirectoryRoot,
  bridgeSessionFileSchema,
  gitDiffPayloadSchema,
  gitStatusResultSchema,
  handshakeResultSchema,
  LAUNCH_ENV_ALLOWLIST,
  LAUNCH_ENV_MAX_LENGTH,
  LAUNCH_ENV_MAX_VARIABLES,
  processLaunchPayloadSchema,
  worktreeCreatePayloadSchema,
  worktreeListPayloadSchema,
  worktreeRemovePayloadSchema,
} from "../src/bridge.ts";
import { laneStateResultSchema } from "../src/git.ts";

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
  env: { PATH: "/bin" },
  approval: {
    approvedAt: "2026-10-20T10:00:00.000Z",
    approvedBy: "user",
    executable: "/bin/echo",
    args: ["a", "b"],
    cwd: "/tmp/ws",
  },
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

test("the Windows session root is the local app-data directory, not the temp directory", () => {
  const tempDirectory = "X:\\Users\\ada\\AppData\\Local\\Temp";
  const root = bridgeSessionDirectoryRoot({
    platform: "win32",
    localAppData: "X:\\Users\\ada\\AppData\\Local",
    homeDirectory: "X:\\Users\\ada",
    tempDirectory,
  });

  assert.equal(root, "X:\\Users\\ada\\AppData\\Local");
  // The reason this rule exists: `%TEMP%`'s security descriptor can name other accounts on the
  // machine and a fresh directory inherits it, so a token written there is readable by another
  // local account. The app-data root is the directory Windows restricts to this user.
  assert.notEqual(root, tempDirectory);
});

/**
 * The win32 root for a machine whose home directory is `X:\Users\ada`, with `LOCALAPPDATA` handed in
 * exactly as the environment would carry it.
 */
const win32Root = (localAppData: string | undefined): string =>
  bridgeSessionDirectoryRoot({
    platform: "win32",
    localAppData,
    homeDirectory: "X:\\Users\\ada",
    tempDirectory: "X:\\Users\\ada\\AppData\\Local\\Temp",
  });

/** The home fallback, spelled as a literal rather than re-joined by the test. */
const WIN32_HOME_FALLBACK = "X:\\Users\\ada\\AppData\\Local";

test("a Windows machine with no local app data falls back to app data under the home directory", () => {
  const root = win32Root(undefined);

  // The fallback is joined with the win32 separator by the rule itself, so this compares to a
  // literal: a win32 input evaluated on a POSIX host must read exactly as it does here.
  assert.equal(root, WIN32_HOME_FALLBACK);
  assert.notEqual(root, "X:\\Users\\ada\\AppData\\Local\\Temp");
});

test("an empty local app data is no root at all, so it falls back", () => {
  // `"" ?? fallback` is `""`, and `path.join("", "codehaven-bridge-ada")` is the RELATIVE
  // `codehaven-bridge-ada` — which `main.ts` resolves against the process's cwd. The bridge would
  // mkdir a token-bearing directory into the repository the person pointed it at, where `git add -A`,
  // a backup or a sync folder can carry the token out.
  assert.equal(win32Root(""), WIN32_HOME_FALLBACK);
});

test("a blank local app data falls back too", () => {
  // `||` would keep this one: whitespace is truthy and joins to a relative directory all the same.
  assert.equal(win32Root("   "), WIN32_HOME_FALLBACK);
});

test("a relative local app data falls back rather than naming a directory under the cwd", () => {
  assert.equal(win32Root("AppData\\Local"), WIN32_HOME_FALLBACK);
});

test("a local app data that is the temp directory falls back too", () => {
  // The rule exists because of the temp directory's descriptor, so a `LOCALAPPDATA` that points at it
  // is the environment asking for the accounts that can read the token: measured here, the temp
  // directory hands `Modify` to two further account SIDs. Being absolute is not enough.
  const tempDirectory = "X:\\Users\\ada\\AppData\\Local\\Temp";
  const root = bridgeSessionDirectoryRoot({
    platform: "win32",
    localAppData: tempDirectory,
    homeDirectory: "X:\\Users\\ada",
    tempDirectory,
  });

  assert.notEqual(root, tempDirectory, "the token's root must not be the temp directory");
  assert.equal(root, WIN32_HOME_FALLBACK);
  // Windows path comparison is case-insensitive, so a differently cased spelling of the same
  // directory is the same directory and falls back the same way.
  assert.equal(
    bridgeSessionDirectoryRoot({
      platform: "win32",
      localAppData: tempDirectory.toLowerCase(),
      homeDirectory: "X:\\Users\\ada",
      tempDirectory,
    }),
    WIN32_HOME_FALLBACK,
  );
});

test("a local app data redirected to a network share is refused", () => {
  // Absolute AND a share, so absolute-ness alone accepts it: the token would sit on a server, which
  // leaves the machine (AGENTS.md §5.3), and the descriptor the bridge depends on is the share's
  // rather than this account's.
  assert.equal(win32Root("\\\\file.corp\\Users$\\ada\\AppData\\Local"), WIN32_HOME_FALLBACK);
});

test("a local app data inside the temp directory is refused, not just one equal to it", () => {
  // A child inherits the descriptor it is accused of, so pointing `LOCALAPPDATA` at a subdirectory of
  // temp buys nothing: measured on this machine, `Modify` on the temp directory propagates down
  // `(OI)(CI)`. The tree, not the one directory, is what the root has to stay out of.
  const tempDirectory = "X:\\Users\\ada\\AppData\\Local\\Temp";
  for (const candidate of [`${tempDirectory}\\codehaven`, `${tempDirectory}\\a\\b\\c`]) {
    assert.equal(
      bridgeSessionDirectoryRoot({
        platform: "win32",
        localAppData: candidate,
        homeDirectory: "X:\\Users\\ada",
        tempDirectory,
      }),
      WIN32_HOME_FALLBACK,
      `${candidate} is inside the temp tree`,
    );
  }
});

test("the home fallback is held to the same rule, and a machine with no clean root is refused", () => {
  // Checking only `LOCALAPPDATA` left the fallback unguarded: a profile whose temp directory IS its
  // app data — or a `TEMP` set to a whole drive — has no root outside the temp tree at all. Writing
  // the token there anyway is the defect arriving after the rule said it would not, so the rule
  // refuses and the bridge reports it as a startup failure.
  const appDataRoot = "X:\\Users\\ada\\AppData\\Local";
  assert.throws(
    () =>
      bridgeSessionDirectoryRoot({
        platform: "win32",
        localAppData: undefined,
        homeDirectory: "X:\\Users\\ada",
        tempDirectory: appDataRoot,
      }),
    /no session directory root this platform restricts to this user/,
  );
  assert.throws(
    () =>
      bridgeSessionDirectoryRoot({
        platform: "win32",
        localAppData: undefined,
        homeDirectory: "X:\\Users\\ada",
        tempDirectory: "X:\\",
      }),
    /no session directory root this platform restricts to this user/,
  );
});

test("a home directory on a network share is refused, not composed into the fallback", () => {
  // A domain-joined machine's `os.homedir()` answers the roaming profile — a UNC path — and
  // `path.win32.isAbsolute` accepts it, so checking the fallback only for temp-containment returned
  // a share root the rule says it refuses: the token would sit where this account's descriptor does
  // not govern, which leaves the machine (AGENTS.md §5.3).
  assert.throws(
    () =>
      bridgeSessionDirectoryRoot({
        platform: "win32",
        localAppData: undefined,
        homeDirectory: "\\\\file.corp\\Users$\\ada",
        tempDirectory: "X:\\Users\\ada\\AppData\\Local\\Temp",
      }),
    /no session directory root this platform restricts to this user/,
  );
  // A current-drive-rooted spelling is refused the same way: a leading backslash is not a local disk.
  assert.throws(
    () =>
      bridgeSessionDirectoryRoot({
        platform: "win32",
        localAppData: undefined,
        homeDirectory: "\\users\\ada",
        tempDirectory: "X:\\Users\\ada\\AppData\\Local\\Temp",
      }),
    /no session directory root this platform restricts to this user/,
  );
});

test("a relative home directory is refused: the rule has no local root to substitute", () => {
  const rootForHome = (homeDirectory: string): string =>
    bridgeSessionDirectoryRoot({
      platform: "win32",
      localAppData: undefined,
      homeDirectory,
      tempDirectory: "X:\\Users\\ada\\AppData\\Local\\Temp",
    });

  // The fallback used to be checked only for temp-containment, so these two composed a RELATIVE root
  // and left the refusal to the create site — where `path.resolve` anchors the value at the
  // process's working directory, the repository the person pointed the bridge at, and the token
  // lands somewhere a `git add -A` can carry out. There is no local root to fall back to when the
  // home directory itself is relative, so the rule now refuses it here.
  for (const homeDirectory of ["", "   ", "Users\\ada", "AppData\\Local"]) {
    assert.throws(
      () => rootForHome(homeDirectory),
      /no session directory root this platform restricts to this user/,
      `${JSON.stringify(homeDirectory)} composes no local absolute root`,
    );
  }
});

test("the composition both processes call refuses a directory it cannot make absolute", () => {
  // The writer (`apps/local-agent-bridge/src/main.ts`) and the reader
  // (`apps/desktop-extension/src/extension.ts`) both compose through this one function, so the
  // refusal lives here and covers both: a relative composition reached the caller's
  // `path.resolve`, which anchors it at the process's cwd — the repository — where a planted
  // `session.json` would be read as the bridge's own and its token honoured. The message names no
  // path (AGENTS.md §5.3).
  for (const tempDirectory of ["", "   ", "var/tmp"]) {
    assert.throws(
      () =>
        bridgeSessionDirectoryPath({
          platform: "linux",
          localAppData: undefined,
          homeDirectory: "/home/ada",
          tempDirectory,
          username: "ada",
        }),
      /no session directory root this platform restricts to this user/,
      `${JSON.stringify(tempDirectory)} composes no absolute directory`,
    );
  }
  // Windows gets the same answer from the root it composes through: an empty temp directory with a
  // relative home has no local root on this machine, and the path rule refuses it too.
  assert.throws(
    () =>
      bridgeSessionDirectoryPath({
        platform: "win32",
        localAppData: "",
        homeDirectory: "Users\\ada",
        tempDirectory: "X:\\Users\\ada\\AppData\\Local\\Temp",
        username: "ada",
      }),
    /no session directory root this platform restricts to this user/,
  );
});

test("an absolute root composes an absolute directory on every platform", () => {
  // The refusal above is only half the guarantee the create site used to carry alone; this is the
  // other half — a machine with a clean root still gets its directory, on both platforms, so the
  // bridge and the extension keep working where they worked before.
  assert.equal(
    bridgeSessionDirectoryPath({
      platform: "linux",
      localAppData: undefined,
      homeDirectory: "/home/ada",
      tempDirectory: "/tmp",
      username: "ada",
    }),
    "/tmp/codehaven-bridge-ada",
  );
  assert.equal(
    path.win32.isAbsolute(
      bridgeSessionDirectoryPath({
        platform: "win32",
        localAppData: undefined,
        homeDirectory: "X:\\Users\\ada",
        tempDirectory: "X:\\Users\\ada\\AppData\\Local\\Temp",
        username: "ada",
      }),
    ),
    true,
  );
});

test("outside Windows the session root is the temp directory", () => {
  for (const platform of ["aix", "darwin", "freebsd", "linux", "sunos"] as const) {
    assert.equal(
      bridgeSessionDirectoryRoot({
        platform,
        localAppData: "/home/ada/.config",
        homeDirectory: "/home/ada",
        tempDirectory: "/tmp",
      }),
      "/tmp",
      `the ${platform} bridge sets 0700 on the directory it makes, so its root needs no descriptor`,
    );
  }
});

test("the session directory path is the private root with one user's name under it", () => {
  // The composition both call sites use, checked against literals rather than re-joined by the test:
  // this is the drift check for the separator rule, so a win32 platform on a POSIX host still names
  // the string a Windows machine sees, and the other way round.
  assert.equal(
    bridgeSessionDirectoryPath({
      platform: "win32",
      localAppData: "C:\\Users\\ada\\AppData\\Local",
      homeDirectory: "C:\\Users\\ada",
      tempDirectory: "C:\\Users\\ada\\AppData\\Local\\Temp",
      username: "ada",
    }),
    "C:\\Users\\ada\\AppData\\Local\\codehaven-bridge-ada",
  );
  assert.equal(
    bridgeSessionDirectoryPath({
      platform: "linux",
      homeDirectory: "/home/ada",
      localAppData: undefined,
      tempDirectory: "/tmp",
      username: "ada",
    }),
    "/tmp/codehaven-bridge-ada",
  );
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

test("the lane-state command is in both lists and its payload is strict", () => {
  // `bridgeCommandSchema` and the request union live in one file, and a name in
  // only one is a command the server can never receive.
  assert.equal(bridgeCommandSchema.safeParse("git.lane.state").success, true);
  const payload = { workspaceId: UUID, sessionId: UUID, laneId: UUID };
  assert.equal(
    bridgeRequestSchema.safeParse({ id: "r1", command: "git.lane.state", payload }).success,
    true,
  );
  // A caller cannot smuggle a commit in: the read describes a worktree, and a
  // commit in the payload would be a request for something else.
  assert.equal(
    bridgeRequestSchema.safeParse({
      id: "r1",
      command: "git.lane.state",
      payload: { ...payload, baseCommit: COMMIT },
    }).success,
    false,
  );
});

test("a lane-state result carries both facts and nothing else", () => {
  const result = {
    workspaceId: UUID,
    sessionId: UUID,
    laneId: UUID,
    conflictedPaths: ["src/index.ts"],
    mergePending: true,
  };
  assert.equal(laneStateResultSchema.safeParse(result).success, true);
  // An empty path list is a real answer: the files were resolved, or nothing
  // was ever unmerged. It is not an absence.
  assert.equal(laneStateResultSchema.safeParse({ ...result, conflictedPaths: [] }).success, true);
  assert.equal(
    laneStateResultSchema.safeParse({ ...result, mergePending: undefined }).success,
    false,
  );
  // Strict: a field the contract does not name is a field no client can read,
  // so it is refused rather than carried along.
  assert.equal(laneStateResultSchema.safeParse({ ...result, extra: 1 }).success, false);
});

test("the snapshot and apply commands have strict bridge request payloads", () => {
  const snapshotPayload = {
    workspaceId: UUID,
    sessionId: UUID,
    laneId: UUID,
    snapshotId: UUID,
    baseCommit: COMMIT,
    authorId: UUID,
    deviceId: UUID,
    idempotencyKey: "snapshot-1",
  };
  const applyPayload = {
    workspaceId: UUID,
    sessionId: UUID,
    sourceLaneId: UUID,
    targetLaneId: UUID,
    baseCommit: COMMIT,
    snapshotCommit: "c".repeat(40),
  };

  // Both names must be in `bridgeCommandSchema` and in `bridgeRequestSchema`:
  // the two lists live in one file and a name in only one is a command the
  // server can never receive.
  assert.equal(bridgeCommandSchema.safeParse("git.snapshot.create").success, true);
  assert.equal(bridgeCommandSchema.safeParse("git.apply").success, true);
  assert.equal(
    bridgeRequestSchema.safeParse({
      id: "r1",
      command: "git.snapshot.create",
      payload: snapshotPayload,
    }).success,
    true,
  );
  assert.equal(
    bridgeRequestSchema.safeParse({ id: "r1", command: "git.apply", payload: applyPayload })
      .success,
    true,
  );
  assert.equal(
    bridgeRequestSchema.safeParse({
      id: "r1",
      command: "git.apply",
      payload: { ...applyPayload, conflictedPaths: ["src/index.ts"] },
    }).success,
    false,
  );
  assert.equal(
    bridgeRequestSchema.safeParse({
      id: "r1",
      command: "git.apply",
      payload: { ...snapshotPayload },
    }).success,
    false,
  );
});

test("Git/worktree commands have strict bridge request payloads", () => {
  const common = {
    workspaceId: UUID,
    sessionId: UUID,
    laneId: UUID,
    baseCommit: COMMIT,
  };
  assert.equal(
    bridgeRequestSchema.safeParse({
      id: "r1",
      command: "git.diff",
      payload: common,
    }).success,
    true,
  );
  assert.equal(
    bridgeRequestSchema.safeParse({
      id: "r1",
      command: "git.worktree.create",
      payload: common,
    }).success,
    true,
  );
  assert.equal(
    bridgeRequestSchema.safeParse({
      id: "r1",
      command: "git.worktree.list",
      payload: { workspaceId: UUID },
    }).success,
    true,
  );
  assert.equal(
    bridgeRequestSchema.safeParse({
      id: "r1",
      command: "git.worktree.remove",
      payload: { workspaceId: UUID, sessionId: UUID, laneId: UUID },
    }).success,
    true,
  );
  assert.equal(gitDiffPayloadSchema.safeParse({ ...common, prompt: "secret" }).success, false);
  // A caller label is refused on the wire, not read and then overridden: the
  // bridge derives the label and `listWorktrees` reconstructs it from the path.
  assert.equal(
    worktreeCreatePayloadSchema.safeParse({ ...common, label: "lane-one" }).success,
    false,
  );
  assert.equal(
    worktreeCreatePayloadSchema.safeParse({ ...common, stderr: "secret" }).success,
    false,
  );
  assert.equal(
    worktreeListPayloadSchema.safeParse({ workspaceId: UUID, source: "secret" }).success,
    false,
  );
  assert.equal(
    worktreeRemovePayloadSchema.safeParse({
      workspaceId: UUID,
      sessionId: UUID,
      laneId: UUID,
      diff: "secret",
    }).success,
    false,
  );
});
