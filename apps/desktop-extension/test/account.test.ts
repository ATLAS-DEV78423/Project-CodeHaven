/// <reference types="node" />
import assert from "node:assert/strict";
import test from "node:test";
import type { WorkspaceRole } from "@codehaven/contracts";
import type { ApiClient, ApiMe, ApiResult, ApiSession } from "../src/session/api-client.ts";
import { CREDENTIAL_KEY, type SecretStore } from "../src/session/credential.ts";
import { createAccount } from "../src/shell/account.ts";
import type { ShellHost, ShellInputOptions, ShellPickItem } from "../src/shell/host.ts";

/**
 * The sign-in flow, against a fake host and a fake client.
 *
 * Every ending is a state, and the states are what the surface paints — so these
 * tests assert on the state, not on the prompts. The prompts are asserted only where
 * they carry a decision: cancelling one is not a failure, and a password prompt is a
 * password prompt.
 */

const NOW = new Date("2026-10-24T15:00:00.000Z");
const USER = "22222222-2222-4222-8222-222222222222";
const WORKSPACE_A = "44444444-4444-4444-8444-444444444444";
const WORKSPACE_B = "55555555-5555-4555-8555-555555555555";

const session = (overrides: Partial<ApiSession> = {}): ApiSession => ({
  deviceId: "11111111-1111-4111-8111-111111111111",
  userId: USER,
  workspaceId: null,
  role: null,
  accessToken: "access-token-value",
  refreshToken: "refresh-token-value",
  accessExpiresAt: "2026-10-24T16:00:00.000Z",
  refreshExpiresAt: "2026-11-23T15:00:00.000Z",
  ...overrides,
});

const ok = <T>(value: T): ApiResult<T> => ({ ok: true, value });
const refused = <T>(
  kind:
    | "unauthorized"
    | "forbidden"
    | "not_found"
    | "rate_limited"
    | "invalid"
    | "unavailable"
    | "malformed",
): ApiResult<T> => ({ ok: false, failure: { kind, message: `the ${kind} sentence` } });

const me = (workspaces: readonly { id: string; role: WorkspaceRole }[]): ApiMe => ({
  userId: USER,
  workspaceId: null,
  workspaces: workspaces.map((workspace) => ({
    workspaceId: workspace.id,
    name: `workspace ${workspace.id.slice(0, 4)}`,
    role: workspace.role,
  })),
});

type Script = {
  signIn?: ApiResult<ApiSession>;
  me?: ApiResult<ApiMe>;
  select?: ApiResult<{ workspaceId: string; role: WorkspaceRole }>;
  refresh?: ApiResult<ApiSession>;
  signOut?: ApiResult<{ signedOut: true }>;
};

const createFakeClient = (script: Script = {}) => {
  const calls: string[] = [];
  const client: ApiClient = {
    baseUrl: "https://api.codehaven.test",
    signIn: async () => {
      calls.push("signIn");
      return script.signIn ?? refused("unauthorized");
    },
    me: async () => {
      calls.push("me");
      return script.me ?? ok(me([]));
    },
    selectWorkspace: async (_token, workspaceId) => {
      calls.push(`select:${workspaceId}`);
      return script.select ?? ok({ workspaceId, role: "editor" });
    },
    refresh: async () => {
      calls.push("refresh");
      return script.refresh ?? refused("unauthorized");
    },
    signOut: async () => {
      calls.push("signOut");
      return script.signOut ?? ok({ signedOut: true as const });
    },
    get: async () => {
      calls.push("get");
      return ok({});
    },
    // The account flow does not build a context package; the stub exists so the
    // fake satisfies the client the shell is handed.
    agentStart: async () => {
      calls.push("agentStart");
      return refused("invalid");
    },
    // The lane run's linked-repository read is not part of the account flow; the
    // stub exists so the fake satisfies the client the shell is handed.
    readWorkspaceRepository: async () => refused("invalid"),
    attachLaneWorktree: async () => refused("invalid"),
    joinLane: async () => refused("invalid"),
    appendLaneEvent: async () => refused("invalid"),
    readLaneEvents: async () => ({
      ok: true,
      value: { events: [], nextCursor: 0, latest: 0, caughtUp: true },
    }),
    // The account flow never reads, reviews or records an apply; the stubs
    // exist so the fake satisfies the client the shell is handed.
    readSnapshots: async () => ok([]),
    publishSnapshot: async () => refused("invalid"),
    reviewSnapshot: async () => refused("invalid"),
    recordSnapshotApply: async () => refused("invalid"),
    // The account flow never mints a ticket; the stub exists so the fake
    // satisfies the client the shell is handed.
    mintRealtimeTicket: async () => refused("invalid"),
    // The account flow never mints a lane capability; the stub exists so the
    // fake satisfies the client the shell is handed, and stays silent so no
    // call is recorded.
    mintLaneCapability: async () => refused("invalid"),
    openEventStream: async () => refused("invalid"),
  };
  return { client, calls };
};

type FakeHost = {
  readonly host: ShellHost;
  readonly secrets: Map<string, string>;
  readonly prompts: ShellInputOptions[];
  readonly picked: (readonly ShellPickItem[])[];
};

const createFakeHost = (
  options: { answers?: (string | undefined)[]; choice?: string; stored?: ApiSession } = {},
): FakeHost => {
  const secrets = new Map<string, string>();
  if (options.stored !== undefined) {
    secrets.set(CREDENTIAL_KEY, JSON.stringify(options.stored));
  }
  const prompts: ShellInputOptions[] = [];
  const picked: (readonly ShellPickItem[])[] = [];
  const answers = [...(options.answers ?? [])];

  const store: SecretStore = {
    get: async (key) => secrets.get(key),
    store: async (key, value) => {
      secrets.set(key, value);
    },
    delete: async (key) => {
      secrets.delete(key);
    },
  };

  const host: ShellHost = {
    workspaceFolders: () => [],
    isWorkspaceTrusted: () => true,
    onWorkspaceTrustGranted: () => () => {},
    registerCommand: () => {},
    setStatusBar: () => {},
    setViewItems: () => {},
    setMissionControl: () => {},
    revealMissionControl: () => {},
    setContextPreview: () => {},
    revealContextPreview: () => {},
    setIncomingChanges: () => {},
    revealIncomingChanges: () => {},
    showInformation: () => {},
    showWarning: () => {},
    secrets: store,
    storagePath: (name) => `/storage/${name}`,
    exclusions: {
      read: async () => [],
      write: async () => {},
    },
    input: async (inputOptions) => {
      prompts.push(inputOptions);
      return answers.shift();
    },
    pick: async (items) => {
      picked.push(items);
      return options.choice;
    },
    confirmLaunch: async () => false,
  };

  return { host, secrets, prompts, picked };
};

const accountOf = (hostOptions: Parameters<typeof createFakeHost>[0] = {}, script: Script = {}) => {
  const fakeHost = createFakeHost(hostOptions);
  const fakeClient = createFakeClient(script);
  const account = createAccount({
    host: fakeHost.host,
    client: fakeClient.client,
    now: () => NOW,
  });
  return { account, ...fakeHost, calls: fakeClient.calls };
};

test("a sign-in stores the session and selects the only workspace", async () => {
  const { account, secrets, calls } = accountOf(
    { answers: ["ada@example.com", "correct horse"] },
    {
      signIn: ok(session()),
      me: ok(me([{ id: WORKSPACE_A, role: "editor" }])),
      select: ok({ workspaceId: WORKSPACE_A, role: "editor" }),
    },
  );

  const state = await account.signIn();

  assert.equal(state.status, "signed-in");
  assert.equal(state.status === "signed-in" ? state.workspaceId : undefined, WORKSPACE_A);
  assert.equal(state.status === "signed-in" ? state.role : undefined, "editor");
  assert.equal(state.status === "signed-in" ? state.reachable : undefined, true);
  // One membership is not a choice: no picker, one select.
  assert.deepEqual(calls, ["signIn", "me", `select:${WORKSPACE_A}`]);
  assert.equal(secrets.has(CREDENTIAL_KEY), true);

  const stored = JSON.parse(secrets.get(CREDENTIAL_KEY) ?? "{}") as ApiSession;
  assert.equal(stored.workspaceId, WORKSPACE_A);
  assert.equal(stored.role, "editor");
});

test("a wrong password stores nothing and says one sentence", async () => {
  const { account, secrets } = accountOf(
    { answers: ["ada@example.com", "wrong"] },
    { signIn: refused("unauthorized") },
  );

  const state = await account.signIn();

  assert.equal(state.status, "signed-out");
  assert.equal(
    state.status === "signed-out" ? state.notice : undefined,
    "the unauthorized sentence",
  );
  assert.equal(secrets.has(CREDENTIAL_KEY), false);
});

test("the password prompt is a password prompt", async () => {
  const { account, prompts } = accountOf(
    { answers: ["ada@example.com", "correct horse"] },
    { signIn: ok(session()), me: ok(me([])) },
  );

  await account.signIn();

  assert.deepEqual(
    prompts.map((prompt) => [prompt.prompt, prompt.password === true]),
    [
      ["Email address", false],
      ["Password", true],
    ],
  );
});

test("cancelling a prompt is not a failure", async () => {
  const { account, secrets, calls } = accountOf({ answers: [undefined] });

  const state = await account.signIn();

  assert.equal(state.status, "signed-out");
  assert.equal(state.status === "signed-out" ? state.notice : undefined, undefined);
  assert.equal(secrets.has(CREDENTIAL_KEY), false);
  // No request was made, because there was nothing to send.
  assert.deepEqual(calls, []);
});

test("several workspaces are a choice, and the picker is the host's", async () => {
  const { account, picked, calls } = accountOf(
    { answers: ["ada@example.com", "correct horse"], choice: WORKSPACE_B },
    {
      signIn: ok(session()),
      me: ok(
        me([
          { id: WORKSPACE_A, role: "editor" },
          { id: WORKSPACE_B, role: "owner" },
        ]),
      ),
      select: ok({ workspaceId: WORKSPACE_B, role: "owner" }),
    },
  );

  const state = await account.signIn();

  assert.equal(state.status === "signed-in" ? state.workspaceId : undefined, WORKSPACE_B);
  assert.equal(state.status === "signed-in" ? state.role : undefined, "owner");
  assert.deepEqual(
    picked[0]?.map((item) => item.id),
    [WORKSPACE_A, WORKSPACE_B],
  );
  assert.deepEqual(calls, ["signIn", "me", `select:${WORKSPACE_B}`]);
});

test("dismissing the picker leaves the user signed in, not signed out", async () => {
  const { account } = accountOf(
    { answers: ["ada@example.com", "correct horse"] },
    {
      signIn: ok(session()),
      me: ok(
        me([
          { id: WORKSPACE_A, role: "editor" },
          { id: WORKSPACE_B, role: "owner" },
        ]),
      ),
    },
  );

  const state = await account.signIn();

  // The credential is valid and the server answered. Saying "signed out" here would
  // send the user back to a prompt they have already passed.
  assert.equal(state.status, "signed-in");
  assert.equal(state.status === "signed-in" ? state.workspaceId : undefined, null);
});

test("an account in no workspace is signed in, with no workspace", async () => {
  const { account } = accountOf(
    { answers: ["ada@example.com", "correct horse"] },
    { signIn: ok(session()), me: ok(me([])) },
  );

  const state = await account.signIn();

  assert.equal(state.status, "signed-in");
  assert.equal(state.status === "signed-in" ? state.workspaceId : undefined, null);
});

test("a workspace list that cannot be read is signed in, unreachable, with a notice", async () => {
  const { account } = accountOf(
    { answers: ["ada@example.com", "correct horse"] },
    { signIn: ok(session()), me: refused("unavailable") },
  );

  const state = await account.signIn();

  assert.equal(state.status, "signed-in");
  assert.equal(state.status === "signed-in" ? state.reachable : undefined, false);
  assert.equal(state.status === "signed-in" ? state.notice : undefined, "the unavailable sentence");
});

test("restoring a stored session verifies it and does not refresh a fresh token", async () => {
  const { account, calls } = accountOf({ stored: session() }, { me: ok(me([])) });

  const state = await account.restore();

  assert.equal(state.status, "signed-in");
  assert.equal(state.status === "signed-in" ? state.reachable : undefined, true);
  assert.deepEqual(calls, ["me"]);
});

test("a stored session whose refresh token has expired is discarded", async () => {
  const { account, secrets, calls } = accountOf({
    stored: session({ refreshExpiresAt: "2026-10-24T14:00:00.000Z" }),
  });

  const state = await account.restore();

  assert.equal(state.status, "signed-out");
  assert.equal(
    state.status === "signed-out" ? state.notice : undefined,
    "Your session has expired. Sign in again.",
  );
  assert.equal(secrets.has(CREDENTIAL_KEY), false);
  // Nothing was asked of the server: the credential is already past its own floor.
  assert.deepEqual(calls, []);
});

test("a token close to expiry is refreshed once, and the new session is stored", async () => {
  const refreshed = session({
    accessToken: "second-access-token",
    accessExpiresAt: "2026-10-24T17:00:00.000Z",
  });
  const { account, secrets, calls } = accountOf(
    { stored: session({ accessExpiresAt: "2026-10-24T15:00:30.000Z" }) },
    { refresh: ok(refreshed), me: ok(me([])) },
  );

  const state = await account.restore();

  assert.equal(state.status, "signed-in");
  assert.equal(
    state.status === "signed-in" ? state.session.accessToken : undefined,
    "second-access-token",
  );
  assert.deepEqual(calls, ["refresh", "me"]);
  const stored = JSON.parse(secrets.get(CREDENTIAL_KEY) ?? "{}") as ApiSession;
  assert.equal(stored.accessToken, "second-access-token");
});

test("a refresh that fails is a sign-out, not a retry loop", async () => {
  const { account, secrets, calls } = accountOf(
    { stored: session({ accessExpiresAt: "2026-10-24T15:00:30.000Z" }) },
    { refresh: refused("unauthorized") },
  );

  const state = await account.restore();

  assert.equal(state.status, "signed-out");
  assert.equal(secrets.has(CREDENTIAL_KEY), false);
  // One refresh, and no second attempt.
  assert.deepEqual(calls, ["refresh"]);
});

test("currentSession hands back the stored session, refreshed when it is close to expiry", async () => {
  const refreshed = session({
    accessToken: "second-access-token",
    accessExpiresAt: "2026-10-24T17:00:00.000Z",
  });
  const { account, secrets, calls } = accountOf(
    { stored: session({ accessExpiresAt: "2026-10-24T15:00:30.000Z" }) },
    { refresh: ok(refreshed) },
  );

  const current = await account.currentSession();

  assert.equal(current?.accessToken, "second-access-token");
  // No `me` call: this answers "is there a usable session", not "what does the
  // server say about it" — that verification is restore()'s job, and a caller
  // that only needs the token should not pay for a second opinion.
  assert.deepEqual(calls, ["refresh"]);
  const stored = JSON.parse(secrets.get(CREDENTIAL_KEY) ?? "{}") as ApiSession;
  assert.equal(stored.accessToken, "second-access-token");
});

test("currentSession clears a dead credential and answers undefined", async () => {
  const { account, secrets } = accountOf(
    { stored: session({ accessExpiresAt: "2026-10-24T15:00:30.000Z" }) },
    { refresh: refused("unauthorized") },
  );

  const current = await account.currentSession();

  // The caller paints signed-out from this, which is the account's discipline:
  // a credential whose refresh was refused is gone, not retryable.
  assert.equal(current, undefined);
  assert.equal(secrets.has(CREDENTIAL_KEY), false);
});

test("currentSession with nothing stored answers undefined and asks no one", async () => {
  const { account, calls } = accountOf({});

  assert.equal(await account.currentSession(), undefined);
  assert.deepEqual(calls, []);
});

test("a session the server no longer accepts is discarded at activation", async () => {
  const { account, secrets } = accountOf({ stored: session() }, { me: refused("unauthorized") });

  const state = await account.restore();

  assert.equal(state.status, "signed-out");
  assert.equal(
    state.status === "signed-out" ? state.notice : undefined,
    "Your session is no longer valid. Sign in again.",
  );
  assert.equal(secrets.has(CREDENTIAL_KEY), false);
});

test("a server that cannot be reached keeps the credential and says so", async () => {
  const { account, secrets } = accountOf({ stored: session() }, { me: refused("unavailable") });

  const state = await account.restore();

  assert.equal(state.status, "signed-in");
  assert.equal(state.status === "signed-in" ? state.reachable : undefined, false);
  // The credential is not the problem, so it is not thrown away.
  assert.equal(secrets.has(CREDENTIAL_KEY), true);
});

test("signing out clears the credential even when the server cannot be told", async () => {
  const { account, secrets, calls } = accountOf(
    { stored: session() },
    { signOut: refused("unavailable") },
  );

  const state = await account.signOut();

  assert.equal(state.status, "signed-out");
  assert.deepEqual(calls, ["signOut"]);
  assert.equal(secrets.has(CREDENTIAL_KEY), false);
});

test("no notice ever carries a token", async () => {
  const { account } = accountOf(
    { answers: ["ada@example.com", "correct horse"] },
    { signIn: refused("unauthorized") },
  );

  const state = await account.signIn();
  const notice = state.status === "signed-out" ? (state.notice ?? "") : "";

  assert.equal(notice.includes("access-token-value"), false);
  assert.equal(notice.includes("refresh-token-value"), false);
});
