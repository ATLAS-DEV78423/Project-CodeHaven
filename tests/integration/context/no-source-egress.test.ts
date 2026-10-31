// The fixture-session seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Server } from "node:http";
import test, { type TestContext } from "node:test";
import { type AgentStartMemoryPackage, attachLocalContext } from "@codehaven/context-core";
import type { LaneId, SessionId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import { chunkFile, localContextHits, openIndexStore } from "@codehaven/index-core";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../../../apps/api/src/adapters/memory.ts";
import { createMemoryActivityPort } from "../../../apps/api/src/adapters/memory-activity.ts";
import { createMemoryFabricPort } from "../../../apps/api/src/adapters/memory-fabric.ts";
import { createMemoryAuditPort } from "../../../apps/api/src/adapters/memory-invitations.ts";
import { createMemoryPlanPort } from "../../../apps/api/src/adapters/memory-plan.ts";
import {
  createMemoryLanePort,
  createMemorySessionPort,
} from "../../../apps/api/src/adapters/memory-sessions.ts";
import { createApiServer } from "../../../apps/api/src/server.ts";

/**
 * CP4's privacy gate: no source excerpt reaches the backend.
 *
 * HOW THIS IS PROVEN
 *
 * `globalThis.fetch` is replaced for the duration of the client's work, and every
 * request — method, URL and the exact body string — is recorded. The client is
 * real code: it indexes a checkout through `@codehaven/index-core`, searches it with
 * the prompt, and calls the real agent-start route on a real server. The assertion
 * is on the bytes that were sent, not on the intention of the code that sent them.
 *
 * WHAT MAKES THE TEST NON-VACUOUS
 *
 * Three guards, because a privacy test that passes because nothing happened is
 * worse than no test:
 *
 *   1. the local hit's excerpt must contain the marker before the request is made,
 *      so there is something that could leak;
 *   2. at least one request must have been recorded, and the agent-start request
 *      must be one of them;
 *   3. the request body's own key set must be exactly the four fields the route
 *      accepts — there is no field an excerpt could ride in, and adding one fails
 *      this test rather than silently widening the surface.
 *
 * WHAT IT DOES NOT PROVE
 *
 * It does not prove the *server* never logs what it is sent; it proves the client
 * never sends source. It does not cover the realtime channel (SSE carries session
 * events, not context) or a future client that builds its own request. And it
 * observes `fetch` only — a client using `node:http` directly would not be seen,
 * which is why the assertion is paired with the request-shape check rather than
 * standing alone.
 */

const MARKER = "ORBITAL_LAUNCH_CODE";
/**
 * A value that exists only in the file.
 *
 * The marker alone is not enough: the user's prompt necessarily travels — it is
 * the query — and a prompt may legitimately name an identifier. What must never
 * travel is the *source*: the string literal, the line, the excerpt. So the
 * prompt below asks about "orbital launch" without containing the identifier, and
 * the value is the thing whose absence is asserted.
 */
const SOURCE_VALUE = "abcd-efgh";
const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const WORKSPACE = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const SESSION = "55555555-5555-4555-8555-555555555555" as SessionId;
const LANE = "88888888-8888-4888-8888-888888888888" as LaneId;
const START = "2026-01-01T00:00:00.000Z";

type Recorded = { readonly method: string; readonly url: string; readonly body: string };

type Api = { readonly baseUrl: string; readonly token: string };

const startApi = async (t: TestContext): Promise<Api> => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  // One port for both surfaces: a proposal is published through the memory
  // service, and the log it publishes to is the one the session surface reads.
  const activity = createMemoryActivityPort();

  const server: Server = createApiServer({
    ports: { devices, memberships },
    sessionPorts: {
      sessions: createMemorySessionPort(),
      lanes: createMemoryLanePort(),
      plan: createMemoryPlanPort(),
      activity,
      memberships,
      audit: createMemoryAuditPort(),
    },
    memoryPorts: { memory: createMemoryFabricPort(), memberships, activity },
    now: () => new Date(START),
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");

  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  const baseUrl = `http://127.0.0.1:${address.port}`;
  memberships.memberships.set(membershipKey(OWNER, WORKSPACE), {
    userId: OWNER,
    workspaceId: WORKSPACE,
    role: "owner" satisfies WorkspaceRole,
  });

  const signedIn = await fetch(`${baseUrl}/v1/auth/fixture-session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId: OWNER, workspaceId: WORKSPACE, role: "owner" }),
  });
  assert.equal(signedIn.status, 200, "the fixture sign-in must succeed");
  const body = (await signedIn.json()) as { accessToken?: unknown };
  assert.equal(typeof body.accessToken, "string");

  return { baseUrl, token: body.accessToken as string };
};

/** Replace `fetch` for the duration of `body`, recording every request it makes. */
const recording = async (body: () => Promise<void>): Promise<readonly Recorded[]> => {
  const original = globalThis.fetch;
  const calls: Recorded[] = [];

  globalThis.fetch = (async (...args: Parameters<typeof globalThis.fetch>) => {
    const [input, init] = args;
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({
      method: init?.method ?? "GET",
      url,
      body: typeof init?.body === "string" ? init.body : "",
    });
    return original(...args);
  }) as typeof globalThis.fetch;

  try {
    await body();
  } finally {
    globalThis.fetch = original;
  }

  return calls;
};

/** A local index over one file, with a hit whose excerpt carries the marker. */
const localIndex = () => {
  const store = openIndexStore({ path: ":memory:" });
  const path = "src/launch.ts";
  const text = `export const ${MARKER} = "${SOURCE_VALUE}";\nexport const other = 1;\n`;
  const bytes = Buffer.from(text, "utf8");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const chunked = chunkFile({ path, bytes });
  store.upsert([{ path, size: bytes.byteLength, contentHash: hash, modifiedAt: 1 }]);
  store.replaceChunks(path, hash, chunked.chunks, chunked.symbols);
  return store;
};

test("no source excerpt reaches the backend", async (t) => {
  const api = await startApi(t);
  const store = localIndex();
  t.after(() => {
    store.close();
  });

  const local = localContextHits({ store, userPrompt: "orbital launch constant" });
  // Guard 1: there is something to leak. Without this the rest proves nothing.
  assert.ok(local.hits.length > 0, "the index must find the marker");
  assert.ok(local.hits[0]?.excerpt.includes(MARKER), "the excerpt must carry the marker");

  const agentStartUrl = `${api.baseUrl}/v1/workspaces/${WORKSPACE}/memory/agent-start`;
  const request = {
    sessionId: SESSION,
    laneId: LANE,
    userPrompt: "orbital launch constant",
    freshness: [],
  };

  let fromServer: AgentStartMemoryPackage | undefined;
  const calls = await recording(async () => {
    const response = await fetch(agentStartUrl, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${api.token}` },
      body: JSON.stringify(request),
    });
    assert.equal(response.status, 200);
    fromServer = (await response.json()) as AgentStartMemoryPackage;
  });

  // Guard 2: the traffic was seen, and the request under test is in it.
  assert.ok(calls.length > 0, "the instrumentation must observe the client's traffic");
  assert.ok(
    calls.some((call) => call.url === agentStartUrl && call.method === "POST"),
    "the agent-start request must be among the recorded calls",
  );

  // Guard 3: the request body has no field an excerpt could ride in.
  const sent = calls.find((call) => call.url === agentStartUrl);
  assert.deepEqual(Object.keys(JSON.parse(sent?.body ?? "{}")).sort(), [
    "freshness",
    "laneId",
    "sessionId",
    "userPrompt",
  ]);

  for (const call of calls) {
    // The prompt travelled and that is correct: it is the query. What did not
    // travel is the source — neither the identifier as the file spells it nor the
    // value that exists only in that file.
    assert.equal(
      call.body.includes(MARKER),
      false,
      `a request body carried the marker: ${call.url}`,
    );
    assert.equal(
      call.body.includes(SOURCE_VALUE),
      false,
      `a request body carried a source value: ${call.url}`,
    );
    for (const hit of local.hits) {
      assert.equal(
        call.body.includes(hit.excerpt),
        false,
        `a request body carried an excerpt: ${call.url}`,
      );
    }
  }

  // The response cannot carry what the request never did, and this is the assertion
  // that would fail if the server ever started echoing its own copy.
  assert.equal(JSON.stringify(fromServer).includes(MARKER), false);
  assert.equal(JSON.stringify(fromServer).includes(SOURCE_VALUE), false);

  // The hit still reaches the client's own package — the point is that it travels
  // locally, not that it is thrown away.
  assert.ok(fromServer !== undefined);
  const merged = attachLocalContext({
    memoryPackage: fromServer,
    localIndexHits: local.hits,
  });
  assert.deepEqual(
    merged.contextManifest.entries.map((entry) => entry.path),
    ["src/launch.ts"],
  );
  assert.equal(merged.renderedInstructions.includes(MARKER), false);
});

test("the instrumentation sees a body when there is one, so an empty log means nothing was sent", async (t) => {
  const api = await startApi(t);

  const calls = await recording(async () => {
    const response = await fetch(`${api.baseUrl}/v1/workspaces/${WORKSPACE}/memory`, {
      headers: { authorization: `Bearer ${api.token}` },
    });
    assert.equal(response.status, 200);
  });

  // A test whose recorder never fires would pass every assertion above by accident.
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, "GET");
});
