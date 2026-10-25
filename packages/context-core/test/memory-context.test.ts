import assert from "node:assert/strict";
import test from "node:test";
import {
  type LaneId,
  MEMORY_SCHEMA_VERSION,
  type MemoryActorRef,
  type MemoryAnchor,
  type MemoryId,
  type MemoryItem,
  type MemoryPolicy,
  memoryManifestEntrySchema,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import type { FreshnessResult, FreshnessState } from "@codehaven/memory-core";
import { buildMemoryManifest } from "../src/manifest.ts";
import {
  MEMORY_PROMPT_VERSION,
  type MemoryContextOptions,
  type RankedMemoryEntry,
  rankMemory,
  renderMemoryPrompt,
  selectMemoryForContext,
} from "../src/memory-context.ts";

const USER_ID = "11111111-1111-4111-8111-111111111111" as UserId;
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222" as UserId;
const WORKSPACE_ID = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const SESSION_ID = "55555555-5555-4555-8555-555555555555" as SessionId;
const LANE_ID = "66666666-6666-4666-8666-666666666666" as LaneId;

/**
 * A stub that permits everything, so these tests can be about SELECTION —
 * budgets, ranking, exclusion reasons, the rendered prompt.
 *
 * It is not a rule and must not be read as one: the authorization rule lives in
 * `createRoleMemoryPolicy` (`@codehaven/collaboration-domain`) and is tested
 * there and in the cross-system integration suite. `scopePolicy` is a required
 * field precisely so that no production caller can reach this path by omitting
 * it, and the runtime fallback denies rather than permits.
 */
const ALLOW_ALL: MemoryPolicy = {
  canRead: () => true,
  canPropose: () => true,
  canApprove: () => true,
  canArchive: () => true,
};
const MEMORY_ID = "77777777-7777-4777-8777-777777777777" as MemoryId;
const OTHER_MEMORY_ID = "88888888-8888-4888-8888-888888888888" as MemoryId;
const OTHER_WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as WorkspaceId;

const TIMESTAMP = "2026-10-22T09:00:00.000Z";
const CHECKED_AT = "2026-10-22T12:00:00.000Z";
const CONTENT_HASH = "a".repeat(64);

const HEADINGS = [
  "CODEHAVEN MEMORY OPERATING INSTRUCTIONS",
  "MEMORY SCOPE AND AUTHORITY",
  "APPROVED MEMORY MANIFEST",
  "CURRENT SESSION AND RECOVERY CONTEXT",
  "MEMORY PROPOSAL FORMAT",
  "PRIVACY AND NON-DISCLOSURE RULES",
] as const;

const USER_ACTOR: MemoryActorRef = {
  actorId: USER_ID,
  kind: "user",
  ownerUserId: USER_ID,
};

type ItemOverrides = Partial<Omit<MemoryItem, "id">> & { id?: string };

const item = ({ id = MEMORY_ID, ...overrides }: ItemOverrides = {}): MemoryItem => {
  const scope = overrides.scope ?? "workspace_shared";
  return {
    id: id as MemoryId,
    schemaVersion: MEMORY_SCHEMA_VERSION,
    scope,
    kind: "fact",
    statement: "The context package renders approved memory before work starts.",
    status: "approved",
    confidence: 0.9,
    author: USER_ACTOR,
    sourceRefs: [{ kind: "user_confirmed", refId: "turn-1", capturedAt: TIMESTAMP }],
    anchors: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...(scope === "workspace_shared" ? { workspaceId: WORKSPACE_ID } : {}),
    ...(scope === "session_shared" ? { workspaceId: WORKSPACE_ID, sessionId: SESSION_ID } : {}),
    ...overrides,
  };
};

const freshness = (memoryId: string, state: FreshnessState = "fresh"): FreshnessResult => ({
  memoryId: memoryId as MemoryId,
  state,
  reasons: [],
  checkedAt: CHECKED_AT,
});

const options = (overrides: Partial<MemoryContextOptions> = {}): MemoryContextOptions => ({
  actor: USER_ACTOR,
  workspaceId: WORKSPACE_ID,
  sessionId: SESSION_ID,
  laneId: LANE_ID,
  userPrompt: "continue the context package work",
  memoryPolicy: { scopePolicy: ALLOW_ALL },
  memoryItems: [],
  freshness: [],
  localIndexHits: [],
  ...overrides,
});

const renderFor = (
  overrides: Partial<MemoryContextOptions> = {},
): { prompt: string; selection: ReturnType<typeof selectMemoryForContext> } => {
  const built = options(overrides);
  const selection = selectMemoryForContext(built);
  const prompt = renderMemoryPrompt({
    instructions: selection.included,
    manifest: buildMemoryManifest(selection.included),
    ...(built.sessionGoal === undefined ? {} : { sessionGoal: built.sessionGoal }),
    ...(built.planSummary === undefined ? {} : { planSummary: built.planSummary }),
    ...(built.recoveryInstructions === undefined
      ? {}
      : { recoveryInstructions: built.recoveryInstructions }),
  });
  return { prompt, selection };
};

const sectionHeadings = (prompt: string): readonly string[] =>
  prompt
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => HEADINGS.includes(line as (typeof HEADINGS)[number]));

const ids = (entries: readonly RankedMemoryEntry[]): readonly string[] =>
  entries.map((entry) => entry.item.id);

test("an empty memory set still yields the six prompt sections", () => {
  const { prompt } = renderFor();

  assert.deepEqual(sectionHeadings(prompt), HEADINGS);
});

test("the prompt names its version and the required behavioral rules", () => {
  const { prompt } = renderFor();

  assert.ok(prompt.includes(MEMORY_PROMPT_VERSION));
  assert.match(prompt, /evidence/i);
  assert.match(prompt, /anchors are verified against the current checkout/i);
  assert.match(prompt, /never erase or silently rewrite/i);
  assert.match(prompt, /not shared truth until an authorized human or workspace policy approves/i);
  assert.match(prompt, /cite the memory ids and anchors/i);
});

test("the prompt does not instruct the agent to treat memory as authority", () => {
  const { prompt } = renderFor();

  assert.match(prompt, /not unquestionable authority/i);
  assert.doesNotMatch(prompt, /treat memory as (the )?authority/i);
  assert.doesNotMatch(prompt, /memory is (the )?(final )?authority/i);
});

test("the prompt forbids credentials, transcripts, and shell output in proposals", () => {
  const { prompt } = renderFor();

  assert.match(prompt, /credentials/i);
  assert.match(prompt, /transcripts?/i);
  assert.match(prompt, /shell output/i);
  assert.match(prompt, /never appear in a proposal/i);
});

test("approved fresh memory is included with a manifest id and reason", () => {
  const { selection } = renderFor({
    memoryItems: [item()],
    freshness: [freshness(MEMORY_ID)],
  });

  assert.deepEqual(ids(selection.included), [MEMORY_ID]);

  const manifest = buildMemoryManifest(selection.included);
  assert.equal(manifest.length, 1);
  assert.equal(manifest[0]?.memoryId, MEMORY_ID);
  assert.equal(manifest[0]?.reason, "approved_shared_memory");
  assert.equal(manifest[0]?.approxBytes, item().statement.length + "[]".length);
});

test("proposed memory is excluded with reason not_approved", () => {
  const { selection } = renderFor({
    memoryItems: [item({ status: "proposed" })],
    freshness: [freshness(MEMORY_ID)],
  });

  assert.deepEqual(selection.included, []);
  assert.deepEqual(selection.excluded, [{ memoryId: MEMORY_ID, reason: "not_approved" }]);
});

test("rejected memory is excluded with reason rejected", () => {
  const { selection } = renderFor({
    memoryItems: [item({ status: "rejected" })],
    freshness: [freshness(MEMORY_ID)],
  });

  assert.deepEqual(selection.excluded, [{ memoryId: MEMORY_ID, reason: "rejected" }]);
});

test("archived memory is excluded with reason archived", () => {
  const { selection } = renderFor({
    memoryItems: [item({ status: "archived" })],
    freshness: [freshness(MEMORY_ID)],
  });

  assert.deepEqual(selection.excluded, [{ memoryId: MEMORY_ID, reason: "archived" }]);
});

test("superseded memory is excluded with reason superseded", () => {
  const { selection } = renderFor({
    memoryItems: [item({ status: "superseded" })],
    freshness: [freshness(MEMORY_ID)],
  });

  assert.deepEqual(selection.excluded, [{ memoryId: MEMORY_ID, reason: "superseded" }]);
});

test("stale memory is excluded with reason stale", () => {
  const anchored = item({
    id: OTHER_MEMORY_ID,
    anchors: [{ kind: "file", path: "a/b.ts", contentHash: CONTENT_HASH }],
  });

  const { selection } = renderFor({
    memoryItems: [item(), anchored],
    freshness: [freshness(MEMORY_ID, "stale")],
  });

  assert.deepEqual(selection.included, []);
  assert.deepEqual(selection.excluded, [
    { memoryId: MEMORY_ID, reason: "stale" },
    { memoryId: OTHER_MEMORY_ID, reason: "stale" },
  ]);
});

test("memory the policy denies is excluded with reason scope_denied", () => {
  // A private memory has no workspace, session or lane to match, so `sameIdentity`
  // cannot exclude it — ownership is the policy's decision. This asserts the
  // selection records that decision rather than dropping the item, and that the
  // SAME item is included under a permissive policy: the exclusion is the
  // policy's, not identity's. The real ownership rule is tested in
  // `@codehaven/collaboration-domain` ("no role reads another user's private
  // memory").
  const privateItem = item({
    scope: "user_private",
    author: { actorId: OTHER_USER_ID, kind: "user", ownerUserId: OTHER_USER_ID },
  });

  const denied = renderFor({
    memoryItems: [privateItem],
    freshness: [freshness(MEMORY_ID)],
    memoryPolicy: {
      scopePolicy: { ...ALLOW_ALL, canRead: (_actor, entry) => entry.scope !== "user_private" },
    },
  });

  assert.deepEqual(denied.selection.excluded, [{ memoryId: MEMORY_ID, reason: "scope_denied" }]);

  const permitted = renderFor({
    memoryItems: [privateItem],
    freshness: [freshness(MEMORY_ID)],
  });

  assert.deepEqual(ids(permitted.selection.included), [MEMORY_ID]);
});

test("memory from another workspace is excluded with reason scope_denied", () => {
  const { selection } = renderFor({
    memoryItems: [item(), item({ id: OTHER_MEMORY_ID, workspaceId: OTHER_WORKSPACE_ID })],
    freshness: [freshness(MEMORY_ID), freshness(OTHER_MEMORY_ID)],
  });

  assert.deepEqual(ids(selection.included), [MEMORY_ID]);
  assert.deepEqual(selection.excluded, [{ memoryId: OTHER_MEMORY_ID, reason: "scope_denied" }]);
});

test("an unanchored item with no freshness result is fresh", () => {
  const { selection } = renderFor({ memoryItems: [item()] });

  assert.deepEqual(ids(selection.included), [MEMORY_ID]);
  assert.deepEqual(selection.excluded, []);
});

test("an anchored item with no freshness result is excluded as stale", () => {
  const { selection } = renderFor({
    memoryItems: [item({ anchors: [{ kind: "file", path: "a/b.ts", contentHash: CONTENT_HASH }] })],
  });

  assert.deepEqual(ids(selection.included), []);
  assert.deepEqual(selection.excluded, [{ memoryId: MEMORY_ID, reason: "stale" }]);
});

test("user private memory is excluded when the policy disallows it", () => {
  const { selection } = renderFor({
    memoryPolicy: { scopePolicy: ALLOW_ALL, includeUserPrivate: false },
    memoryItems: [item({ scope: "user_private" })],
    freshness: [freshness(MEMORY_ID)],
  });

  assert.deepEqual(selection.excluded, [{ memoryId: MEMORY_ID, reason: "scope_denied" }]);
});

test("ranking is deterministic for equal inputs", () => {
  const first = item();
  const second = item({ id: OTHER_MEMORY_ID });
  const ranked = rankMemory([second, first], {
    freshness: [freshness(MEMORY_ID), freshness(OTHER_MEMORY_ID)],
    userPrompt: "same prompt",
  });

  assert.deepEqual(ids(ranked), [MEMORY_ID, OTHER_MEMORY_ID]);
  assert.deepEqual(
    ids(
      rankMemory([second, first], {
        freshness: [freshness(OTHER_MEMORY_ID), freshness(MEMORY_ID)],
        userPrompt: "same prompt",
      }),
    ),
    ids(ranked),
  );

  const built = options({
    memoryItems: [second, first],
    freshness: [freshness(MEMORY_ID), freshness(OTHER_MEMORY_ID)],
  });
  assert.deepEqual(selectMemoryForContext(built), selectMemoryForContext(built));
});

test("the item cap excludes the lowest ranked entry with reason over_budget", () => {
  const strong = item({ confidence: 0.9 });
  const weak = item({ id: OTHER_MEMORY_ID, confidence: 0.2 });

  const { selection } = renderFor({
    memoryPolicy: { scopePolicy: ALLOW_ALL, maxItems: 1 },
    memoryItems: [weak, strong],
    freshness: [freshness(MEMORY_ID), freshness(OTHER_MEMORY_ID)],
  });

  assert.deepEqual(ids(selection.included), [MEMORY_ID]);
  assert.deepEqual(selection.excluded, [{ memoryId: OTHER_MEMORY_ID, reason: "over_budget" }]);
});

test("the byte cap excludes the lowest ranked entry with reason over_budget", () => {
  const statement = "x".repeat(40);
  const strong = item({ confidence: 0.9, statement });
  const weak = item({ id: OTHER_MEMORY_ID, confidence: 0.2, statement });

  const { selection } = renderFor({
    memoryPolicy: { scopePolicy: ALLOW_ALL, maxBytes: 50 },
    memoryItems: [weak, strong],
    freshness: [freshness(MEMORY_ID), freshness(OTHER_MEMORY_ID)],
  });

  assert.deepEqual(ids(selection.included), [MEMORY_ID]);
  assert.deepEqual(selection.excluded, [{ memoryId: OTHER_MEMORY_ID, reason: "over_budget" }]);
});

test("a manifest entry carries no source contents beyond the statement", () => {
  const anchored = item({
    sourceRefs: [{ kind: "commit", refId: "PRIVATE_TRANSCRIPT_TEXT", capturedAt: TIMESTAMP }],
  });

  const { selection } = renderFor({
    memoryItems: [anchored],
    freshness: [freshness(MEMORY_ID)],
  });

  const manifest = buildMemoryManifest(selection.included);
  const entry = memoryManifestEntrySchema.parse(manifest[0]);

  assert.equal(entry.sourceKind, "commit");
  assert.equal(Object.hasOwn(entry, "sourceRefs"), false);
  assert.equal(JSON.stringify(entry).includes("PRIVATE_TRANSCRIPT_TEXT"), false);
  assert.deepEqual(entry.anchors, []);
});

test("the rendered prompt lists anchors without file contents", () => {
  const anchor: MemoryAnchor = {
    kind: "symbol",
    path: "packages/context-core/src/memory-context.ts",
    symbol: "renderMemoryPrompt",
    contentHash: CONTENT_HASH,
  };

  const { prompt } = renderFor({
    memoryItems: [item({ anchors: [anchor] })],
    freshness: [freshness(MEMORY_ID)],
  });

  assert.ok(prompt.includes("packages/context-core/src/memory-context.ts#renderMemoryPrompt"));
  assert.equal(prompt.includes(CONTENT_HASH), false);
  assert.match(prompt, /anchors: symbol /);
});

test("an over-length session goal is truncated to 1000 characters", () => {
  const goal = "g".repeat(1001);
  const { prompt } = renderFor({ sessionGoal: goal });

  assert.ok(prompt.includes("g".repeat(1000)));
  assert.equal(prompt.includes(goal), false);
});

test("the prompt states that an agent may propose but not approve", () => {
  const { prompt } = renderFor();

  assert.match(prompt, /may propose memory, but .* may not approve/i);
});
