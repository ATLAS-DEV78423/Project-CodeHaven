import assert from "node:assert/strict";
import test from "node:test";
import {
  type AgentStartMemoryPackage,
  buildAgentStartMemoryPackage,
} from "@codehaven/context-core";
import {
  type IndexHit,
  type LaneId,
  MEMORY_SCHEMA_VERSION,
  type MemoryActorRef,
  type MemoryId,
  type MemoryItem,
  type MemoryPolicy,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import type { LocalWorkspaceState } from "@codehaven/memory-core";
import { runAgentStart } from "../src/session/agent-start.ts";
import type { ApiClient, ApiResult } from "../src/session/api-client.ts";

/**
 * The agent-start flow, with every piece of I/O injected.
 *
 * What is asserted here is the composition: which requests the flow makes, what
 * it adds to the manifest, what it keeps out of the prompt, and how a failure
 * becomes a kind. The package builder and the preview builder have their own
 * tests; this file is about the seam between them.
 */

const WORKSPACE = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const SESSION = "55555555-5555-4555-8555-555555555555" as SessionId;
const LANE = "66666666-6666-4666-8666-666666666666" as LaneId;
const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const MEMORY = "77777777-7777-4777-8777-777777777777" as MemoryId;
const TIMESTAMP = "2026-10-25T09:00:00.000Z";
const CONTENT_HASH = "a".repeat(64);

const ALLOW_ALL: MemoryPolicy = {
  canRead: () => true,
  canPropose: () => true,
  canApprove: () => true,
  canArchive: () => true,
};

const ACTOR: MemoryActorRef = { actorId: USER, kind: "user", ownerUserId: USER };

/** A memory as the route serves it: `memoryId`, and no schema version. */
const memoryRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  memoryId: MEMORY,
  scope: "workspace_shared",
  kind: "fact",
  statement: "The index is a cache and may be rebuilt at any time.",
  status: "approved",
  confidence: 0.9,
  author: ACTOR,
  sourceRefs: [{ kind: "user_confirmed", refId: "turn-1", capturedAt: TIMESTAMP }],
  anchors: [{ kind: "file", path: "src/a.ts", contentHash: CONTENT_HASH }],
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  ...overrides,
});

const item = (overrides: Record<string, unknown> = {}): MemoryItem =>
  ({
    id: MEMORY,
    schemaVersion: MEMORY_SCHEMA_VERSION,
    scope: "workspace_shared",
    kind: "fact",
    statement: "The index is a cache and may be rebuilt at any time.",
    status: "approved",
    confidence: 0.9,
    author: ACTOR,
    sourceRefs: [{ kind: "user_confirmed", refId: "turn-1", capturedAt: TIMESTAMP }],
    anchors: [{ kind: "file", path: "src/a.ts", contentHash: CONTENT_HASH }],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    workspaceId: WORKSPACE,
    ...overrides,
  }) as MemoryItem;

/** The package the server would build: memory only, no index hits. */
const serverPackage = (removedMemoryIds?: readonly string[]): AgentStartMemoryPackage =>
  buildAgentStartMemoryPackage({
    actor: ACTOR,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    userPrompt: "where is the reindex loop",
    memoryPolicy: { scopePolicy: ALLOW_ALL },
    memoryItems: [item()],
    freshness: [{ memoryId: MEMORY, state: "fresh", reasons: [], checkedAt: TIMESTAMP }],
    localIndexHits: [],
    ...(removedMemoryIds === undefined ? {} : { removedMemoryIds }),
  });

const hit = (overrides: Partial<IndexHit> = {}): IndexHit => ({
  id: "src/a.ts#1-2",
  path: "src/a.ts",
  startLine: 1,
  endLine: 2,
  contentHash: CONTENT_HASH,
  reason: "fts",
  excerpt: "const SECRET_SOURCE_TEXT = 1;",
  ...overrides,
});

/** A workspace state where the anchor's file still hashes as recorded. */
const workspaceState = (overrides: Partial<LocalWorkspaceState> = {}): LocalWorkspaceState => ({
  headCommit: "b".repeat(40),
  fileHashes: new Map([["src/a.ts", CONTENT_HASH]]),
  changedPaths: [],
  ...overrides,
});

/** A client whose two calls are scripted, and which records what it sent. */
const createFakeClient = (
  script: {
    readonly memories?: unknown;
    readonly memoriesFailure?: ApiResult<unknown>;
    readonly package?: AgentStartMemoryPackage;
    readonly packageFailure?: ApiResult<AgentStartMemoryPackage>;
  } = {},
) => {
  const sent: { readonly memoriesPath?: string; readonly agentStartBody?: unknown } = {};
  const client: ApiClient = {
    baseUrl: "https://api.codehaven.test",
    signIn: async () => ({ ok: false, failure: { kind: "invalid", message: "unused" } }),
    me: async () => ({ ok: false, failure: { kind: "invalid", message: "unused" } }),
    selectWorkspace: async () => ({ ok: false, failure: { kind: "invalid", message: "unused" } }),
    refresh: async () => ({ ok: false, failure: { kind: "invalid", message: "unused" } }),
    signOut: async () => ({ ok: false, failure: { kind: "invalid", message: "unused" } }),
    get: async (_token, path) => {
      (sent as { memoriesPath?: string }).memoriesPath = path;
      if (script.memoriesFailure !== undefined) {
        return script.memoriesFailure;
      }
      return { ok: true, value: script.memories ?? { memories: [memoryRow()] } };
    },
    agentStart: async (_token, _workspaceId, body) => {
      (sent as { agentStartBody?: unknown }).agentStartBody = body;
      if (script.packageFailure !== undefined) {
        return script.packageFailure;
      }
      if (script.package !== undefined) {
        return { ok: true, value: script.package };
      }
      // The server's own rule, run on what the request carried: a removal that
      // never reached the body would leave the memory in the package.
      const removed = (body as { readonly removedMemoryIds?: readonly string[] }).removedMemoryIds;
      return { ok: true, value: serverPackage(removed) };
    },
    // The lane run's linked-repository read is not part of the preview flow; the
    // stub exists so the fake satisfies the client the shell is handed.
    readWorkspaceRepository: async () => ({
      ok: false,
      failure: { kind: "invalid", message: "unused" },
    }),
    attachLaneWorktree: async () => ({
      ok: false,
      failure: { kind: "invalid", message: "unused" },
    }),
    joinLane: async () => ({
      ok: false,
      failure: { kind: "invalid", message: "unused" },
    }),
    appendLaneEvent: async () => ({
      ok: false,
      failure: { kind: "invalid", message: "unused" },
    }),
    // A lane that has not reported anything: the route answers an empty,
    // caught-up page. A fake that refused here would fail the whole paint.
    readLaneEvents: async () => ({
      ok: true,
      value: { events: [], nextCursor: 0, latest: 0, caughtUp: true },
    }),
    // The agent-start flow never reads, reviews or applies a snapshot; the stubs
    // exist so the fake satisfies the client the shell is handed.
    readSnapshots: async () => ({
      ok: true,
      value: [],
    }),
    publishSnapshot: async () => ({
      ok: false,
      failure: { kind: "invalid", message: "unused" },
    }),
    reviewSnapshot: async () => ({
      ok: false,
      failure: { kind: "invalid", message: "unused" },
    }),
    recordSnapshotApply: async () => ({
      ok: false,
      failure: { kind: "invalid", message: "unused" },
    }),
    mintRealtimeTicket: async () => ({
      ok: false,
      failure: { kind: "unsupported", message: "unused" },
    }),
    // The preview flow never mints a lane capability; the stub exists so the
    // fake satisfies the client the shell is handed.
    mintLaneCapability: async () => ({
      ok: false,
      failure: { kind: "unsupported", message: "unused" },
    }),
    openEventStream: async () => ({
      ok: false,
      failure: { kind: "unsupported", message: "unused" },
    }),
  };
  return { client, sent };
};

const flow = (
  overrides: {
    readonly client?: ReturnType<typeof createFakeClient>;
    readonly hits?: readonly IndexHit[];
    readonly dropped?: number;
    readonly removedHitIds?: readonly string[];
    readonly removedMemoryIds?: readonly string[];
    readonly workspace?: LocalWorkspaceState;
  } = {},
) => {
  const fake = overrides.client ?? createFakeClient();
  const index = {
    hitsFor: () => ({ hits: overrides.hits ?? [hit()], dropped: overrides.dropped ?? 0 }),
  };
  return {
    fake,
    options: {
      client: fake.client,
      accessToken: "access-token-value",
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      userPrompt: "where is the reindex loop",
      workspace: overrides.workspace ?? workspaceState(),
      index,
      now: () => TIMESTAMP,
      ...(overrides.removedMemoryIds === undefined
        ? {}
        : { removedMemoryIds: overrides.removedMemoryIds }),
      ...(overrides.removedHitIds === undefined ? {} : { removedHitIds: overrides.removedHitIds }),
    },
  };
};

test("the flow reads the memory, asks for the package, and merges this machine's hits", async () => {
  const { fake, options } = flow();

  const result = await runAgentStart(options);

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }
  // The memory list is read for this session, and the package request carries
  // the prompt and the freshness this machine resolved.
  assert.equal(fake.sent.memoriesPath, `/v1/workspaces/${WORKSPACE}/memory?sessionId=${SESSION}`);
  const body = fake.sent.agentStartBody as {
    readonly userPrompt?: string;
    readonly freshness?: readonly { state?: string }[];
  };
  assert.equal(body.userPrompt, "where is the reindex loop");
  assert.equal(body.freshness?.[0]?.state, "fresh");

  // The hit is in the manifest as a location, and in the preview as text.
  assert.deepEqual(
    result.package.contextManifest.entries.map((entry) => [
      entry.path,
      entry.startLine,
      entry.endLine,
    ]),
    [["src/a.ts", 1, 2]],
  );
  assert.equal(result.preview.indexHits[0]?.excerpt, "const SECRET_SOURCE_TEXT = 1;");
  assert.equal(result.package.renderedInstructions.includes("SECRET_SOURCE_TEXT"), false);
  assert.equal(result.droppedHits, 0);
});

test("freshness is resolved against this checkout, and a stale anchor says so", async () => {
  const { fake, options } = flow({
    // The file the memory was written about has changed since.
    workspace: workspaceState({ fileHashes: new Map([["src/a.ts", "c".repeat(64)]]) }),
  });

  const result = await runAgentStart(options);

  assert.equal(result.ok, true);
  const body = fake.sent.agentStartBody as {
    readonly freshness?: readonly { state?: string; reasons?: readonly string[] }[];
  };
  assert.equal(body.freshness?.[0]?.state, "stale");
  assert.ok((body.freshness?.[0]?.reasons ?? []).includes("file_hash_changed"));
});

test("a refused credential is a kind, not a preview", async () => {
  const { options } = flow({
    client: createFakeClient({
      memoriesFailure: {
        ok: false,
        failure: { kind: "unauthorized", message: "the server refused the credential" },
      },
    }),
  });

  const result = await runAgentStart(options);

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }
  assert.equal(result.kind, "refused");
  assert.equal(result.message, "the server refused the credential");
});

test("an unreachable server is unavailable, not empty", async () => {
  const { options } = flow({
    client: createFakeClient({
      packageFailure: {
        ok: false,
        failure: { kind: "unavailable", message: "the server could not be reached" },
      },
    }),
  });

  const result = await runAgentStart(options);

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }
  assert.equal(result.kind, "unavailable");
});

test("a memory list this build cannot read is malformed, not a half-filled package", async () => {
  const { options } = flow({
    client: createFakeClient({ memories: { memories: [{ memoryId: MEMORY }] } }),
  });

  const result = await runAgentStart(options);

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }
  assert.equal(result.kind, "malformed");
});

test("a removed hit leaves the manifest and stays in the preview, marked", async () => {
  const { options } = flow({ removedHitIds: ["src/a.ts#1-2"] });

  const result = await runAgentStart(options);

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }
  // What the agent is told excludes it...
  assert.deepEqual(result.package.contextManifest.entries, []);
  // ...and the person still sees what they took out.
  assert.equal(result.preview.indexHits[0]?.removed, true);
  assert.equal(result.preview.indexApproxBytes, 0);
});

test("a removed memory reaches the request, so the prompt and the preview agree", async () => {
  const { fake, options } = flow({ removedMemoryIds: [MEMORY] });

  const result = await runAgentStart(options);

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }
  // The person's list is on the request, twice: the preview and the server's
  // prompt must be derived from the same list, or the gate is a display.
  const body = fake.sent.agentStartBody as {
    readonly removedMemoryIds?: readonly string[];
  };
  assert.deepEqual(body.removedMemoryIds, [MEMORY]);
  assert.deepEqual(result.package.approvedMemory, []);
  assert.equal(result.package.renderedInstructions.includes(item().statement), false);
});

test("hits the budget cut are counted, so 'your file is not in the context' has an answer", async () => {
  const { options } = flow({ dropped: 21 });

  const result = await runAgentStart(options);

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }
  assert.equal(result.droppedHits, 21);
});
