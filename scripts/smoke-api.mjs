// Every API route, called once against a running stack.
//
// WHAT THIS PROVES, AND WHAT IT DOES NOT
//
// A route PASSES when it answers with a status that is not 404 (no route
// matched, or a fixture id the seed did not create) and not 500 (the handler
// threw). That is presence and non-crash for every route in
// `apps/api/src/server.ts` — not that each route's semantics are right.
// Semantic proof lives in the per-route suites; this is the one command that
// says "no route is missing or blowing up".
//
// A route whose fixture does not exist in the seed is SKIPPED and named, so a
// skip is never read as a pass.
//
// It needs `node scripts/dev.mjs` (or an equivalent stack) and the seed's
// credentials. It prints no token and no password.
import { readFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const API = process.env.SMOKE_API_ORIGIN ?? "http://127.0.0.1:8080";

const credentials = async () => {
  const text = await readFile(path.join(ROOT, ".local/dev-credentials.txt"), "utf8");
  const email = text.match(/as (\S+) with password/)?.[1];
  const password = text.match(/with password (\S+)/)?.[1];
  if (email === undefined || password === undefined) {
    throw new Error("`.local/dev-credentials.txt` does not name an email and a password");
  }
  return { email, password };
};

const call = async (method, urlPath, { token, body, timeoutMs = 5000 } = {}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API}${urlPath}`, {
      method,
      headers: {
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
    });
    const text = await response.text();
    return { status: response.status, text };
  } catch (error) {
    return { status: 0, text: error instanceof Error ? error.name : "error" };
  } finally {
    clearTimeout(timer);
  }
};

const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};

const main = async () => {
  const { email, password } = await credentials();
  const signIn = await call("POST", "/v1/auth/sign-in", { body: { email, password } });
  if (signIn.status !== 200) {
    throw new Error(`sign-in answered ${signIn.status}: is the dev stack running?`);
  }
  const session = json(signIn.text);
  const token = session.accessToken;

  const listed = await call("GET", "/v1/workspaces", { token });
  const summaries = json(listed.text).workspaces ?? [];
  if (summaries.length === 0) {
    throw new Error("the seed created no workspace");
  }
  // The seed's workspace is the one with a session in it. A previous run's
  // probe workspace is empty, and every lane probe would skip against it.
  let workspaceId;
  for (const summary of summaries) {
    const read = await call("GET", `/v1/workspaces/${summary.workspaceId}/sessions`, { token });
    if ((json(read.text).sessions ?? []).length > 0) {
      workspaceId = summary.workspaceId;
      break;
    }
  }
  workspaceId ??= summaries[0].workspaceId;
  await call("POST", `/v1/workspaces/${workspaceId}/select`, { token, body: {} });

  const members = await call("GET", `/v1/workspaces/${workspaceId}/members`, { token });
  const memberId = json(members.text).members?.[0]?.userId ?? session.userId;

  const sessions = await call("GET", `/v1/workspaces/${workspaceId}/sessions`, { token });
  const sessionId = json(sessions.text).sessions?.[0]?.sessionId;
  const ws = `/v1/workspaces/${workspaceId}`;
  const ss = `${ws}/sessions/${sessionId ?? "00000000-0000-4000-8000-000000000000"}`;

  const lanes = await call("GET", `${ss}/lanes`, { token });
  const laneId = json(lanes.text).lanes?.[0]?.laneId;
  const lane = `${ss}/lanes/${laneId ?? "00000000-0000-4000-8000-000000000000"}`;

  const plan = await call("GET", `${ss}/plan`, { token });
  const stepId = json(plan.text).steps?.[0]?.stepId;

  const memories = await call("GET", `${ws}/memory?sessionId=${sessionId ?? ""}`, { token });
  const memoryId = json(memories.text).memories?.[0]?.memoryId;

  const notifications = await call("GET", `${ws}/notifications`, { token });
  const notificationId = json(notifications.text).notifications?.[0]?.notificationId;

  const invitations = await call("GET", "/v1/invitations", { token });
  const invitationId = json(invitations.text).invitations?.[0]?.invitationId;

  const snapshots = await call("GET", `${lane}/snapshots`, { token });
  const snapshotId = json(snapshots.text).snapshots?.[0]?.snapshotId;

  // A session the probe made itself, for the one probe that ends one. Ending
  // the seed's session would stop every lane probe after it, on this run and
  // the next.
  const createdSession = await call("POST", `${ws}/sessions`, {
    token,
    body: { goal: "probe", baseCommit: "a".repeat(40) },
  });
  const endTarget = json(createdSession.text).session?.sessionId;

  const needs = (value, name) => (value === undefined ? `skipped: no ${name} in the seed` : undefined);

  const routes = [
    // auth, unauthenticated
    { method: "POST", path: "/v1/auth/sign-in", body: { email, password } },
    { method: "POST", path: "/v1/auth/register", body: { email: `probe-${Date.now()}@example.com`, password: "probe-password-123" } },
    { method: "POST", path: "/v1/auth/email/verify", body: { email, code: "000000" } },
    { method: "POST", path: "/v1/auth/federated", body: { provider: "github", assertion: "probe" } },
    { method: "POST", path: "/v1/auth/otp/request", body: { email } },
    { method: "POST", path: "/v1/auth/otp/verify", body: { email, code: "000000" } },
    { method: "POST", path: "/v1/auth/password/reset/request", body: { email } },
    { method: "POST", path: "/v1/auth/password/reset/complete", body: { email, code: "000000", password: "probe-password-123" } },
    // account and workspace
    { method: "GET", path: "/v1/me", token },
    { method: "GET", path: "/v1/account", token },
    { method: "PATCH", path: "/v1/account", token, body: { displayName: "Probe" } },
    { method: "GET", path: "/v1/workspaces", token },
    { method: "POST", path: "/v1/workspaces", token, body: { name: `probe-${Date.now()}` } },
    { method: "GET", path: `${ws}/repository`, token },
    { method: "POST", path: `${ws}/repository`, token, body: { provider: "github", repository: "acme/probe" } },
    { method: "POST", path: `${ws}/select`, token, body: {} },
    { method: "POST", path: "/v1/realtime/ticket", token, body: { workspaceId } },
    { method: "GET", path: `${ws}/members`, token },
    { method: "POST", path: `${ws}/members/${memberId}/role`, token, body: { role: "editor" } },
    { method: "POST", path: `${ws}/members`, token, body: { email } },
    // invitations
    { method: "POST", path: "/v1/invitations", token, body: { workspaceId, role: "viewer" } },
    { method: "GET", path: "/v1/invitations", token },
    {
      method: "POST",
      path: `/v1/invitations/${invitationId ?? "00000000-0000-4000-8000-000000000000"}/revoke`,
      token,
      body: {},
      needs: needs(invitationId, "invitation"),
    },
    {
      method: "POST",
      path: `/v1/invitations/${invitationId ?? "00000000-0000-4000-8000-000000000000"}/regenerate`,
      token,
      body: {},
      needs: needs(invitationId, "invitation"),
    },
    { method: "POST", path: "/v1/invitations/preview", body: { token: "probe" } },
    { method: "POST", path: "/v1/invitations/accept", body: { token: "probe" } },
    {
      // Removing the seed's only owner would leave the workspace unowned and
      // every later call at `403`, so the live probe stops at the door. The
      // route's own suite covers the removal.
      method: "POST",
      path: `/v1/members/${memberId}/remove`,
      needs: "skipped: the seed has one member, and removing it breaks the run",
    },
    // sessions
    { method: "POST", path: `${ws}/sessions`, token, body: { goal: "probe", baseCommit: "a".repeat(40) } },
    { method: "GET", path: `${ws}/sessions`, token },
    { method: "GET", path: ss, token, needs: needs(sessionId, "session") },
    { method: "POST", path: `${ss}/participants`, token, body: { userId: memberId }, needs: needs(sessionId, "session") },
    {
      method: "POST",
      path: `${ss}/participants/${memberId}/remove`,
      token,
      body: {},
      needs: needs(sessionId, "session"),
    },
    // lanes
    { method: "GET", path: `${ss}/lanes`, token, needs: needs(sessionId, "session") },
    { method: "POST", path: `${ss}/lanes`, token, body: { name: "probe-lane" }, needs: needs(sessionId, "session") },
    { method: "POST", path: `${lane}/worktree`, token, body: {}, needs: needs(laneId, "lane") },
    { method: "POST", path: `${lane}/leave`, token, body: {}, needs: needs(laneId, "lane") },
    { method: "POST", path: `${lane}/status`, token, body: { status: "running" }, needs: needs(laneId, "lane") },
    { method: "POST", path: `${lane}/events`, token, body: { kind: "agent_status", payload: { status: "running" } }, needs: needs(laneId, "lane") },
    { method: "GET", path: `${lane}/events`, token, needs: needs(laneId, "lane") },
    { method: "POST", path: `${ws}/lanes/${laneId ?? "00000000-0000-4000-8000-000000000000"}/capability`, token, body: {}, needs: needs(laneId, "lane") },
    // plan
    { method: "GET", path: `${ss}/plan`, token, needs: needs(sessionId, "session") },
    { method: "POST", path: `${ss}/plan/steps`, token, body: { title: "probe step", status: "pending" }, needs: needs(sessionId, "session") },
    {
      method: "POST",
      path: `${ss}/plan/steps/${stepId ?? "00000000-0000-4000-8000-000000000000"}/update`,
      token,
      body: { status: "in_progress" },
      needs: needs(stepId, "plan step"),
    },
    {
      method: "POST",
      path: `${ss}/plan/dependencies`,
      token,
      body: { stepId, dependsOnStepId: stepId },
      needs: needs(stepId, "plan step"),
    },
    {
      method: "POST",
      path: `${ss}/plan/dependencies/remove`,
      token,
      body: { stepId, dependsOnStepId: stepId },
      needs: needs(stepId, "plan step"),
    },
    // comments
    { method: "POST", path: `${ss}/comments`, token, body: { body: "probe" }, needs: needs(sessionId, "session") },
    { method: "GET", path: `${ss}/comments`, token, needs: needs(sessionId, "session") },
    { method: "POST", path: `${ss}/comments/00000000-0000-4000-8000-000000000000/resolve`, token, body: {}, needs: "skipped: no comment route fixture" },
    // presence and notifications
    { method: "POST", path: `${ws}/presence`, token, body: { state: "active" } },
    { method: "GET", path: `${ws}/presence`, token },
    { method: "GET", path: `${ws}/notifications`, token },
    {
      method: "POST",
      path: `${ws}/notifications/${notificationId ?? "00000000-0000-4000-8000-000000000000"}/read`,
      token,
      body: {},
      needs: needs(notificationId, "notification"),
    },
    // messages
    {
      method: "POST",
      path: `${ws}/messages`,
      token,
      body: { recipient: { kind: "session", id: sessionId }, body: "probe", idempotencyKey: `probe-${Date.now()}` },
      needs: needs(sessionId, "session"),
    },
    { method: "GET", path: `${ws}/messages`, token },
    { method: "POST", path: `${ws}/messages/receipt`, token, body: { messageIds: [], state: "read" } },
    // memory
    { method: "POST", path: `${ws}/memory`, token, body: { kind: "fact", statement: "probe", scope: "workspace_shared" } },
    {
      method: "GET",
      path: `${ws}/memory?sessionId=${sessionId ?? ""}`,
      token,
      needs: needs(sessionId, "session"),
    },
    {
      method: "POST",
      path: `${ws}/memory/${memoryId ?? "00000000-0000-4000-8000-000000000000"}/decision`,
      token,
      body: { decision: "approve", reasonCode: "probe" },
      needs: needs(memoryId, "memory"),
    },
    {
      method: "POST",
      path: `${ws}/memory/${memoryId ?? "00000000-0000-4000-8000-000000000000"}/refresh`,
      token,
      body: {},
      needs: needs(memoryId, "memory"),
    },
    { method: "POST", path: `${ws}/memory/agent-start`, token, body: { sessionId }, needs: needs(sessionId, "session") },
    // snapshots
    { method: "GET", path: `${lane}/snapshots`, token, needs: needs(laneId, "lane") },
    { method: "POST", path: `${lane}/snapshots`, token, body: {}, needs: needs(laneId, "lane") },
    {
      method: "POST",
      path: `${lane}/snapshots/${snapshotId ?? "00000000-0000-4000-8000-000000000000"}/review`,
      token,
      body: {},
      needs: needs(snapshotId, "snapshot"),
    },
    {
      method: "POST",
      path: `${lane}/snapshots/${snapshotId ?? "00000000-0000-4000-8000-000000000000"}/apply`,
      token,
      body: {},
      needs: needs(snapshotId, "snapshot"),
    },
    {
      method: "POST",
      path: `${lane}/snapshots/${snapshotId ?? "00000000-0000-4000-8000-000000000000"}/resolve`,
      token,
      body: { resolution: "ours" },
      needs: needs(snapshotId, "snapshot"),
    },
    // activity and realtime
    { method: "GET", path: `${ws}/activity`, token },
    {
      // The SSE route answers headers and never ends; a one-shot fetch would
      // hold the socket open. It is covered by its own suite and by the
      // realtime evidence bundle, not here.
      method: "GET",
      path: `${ws}/events`,
      needs: "skipped: the stream never ends, so it needs its own client",
    },
    // Last: it ends a session, so it runs after everything the session scopes.
    {
      method: "POST",
      path: `${ws}/sessions/${endTarget ?? "00000000-0000-4000-8000-000000000000"}/end`,
      token,
      body: {},
      needs: needs(endTarget, "session the probe created"),
    },
    // Last, and on this run's own token: refresh rotates it, so the sign-out
    // that follows is refused. A refusal is still presence, which is all this
    // script claims — the rotation itself is the auth suite's to prove.
    { method: "POST", path: "/v1/auth/refresh", token, body: { refreshToken: session.refreshToken } },
    { method: "POST", path: "/v1/auth/sign-out", token, body: { refreshToken: session.refreshToken } },
  ];

  let failed = 0;
  let skipped = 0;
  for (const route of routes) {
    if (route.needs !== undefined) {
      skipped += 1;
      process.stdout.write(`SKIP  ${route.method.padEnd(6)} ${route.path}  (${route.needs})\n`);
      continue;
    }
    const result = await call(route.method, route.path, {
      ...(route.token === undefined ? {} : { token: route.token }),
      ...(route.body === undefined ? {} : { body: route.body }),
    });
    const ok = result.status !== 0 && result.status !== 404 && result.status !== 500;
    if (!ok) failed += 1;
    process.stdout.write(
      `${ok ? "PASS " : "FAIL "} ${route.method.padEnd(6)} ${route.path}  -> ${result.status === 0 ? result.text : result.status}\n`,
    );
  }

  process.stdout.write(
    `\n${routes.length - skipped - failed} passed, ${failed} failed, ${skipped} skipped (no fixture)\n`,
  );
  process.exitCode = failed === 0 ? 0 : 1;
};

await main().catch((error) => {
  process.stderr.write(`smoke: ${error instanceof Error ? error.message : "failed"}\n`);
  process.exitCode = 1;
});
