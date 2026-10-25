import type { ContextPreview, ContextPreviewEntry, ContextPreviewHit } from "@codehaven/context-core";
import { MEMORY_PROMPT_VERSION } from "@codehaven/context-core";
import type { ExcludedContextEntry } from "@codehaven/contracts";
import type { MissionControlSeverity } from "./mission-control.ts";
/**
 * The context preview: what this machine would offer a fresh agent, as data.
 *
 * WHY THIS IS A PURE MODEL AND NOT A WEBVIEW
 *
 * The same division `mission-control.ts` uses: the surface is derived here and
 * painted by a host adapter, so "the preview shows the excerpt" is a testable
 * claim rather than a screenshot. A test can hand this file a `ContextPreview`
 * and assert every row without an editor.
 *
 * WHAT THIS MODEL MAY KNOW, AND WHAT IT MAY NOT
 *
 * It reads a `ContextPreview` — memory entries, index hits, the excluded list
 * and two byte totals — and derives rows. It never builds a preview itself
 * (`buildContextPreview` does that, with the policy and the index behind it),
 * never fetches anything, and never concatenates the excerpts into one string:
 * each excerpt is a row's own detail, which is what keeps "the preview carries
 * source text" from becoming "the preview is one loggable blob". The preview
 * never leaves the machine; that is ADR-0006, and the structure here is the
 * client's half of it.
 *
 * A REMOVAL IS A MARK, NOT A DELETION
 *
 * `applyPreviewRemovals` keeps a removed entry visible and flagged. This model
 * preserves that: a removed row stays in its section, marked, and the byte
 * totals it reports are the ones the preview already computed — offered bytes,
 * with what was taken out counted separately rather than hidden.
 *
 * THE TWO BUDGETS STAY APART
 *
 * Memory bytes and index bytes are separate totals because they are separate
 * budgets (`MEMORY_PROMPT_MAX_BYTES` on one side, `LOCAL_CONTEXT_MAX_BYTES` on
 * the other). A screen that summed them would hide which half is full, and the
 * answer to "why is my file not in the context" lives in the index half.
 */

/** One row of one section. */
export interface ContextPreviewRow {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly tooltip: string;
  readonly severity: MissionControlSeverity;
  readonly iconId: string;
  /** True when the person took this out. The row stays; the mark says so. */
  readonly removed: boolean;
  /**
   * The command a click on this row runs, when it runs one.
   *
   * Only the two sections the person may trim carry it: their own memory rows
   * and the local index hits. The excluded section is the server's decision —
   * "left out by the server" is a fact about the package, not an offer, and a
   * toggle there would claim an authority the client does not have. The row's
   * `id` is the command's argument, so one command serves every row.
   */
  readonly commandId?: string;
}

/** One section of the preview. */
export interface ContextPreviewSection {
  readonly id: string;
  readonly title: string;
  readonly rows: readonly ContextPreviewRow[];
}

/** Everything the preview surface shows. */
export interface ContextPreviewPresentation {
  readonly title: string;
  readonly subtitle: string;
  /** Memory bytes offered. Removed entries are not counted. */
  readonly memoryBytes: number;
  /** Index bytes offered. A separate budget, reported separately. */
  readonly indexBytes: number;
  readonly sections: readonly ContextPreviewSection[];
  /** True when there is nothing at all to show. */
  readonly empty: boolean;
  /** The sentence that explains an empty preview. Never absent when empty. */
  readonly notice?: string;
  /**
   * The ids the person took out, in the store's vocabulary.
   *
   * An echo of the marked rows, so the surface and the exclusion store can be
   * compared without either being read to prove they agree: what is marked
   * here is what the next run will leave out.
   */
  readonly removedIds: readonly string[];
}

/** How much of a memory statement a row's label carries. */
const STATEMENT_LABEL_LENGTH = 80;

/** How much of a path a row's label carries. */
const PATH_LABEL_LENGTH = 60;

/** The command a row the person may trim runs. Its argument is the row's id. */
const COMMAND = {
  toggleContextExclusion: "codehaven.toggleContextExclusion",
} as const;

/** A bounded, code-point-safe prefix. */
const bounded = (value: string, length: number): string => {
  const points = Array.from(value.trim());
  return points.length <= length ? points.join("") : `${points.slice(0, length).join("")}…`;
};

/** Bytes, as a person reads them. */
const bytes = (value: number): string => `${value} B`;

/** The reason a memory entry was left out, as a sentence. */
const EXCLUDED_REASON: Readonly<Record<ExcludedContextEntry["reason"], string>> = {
  not_approved: "not approved yet",
  stale: "stale — its anchor moved",
  scope_denied: "outside this workspace's scope",
  rejected: "rejected in review",
  archived: "archived",
  superseded: "superseded by a newer item",
  over_budget: "over the memory budget",
  redaction_required: "needs a redaction first",
};

/** The memory rows: what the server offered, in the order the preview holds. */
const memoryRows = (entries: readonly ContextPreviewEntry[]): ContextPreviewRow[] =>
  entries.map((entry) => ({
    id: `memory:${entry.memoryId}`,
    label: bounded(entry.statement, STATEMENT_LABEL_LENGTH),
    description: [
      entry.scope,
      entry.kind,
      entry.status,
      bytes(entry.approxBytes),
      ...(entry.removed ? ["taken out"] : []),
    ].join(" · "),
    tooltip: [
      entry.statement,
      "",
      `Scope ${entry.scope} · kind ${entry.kind} · status ${entry.status}`,
      `Confidence ${entry.confidence} · source ${entry.sourceKind}`,
      `Selected because: ${entry.reason}`,
      entry.anchors.length === 0
        ? "No anchor."
        : `Anchors: ${entry.anchors.map((anchor) => anchor.path ?? anchor.symbol ?? anchor.kind).join(", ")}`,
      ...(entry.removed ? ["", "Taken out of this preview by you."] : []),
    ].join("\n"),
    severity: entry.removed ? "attention" : "info",
    iconId: entry.removed ? "circle-slash" : "lightbulb",
    removed: entry.removed,
    commandId: COMMAND.toggleContextExclusion,
  }));

/** The index rows: the hits, with the excerpt that is shown here and nowhere else. */
const indexRows = (hits: readonly ContextPreviewHit[]): ContextPreviewRow[] =>
  hits.map((hit) => ({
    id: `hit:${hit.id}`,
    label: `${bounded(hit.path, PATH_LABEL_LENGTH)}:${hit.startLine}-${hit.endLine}`,
    description: [hit.reason, bytes(hit.approxBytes), ...(hit.removed ? ["taken out"] : [])].join(
      " · ",
    ),
    // The excerpt is this row's own detail. It is never joined with another
    // row's, so no caller can paint or log the preview as one string of source.
    tooltip: [
      hit.excerpt,
      "",
      `${hit.path}:${hit.startLine}-${hit.endLine} · ${hit.reason} · ${bytes(hit.approxBytes)}`,
      `Content hash ${hit.contentHash}`,
      ...(hit.removed ? ["", "Taken out of this preview by you."] : []),
    ].join("\n"),
    severity: hit.removed ? "attention" : "info",
    iconId: hit.removed ? "circle-slash" : "file-code",
    removed: hit.removed,
    commandId: COMMAND.toggleContextExclusion,
  }));

/**
 * The excluded rows: what the server left out, and why.
 *
 * No `commandId`: these rows are the server's decision, not an offer, so there
 * is nothing here for the person to toggle. Their own removals live in the two
 * sections above, marked.
 */
const excludedRows = (excluded: readonly ExcludedContextEntry[]): ContextPreviewRow[] =>
  excluded.map((entry) => ({
    id: `excluded:${entry.memoryId}`,
    label: bounded(entry.memoryId, STATEMENT_LABEL_LENGTH),
    description: [EXCLUDED_REASON[entry.reason], entry.detail].filter(Boolean).join(" · "),
    tooltip: [
      `Left out: ${EXCLUDED_REASON[entry.reason]}.`,
      ...(entry.detail === undefined ? [] : [entry.detail]),
      "",
      "The server decided this one. Taking something out yourself is a different mark, and shows in its own section.",
    ].join("\n"),
    severity: "info",
    iconId: "eye-closed",
    removed: false,
  }));

/** A section, or nothing when it would be empty. */
const section = (
  id: string,
  title: string,
  rows: readonly ContextPreviewRow[],
): ContextPreviewSection[] => (rows.length === 0 ? [] : [{ id, title, rows }]);

/** The sentence an empty preview carries, so the surface never says nothing. */
const EMPTY_NOTICE =
  "Nothing to preview yet. The server offered no memory and the index found no hits for this prompt.";

/**
 * A preview with nothing in it.
 *
 * The state before anything has been offered — no memory read, no index search,
 * no prompt. The view is contributed, so it can be opened from the activity bar
 * without the flow having run, and painting this at activation is what keeps an
 * unopened surface from reading as "not loaded" when the truth is "nothing to
 * load". The derived surface carries the notice; there is no second empty
 * vocabulary to keep in step.
 */
export const emptyContextPreview = (): ContextPreview => ({
  promptVersion: MEMORY_PROMPT_VERSION,
  entries: [],
  indexHits: [],
  excluded: [],
  approxBytes: 0,
  indexApproxBytes: 0,
});

/**
 * Derive the preview surface.
 *
 * Sections are omitted when empty rather than shown with a placeholder, the
 * same rule Mission Control follows. The one exception is the notice: an empty
 * preview explains itself, because an empty tree reads as "not loaded" when
 * the truth is "nothing to load".
 */
export const deriveContextPreview = (preview: ContextPreview): ContextPreviewPresentation => {
  const offeredMemory = preview.entries.filter((entry) => !entry.removed);
  const offeredHits = preview.indexHits.filter((hit) => !hit.removed);
  const removedMemory = preview.entries.length - offeredMemory.length;
  const removedHits = preview.indexHits.length - offeredHits.length;
  const empty =
    preview.entries.length === 0 &&
    preview.indexHits.length === 0 &&
    preview.excluded.length === 0;

  const takenOut = [
    ...(removedMemory === 0 ? [] : [`${removedMemory} memory taken out`]),
    ...(removedHits === 0 ? [] : [`${removedHits} hits taken out`]),
  ];

  // The echo: the ids the marks carry, which are the ids the store holds. A
  // surface that painted a mark the store did not have would be showing a
  // removal the next run would not perform.
  const removedIds = [
    ...preview.entries.filter((entry) => entry.removed).map((entry) => `memory:${entry.memoryId}`),
    ...preview.indexHits.filter((hit) => hit.removed).map((hit) => `hit:${hit.id}`),
  ];

  return {
    title: "Context preview",
    subtitle: [
      `${offeredMemory.length} memory`,
      `${offeredHits.length} index hits`,
      `${bytes(preview.approxBytes)} + ${bytes(preview.indexApproxBytes)}`,
      ...takenOut,
    ].join(" · "),
    memoryBytes: preview.approxBytes,
    indexBytes: preview.indexApproxBytes,
    sections: [
      ...section("memory", "Memory", memoryRows(preview.entries)),
      ...section("index", "Local index", indexRows(preview.indexHits)),
      ...section("excluded", "Left out by the server", excludedRows(preview.excluded)),
    ],
    empty,
    removedIds,
    ...(empty ? { notice: EMPTY_NOTICE } : {}),
  };
};
