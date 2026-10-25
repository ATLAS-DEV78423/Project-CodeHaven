import assert from "node:assert/strict";
import test from "node:test";
import { applyPreviewRemovals, buildContextPreview } from "@codehaven/context-core";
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
import { deriveContextPreview } from "../src/session/context-preview.ts";

/**
 * The context preview model, against the real preview builder.
 *
 * The fixture is built by `buildContextPreview` itself, not hand-typed: this
 * repository has already paid for a fixture typed by the same hand that wrote
 * the type. What is asserted here is about the model — which row, which bytes,
 * which mark — and the builder's own behaviour is `local-context.test.ts`'s
 * subject.
 */

const ALLOW_ALL: MemoryPolicy = {
  canRead: () => true,
  canPropose: () => true,
  canApprove: () => true,
  canArchive: () => true,
};

const USER_ID = "11111111-1111-4111-8111-111111111111" as UserId;
const WORKSPACE_ID = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const SESSION_ID = "55555555-5555-4555-8555-555555555555" as SessionId;
const LANE_ID = "66666666-6666-4666-8666-666666666666" as LaneId;
const MEMORY_ID = "77777777-7777-4777-8777-777777777777" as MemoryId;
const OTHER_MEMORY_ID = "88888888-8888-4888-8888-888888888888" as MemoryId;
const TIMESTAMP = "2026-10-25T09:00:00.000Z";
const CONTENT_HASH = "a".repeat(64);

const ACTOR: MemoryActorRef = { actorId: USER_ID, kind: "user", ownerUserId: USER_ID };

const item = (overrides: Partial<MemoryItem> = {}): MemoryItem => ({
  id: MEMORY_ID,
  schemaVersion: MEMORY_SCHEMA_VERSION,
  scope: "workspace_shared",
  kind: "fact",
  statement: "The index is a cache and may be rebuilt at any time.",
  status: "approved",
  confidence: 0.9,
  author: ACTOR,
  sourceRefs: [{ kind: "user_confirmed", refId: "turn-1", capturedAt: TIMESTAMP }],
  anchors: [],
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  workspaceId: WORKSPACE_ID,
  ...overrides,
});

// The freshness shape is inferred from the options it is passed into, so this
// test does not need to import `@codehaven/memory-core` for it.
const fresh = (memoryId: MemoryId) =>
  ({
    memoryId,
    state: "fresh",
    reasons: [],
    checkedAt: TIMESTAMP,
  }) as const;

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

/** A preview the real builder produced, from realistic inputs. */
const previewOf = (options: {
  readonly items?: readonly MemoryItem[];
  readonly hits?: readonly IndexHit[];
  readonly freshness?: Parameters<typeof buildContextPreview>[0]["freshness"];
}) =>
  buildContextPreview({
    actor: ACTOR,
    workspaceId: WORKSPACE_ID,
    sessionId: SESSION_ID,
    laneId: LANE_ID,
    userPrompt: "where is the reindex loop",
    memoryPolicy: { scopePolicy: ALLOW_ALL },
    memoryItems: options.items ?? [
      item({ anchors: [{ kind: "file", path: "src/a.ts", contentHash: CONTENT_HASH }] }),
    ],
    freshness: options.freshness ?? [fresh(MEMORY_ID)],
    localIndexHits: options.hits ?? [],
  });

test("the memory section names the scope, the kind, the status and the bytes", () => {
  const presentation = deriveContextPreview(previewOf({}));

  const memory = presentation.sections.find((section) => section.id === "memory");
  assert.ok(memory !== undefined, "no memory section");
  assert.equal(memory.rows.length, 1);
  const row = memory.rows[0];
  assert.ok(row !== undefined, "no memory row");
  assert.equal(row.id, `memory:${MEMORY_ID}`);
  assert.match(row.label, /The index is a cache/);
  assert.match(row.description, /workspace_shared · fact · approved · \d+ B/);
  // The full statement, the reason it was selected and its anchors are all
  // reachable from the row: a preview that cannot say why a memory is there
  // cannot be inspected.
  assert.match(row.tooltip, /The index is a cache and may be rebuilt at any time\./);
  assert.match(row.tooltip, /Selected because:/);
  assert.match(row.tooltip, /src\/a\.ts/);
  assert.equal(row.removed, false);
});

test("the index section names the path, the range, the reason and the bytes — and the excerpt", () => {
  const presentation = deriveContextPreview(previewOf({ hits: [hit()] }));

  const index = presentation.sections.find((section) => section.id === "index");
  assert.ok(index !== undefined, "no index section");
  const row = index.rows[0];
  assert.ok(row !== undefined, "no index row");
  assert.equal(row.id, "hit:src/a.ts#1-2");
  assert.equal(row.label, "src/a.ts:1-2");
  assert.match(row.description, /fts · \d+ B/);
  // The excerpt is shown here and nowhere else in the product. This row is
  // where a person decides whether to offer it.
  assert.match(row.tooltip, /const SECRET_SOURCE_TEXT = 1;/);
  assert.match(row.tooltip, new RegExp(CONTENT_HASH));
});

test("a removed entry stays visible and marked, and the totals drop by what was removed", () => {
  const preview = previewOf({ hits: [hit()] });
  const marked = applyPreviewRemovals(preview, [MEMORY_ID], ["src/a.ts#1-2"]);

  const presentation = deriveContextPreview(marked);

  const memory = presentation.sections.find((section) => section.id === "memory");
  const index = presentation.sections.find((section) => section.id === "index");
  assert.equal(memory?.rows[0]?.removed, true);
  assert.match(memory?.rows[0]?.description ?? "", /taken out/);
  assert.match(memory?.rows[0]?.tooltip ?? "", /Taken out of this preview by you\./);
  assert.equal(index?.rows[0]?.removed, true);
  // The byte totals are the offered ones: what was taken out is counted
  // separately, not hidden.
  assert.equal(presentation.memoryBytes, 0);
  assert.equal(presentation.indexBytes, 0);
  assert.match(presentation.subtitle, /1 memory taken out/);
  assert.match(presentation.subtitle, /1 hits taken out/);
});

test("the excluded list is its own section, and says why", () => {
  const staleId = "99999999-9999-4999-8999-999999999999" as MemoryId;
  const presentation = deriveContextPreview(
    previewOf({
      items: [
        // Left out for not being approved.
        item({ id: MEMORY_ID, status: "proposed" }),
        // Left out for a stale anchor.
        item({
          id: staleId,
          anchors: [{ kind: "file", path: "src/c.ts", contentHash: CONTENT_HASH }],
        }),
        // Eligible, and offered.
        item({ id: OTHER_MEMORY_ID }),
      ],
      freshness: [fresh(MEMORY_ID), { ...fresh(staleId), state: "stale" }, fresh(OTHER_MEMORY_ID)],
    }),
  );

  const excluded = presentation.sections.find((section) => section.id === "excluded");
  assert.ok(excluded !== undefined, "no excluded section");
  // One left out for not being approved, one for a stale anchor — the server's
  // decision, with the reason on the row.
  assert.equal(excluded.rows.length, 2);
  const reasons = excluded.rows.map((row) => row.description).join("\n");
  assert.match(reasons, /not approved yet/);
  assert.match(reasons, /stale — its anchor moved/);
  // The excluded memories are not offered: the memory section holds only the
  // eligible item.
  const memory = presentation.sections.find((section) => section.id === "memory");
  assert.equal(memory?.rows.length, 1);
  assert.equal(memory?.rows[0]?.id, `memory:${OTHER_MEMORY_ID}`);
});

test("an empty preview explains itself rather than painting nothing", () => {
  const presentation = deriveContextPreview(previewOf({ items: [], freshness: [] }));

  assert.equal(presentation.empty, true);
  assert.match(presentation.notice ?? "", /Nothing to preview yet/);
  assert.deepEqual(presentation.sections, []);
  assert.deepEqual(presentation.removedIds, []);
  assert.match(presentation.subtitle, /0 memory · 0 index hits/);
});

test("the two byte totals are reported apart, because they are two budgets", () => {
  const preview = previewOf({
    hits: [hit(), hit({ id: "src/b.ts#5-6", path: "src/b.ts", startLine: 5, endLine: 6 })],
  });
  const presentation = deriveContextPreview(preview);

  assert.equal(presentation.memoryBytes, preview.approxBytes);
  assert.equal(presentation.indexBytes, preview.indexApproxBytes);
  assert.ok(presentation.memoryBytes > 0 && presentation.indexBytes > 0);
  // Both totals are on the subtitle: a screen that summed them would hide
  // which half is full.
  assert.match(
    presentation.subtitle,
    new RegExp(`${presentation.memoryBytes} B \\+ ${presentation.indexBytes} B`),
  );
});

test("the two sections a person may trim carry the toggle command, and the server's exclusions do not", () => {
  const presentation = deriveContextPreview(
    previewOf({
      items: [item({ status: "proposed" }), item({ id: OTHER_MEMORY_ID })],
      freshness: [fresh(MEMORY_ID), fresh(OTHER_MEMORY_ID)],
      hits: [hit()],
    }),
  );

  const memory = presentation.sections.find((section) => section.id === "memory");
  const index = presentation.sections.find((section) => section.id === "index");
  const excluded = presentation.sections.find((section) => section.id === "excluded");
  assert.equal(memory?.rows[0]?.commandId, "codehaven.toggleContextExclusion");
  assert.equal(index?.rows[0]?.commandId, "codehaven.toggleContextExclusion");
  // The excluded section is the server's decision, not an offer: there is
  // nothing there for the person to toggle.
  assert.equal(excluded?.rows[0]?.commandId, undefined);
});

test("the presentation echoes the removed ids in the store's vocabulary", () => {
  const preview = previewOf({ hits: [hit()] });
  const marked = applyPreviewRemovals(preview, [MEMORY_ID], ["src/a.ts#1-2"]);

  const presentation = deriveContextPreview(marked);

  // What is marked is what the store holds and the next run will leave out; a
  // surface that painted a mark the store did not have would be showing a
  // removal that never happens.
  assert.deepEqual(presentation.removedIds, [`memory:${MEMORY_ID}`, "hit:src/a.ts#1-2"]);
});

test("no string in the presentation carries two excerpts", () => {
  // ADR-0006's client half: the excerpt reaches the preview, one row at a
  // time. A caller that could paint the whole preview as one string of source
  // would have a loggable blob, so the model keeps every excerpt on its own
  // row and nothing concatenates them.
  const first = "const FIRST_SENTINEL = 1;";
  const second = "const SECOND_SENTINEL = 2;";
  const presentation = deriveContextPreview(
    previewOf({
      hits: [
        hit({ id: "src/a.ts#1-2", excerpt: first }),
        hit({ id: "src/b.ts#5-6", path: "src/b.ts", startLine: 5, endLine: 6, excerpt: second }),
      ],
    }),
  );

  const rows = presentation.sections.flatMap((section) => section.rows);
  // Two hit rows and the default memory row: exactly one row carries each
  // excerpt, and no row carries both.
  assert.equal(rows.length, 3);
  for (const row of rows) {
    const carriesFirst = row.tooltip.includes(first);
    const carriesSecond = row.tooltip.includes(second);
    assert.equal(carriesFirst && carriesSecond, false, "one row carried two excerpts");
  }
  assert.equal(rows.filter((row) => row.tooltip.includes(first)).length, 1);
  assert.equal(rows.filter((row) => row.tooltip.includes(second)).length, 1);
  assert.equal(
    [presentation.title, presentation.subtitle, presentation.notice ?? ""].some(
      (text) => text.includes(first) || text.includes(second),
    ),
    false,
    "an excerpt reached a summary string",
  );
});
