# Fix-round 1 package — Tasks 4 and 5

No commits (plan forbids). Complete current content of every file touched by the fix round.

## FILE: packages/context-core/src/memory-context.ts
```ts
import type {
  ExcludedContextEntry,
  IndexHit,
  LaneId,
  MemoryActorRef,
  MemoryItem,
  MemoryKind,
  MemoryManifestEntry,
  MemoryScope,
  SessionId,
  WorkspaceId,
} from "@codehaven/contracts";
import {
  createDefaultMemoryPolicy,
  type FreshnessResult,
  type MemoryPolicy,
} from "@codehaven/memory-core";
import { approxMemoryBytes, manifestAnchors } from "./manifest.ts";

export const MEMORY_PROMPT_VERSION = "memory-operating-v1";
export const MEMORY_PROMPT_MAX_ITEMS = 50;
export const MEMORY_PROMPT_MAX_BYTES = 32_000;

/** Session context is bounded so a pasted wall of text cannot crowd out memory. */
const SESSION_TEXT_MAX_LENGTH = 1000;

/**
 * The five-scope order of precedence.
 *
 * Shared workspace memory is coordination context, session memory is narrower,
 * private memory is narrower still, and portable memory is the most personal.
 */
const SCOPE_RANK: Readonly<Record<MemoryScope, number>> = {
  workspace_shared: 0,
  session_shared: 1,
  user_private: 2,
  agent_private: 3,
  portable_user: 4,
};

/** Constraints outrank decisions, decisions outrank facts, and so on. */
const KIND_RANK: Readonly<Record<MemoryKind, number>> = {
  constraint: 0,
  decision: 1,
  fact: 2,
  handoff: 3,
  lesson: 4,
  preference: 5,
  episode: 6,
};

const REASON_BY_SCOPE: Readonly<Record<MemoryScope, string>> = {
  workspace_shared: "approved_shared_memory",
  session_shared: "approved_session_memory",
  user_private: "approved_private_memory",
  agent_private: "approved_private_memory",
  portable_user: "approved_private_memory",
};

/**
 * The fixed prompt prose.
 *
 * The wording is a contract: it says memory is evidence, not authority, and it
 * fixes what may be proposed and what may never travel into memory. Keep it in
 * one constant so a test can pin the behavior an agent is told to follow.
 */
export const MEMORY_PROMPT_SECTIONS = {
  operatingInstructions: `CODEHAVEN MEMORY OPERATING INSTRUCTIONS
Version: ${MEMORY_PROMPT_VERSION}
- Memory is evidence and coordination context, not unquestionable authority. Check it against the current checkout before relying on it.
- Only approved, non-stale memory is used by default. Memory withheld from this prompt is listed as excluded with a reason.
- File, symbol, and commit anchors are verified against the current checkout before being relied on. An anchor is a pointer to evidence, never a substitute for reading the file.
- When memory conflicts with current evidence, report the conflict and propose the memory as superseding or competing. Never erase or silently rewrite memory.
- A bounded proposal may be made for a durable decision, constraint, lesson, handoff, or preference. Never propose memory for routine activity.
- Credentials, tokens, environment values, private transcript text, raw shell output, and unapproved source contents never appear in a proposal.
- A proposal is not shared truth until an authorized human or workspace policy approves it.
- Cite the memory ids and anchors you relied on at the end of the work.`,
  scopeAndAuthority: `MEMORY SCOPE AND AUTHORITY
- The five scopes are agent_private, user_private, session_shared, workspace_shared, and portable_user.
- Agent private memory is readable only by the agent lane that wrote it; user private and portable user memory only by its owner; session shared memory by its session; workspace shared memory by its workspace.
- You may propose memory, but you may not approve, reject, confirm staleness, supersede, or archive shared memory. Those decisions belong to an authorized human or to workspace policy.`,
  manifest: "APPROVED MEMORY MANIFEST",
  sessionContext: "CURRENT SESSION AND RECOVERY CONTEXT",
  proposalFormat: `MEMORY PROPOSAL FORMAT
Use this fallback envelope when you propose memory:
<codehaven-memory-proposal version="1">
{"scope": "...", "kind": "...", "statement": "...", "claims": [], "anchors": [], "confidence": 0.0, "futureValue": "..."}
</codehaven-memory-proposal>
Fields: scope, kind, statement, claims, anchors, confidence, futureValue.
Keep a proposal evidence-shaped: a bounded statement, typed claims, and anchors. Propose it; do not approve it.`,
  privacy: `PRIVACY AND NON-DISCLOSURE RULES
- Raw prompts, transcripts, shell output, credentials, tokens, environment values, and unapproved source never travel into memory or into a proposal.
- A memory statement is the only free-text channel and is screened for credentials before it is stored.
- A manifest carries ids, scopes, kinds, statements, anchor paths or symbols, and confidence only, never file contents.
- Do not reproduce withheld memory beyond its id and reason code.`,
} as const;

export type MemoryContextPolicy = {
  includeUserPrivate?: boolean;
  includeAgentPrivate?: boolean;
  includeSessionShared?: boolean;
  maxItems?: number;
  maxBytes?: number;
  scopePolicy?: MemoryPolicy;
};

export type RecoveryInstruction = { label: string; instruction: string };

export type MemoryContextOptions = {
  actor: MemoryActorRef;
  workspaceId: WorkspaceId;
  sessionId: SessionId;
  laneId: LaneId;
  userPrompt: string;
  sessionGoal?: string;
  planSummary?: string;
  recoveryInstructions?: readonly RecoveryInstruction[];
  memoryPolicy: MemoryContextPolicy;
  memoryItems: readonly MemoryItem[];
  freshness: readonly FreshnessResult[];
  localIndexHits: readonly IndexHit[];
};

export type RankedMemoryEntry = { item: MemoryItem; score: number; reason: string };

const wordsOf = (value: string): readonly string[] =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3);

/** How many of the item's anchors share a word with the user prompt. */
const anchorOverlap = (item: MemoryItem, promptWords: ReadonlySet<string>): number =>
  item.anchors.reduce((total, anchor) => {
    const text = [
      "path" in anchor ? anchor.path : "",
      "symbol" in anchor ? anchor.symbol : "",
    ].join(" ");
    return total + (wordsOf(text).some((word) => promptWords.has(word)) ? 1 : 0);
  }, 0);

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

/**
 * Rank memory by the pinned comparator chain.
 *
 * `score` is the anchor overlap with the user prompt: it is the only relevance
 * signal available locally. The order itself is the comparator below, so equal
 * inputs always produce the same order. `freshness` is accepted for parity with
 * selection; freshness gates inclusion rather than ranking.
 */
export const rankMemory = (
  items: readonly MemoryItem[],
  options: { freshness: readonly FreshnessResult[]; userPrompt: string },
): readonly RankedMemoryEntry[] => {
  const promptWords = new Set(wordsOf(options.userPrompt));

  return items
    .map((item) => ({
      item,
      score: anchorOverlap(item, promptWords),
      reason: REASON_BY_SCOPE[item.scope],
    }))
    .sort(
      (left, right) =>
        SCOPE_RANK[left.item.scope] - SCOPE_RANK[right.item.scope] ||
        KIND_RANK[left.item.kind] - KIND_RANK[right.item.kind] ||
        right.score - left.score ||
        right.item.confidence - left.item.confidence ||
        Date.parse(right.item.createdAt) - Date.parse(left.item.createdAt) ||
        compareText(left.item.id, right.item.id),
    );
};

type ExclusionReason = ExcludedContextEntry["reason"];

/**
 * One package never mixes identities.
 *
 * This is not workspace membership authorization (that belongs to the workspace
 * layer); it only keeps shared and lane-private memory from another workspace,
 * session, or lane out of this prompt regardless of the injected policy.
 */
const sameIdentity = (item: MemoryItem, options: MemoryContextOptions): boolean => {
  switch (item.scope) {
    case "workspace_shared":
      return item.workspaceId === options.workspaceId;
    case "session_shared":
      return item.workspaceId === options.workspaceId && item.sessionId === options.sessionId;
    case "agent_private":
      return item.author.laneId === options.laneId;
    case "user_private":
    case "portable_user":
      return true;
  }
};

const scopeAllowed = (
  item: MemoryItem,
  options: MemoryContextOptions,
  policy: MemoryPolicy,
): boolean => {
  switch (item.scope) {
    case "user_private":
    case "portable_user":
      if (options.memoryPolicy.includeUserPrivate === false) return false;
      break;
    case "agent_private":
      if (options.memoryPolicy.includeAgentPrivate === false) return false;
      break;
    case "session_shared":
      if (options.memoryPolicy.includeSessionShared === false) return false;
      break;
    case "workspace_shared":
      break;
  }

  return sameIdentity(item, options) && policy.canRead(options.actor, item);
};

const exclusionFor = (
  item: MemoryItem,
  options: MemoryContextOptions,
  freshnessById: ReadonlyMap<string, FreshnessResult>,
  policy: MemoryPolicy,
): ExclusionReason | undefined => {
  switch (item.status) {
    case "rejected":
      return "rejected";
    case "archived":
      return "archived";
    case "superseded":
      return "superseded";
    case "stale":
    case "possibly_stale":
      return "stale";
    case "proposed":
      return "not_approved";
    case "approved":
    case "refreshed":
      break;
  }

  const result = freshnessById.get(item.id);
  // A memory with anchors and no freshness check is unproven, so it is stale.
  const isFresh = result === undefined ? item.anchors.length === 0 : result.state === "fresh";
  if (!isFresh) {
    return "stale";
  }

  return scopeAllowed(item, options, policy) ? undefined : "scope_denied";
};

export const selectMemoryForContext = (
  options: MemoryContextOptions,
): { included: readonly RankedMemoryEntry[]; excluded: readonly ExcludedContextEntry[] } => {
  const policy = options.memoryPolicy.scopePolicy ?? createDefaultMemoryPolicy();
  const maxItems = options.memoryPolicy.maxItems ?? MEMORY_PROMPT_MAX_ITEMS;
  const maxBytes = options.memoryPolicy.maxBytes ?? MEMORY_PROMPT_MAX_BYTES;
  const freshnessById = new Map(options.freshness.map((result) => [result.memoryId, result]));

  const eligible: MemoryItem[] = [];
  const excluded: ExcludedContextEntry[] = [];

  for (const item of options.memoryItems) {
    const reason = exclusionFor(item, options, freshnessById, policy);
    if (reason === undefined) {
      eligible.push(item);
    } else {
      excluded.push({ memoryId: item.id, reason });
    }
  }

  const included: RankedMemoryEntry[] = [];
  let approxBytes = 0;

  for (const entry of rankMemory(eligible, options)) {
    const entryBytes = approxMemoryBytes(entry.item.statement, manifestAnchors(entry.item.anchors));
    if (included.length >= maxItems || approxBytes + entryBytes > maxBytes) {
      excluded.push({ memoryId: entry.item.id, reason: "over_budget" });
      continue;
    }
    included.push(entry);
    approxBytes += entryBytes;
  }

  return { included, excluded };
};

const bound = (value: string): string =>
  Array.from(value).slice(0, SESSION_TEXT_MAX_LENGTH).join("");

const describeAnchor = (anchor: MemoryManifestEntry["anchors"][number]): string => {
  if (anchor.path === undefined) return anchor.kind;
  if (anchor.symbol === undefined) return `${anchor.kind} ${anchor.path}`;
  return `${anchor.kind} ${anchor.path}#${anchor.symbol}`;
};

const formatManifestLine = (entry: MemoryManifestEntry): string => {
  const anchors =
    entry.anchors.length === 0 ? "none" : entry.anchors.map(describeAnchor).join(", ");
  return `- ${entry.memoryId} [${entry.scope}/${entry.kind}] ${entry.statement} (anchors: ${anchors}; confidence: ${entry.confidence})`;
};

const sessionContextLines = (input: RenderMemoryPromptInput): readonly string[] => {
  const lines: string[] = [];
  if (input.sessionGoal !== undefined) {
    lines.push(`Session goal: ${bound(input.sessionGoal)}`);
  }
  if (input.planSummary !== undefined) {
    lines.push(`Plan summary: ${bound(input.planSummary)}`);
  }
  if (input.recoveryInstructions !== undefined && input.recoveryInstructions.length > 0) {
    lines.push("Recovery instructions:");
    for (const instruction of input.recoveryInstructions) {
      lines.push(`- ${instruction.label}: ${bound(instruction.instruction)}`);
    }
  }
  return lines;
};

type RenderMemoryPromptInput = {
  /** Accepted for parity with the composition API; the manifest is what renders. */
  instructions: readonly RankedMemoryEntry[];
  manifest: readonly MemoryManifestEntry[];
  sessionGoal?: string;
  planSummary?: string;
  recoveryInstructions?: readonly RecoveryInstruction[];
};

export const renderMemoryPrompt = (input: RenderMemoryPromptInput): string => {
  const manifestLines =
    input.manifest.length === 0 ? ["- none"] : input.manifest.map(formatManifestLine);
  const contextLines = sessionContextLines(input);
  const sessionLines = contextLines.length === 0 ? ["- none"] : contextLines;

  return [
    MEMORY_PROMPT_SECTIONS.operatingInstructions,
    MEMORY_PROMPT_SECTIONS.scopeAndAuthority,
    [MEMORY_PROMPT_SECTIONS.manifest, ...manifestLines].join("\n"),
    [MEMORY_PROMPT_SECTIONS.sessionContext, ...sessionLines].join("\n"),
    MEMORY_PROMPT_SECTIONS.proposalFormat,
    MEMORY_PROMPT_SECTIONS.privacy,
  ]
    .join("\n\n")
    .concat("\n");
};
```

## FILE: packages/context-core/src/manifest.ts
```ts
import type {
  ContextManifest,
  IndexHit,
  MemoryAnchor,
  MemoryItem,
  MemoryManifestEntry,
  MemorySourceKind,
} from "@codehaven/contracts";
import type { RankedMemoryEntry } from "./memory-context.ts";

export type ManifestAnchor = MemoryManifestEntry["anchors"][number];

/**
 * A manifest anchor names evidence; it never carries it.
 *
 * The commit id, test result, and session id are deliberately dropped: the
 * summary is the anchor kind plus the path or symbol it points at.
 */
const toManifestAnchor = (anchor: MemoryAnchor): ManifestAnchor => ({
  kind: anchor.kind,
  ...("path" in anchor ? { path: anchor.path } : {}),
  ...("symbol" in anchor ? { symbol: anchor.symbol } : {}),
  ...("contentHash" in anchor ? { contentHash: anchor.contentHash } : {}),
});

export const manifestAnchors = (anchors: readonly MemoryAnchor[]): MemoryManifestEntry["anchors"] =>
  anchors.map(toManifestAnchor);

// ponytail: character count stands in for bytes; switch to Buffer.byteLength if
// multibyte statements ever press against the prompt budget.
export const approxMemoryBytes = (
  statement: string,
  anchors: MemoryManifestEntry["anchors"],
): number => statement.length + JSON.stringify(anchors).length;

/**
 * The first source reference is the provenance a manifest shows.
 *
 * A settled memory always has one; the fallback keeps the function total for
 * callers that hand it an item the contract would reject.
 */
export const sourceKindOf = (item: MemoryItem): MemorySourceKind =>
  item.sourceRefs[0]?.kind ?? "agent_proposal";

export const buildMemoryManifest = (
  entries: readonly RankedMemoryEntry[],
): readonly MemoryManifestEntry[] =>
  entries.map(({ item, reason }) => {
    const anchors = manifestAnchors(item.anchors);
    return {
      memoryId: item.id,
      scope: item.scope,
      kind: item.kind,
      status: item.status,
      confidence: item.confidence,
      statement: item.statement,
      reason,
      sourceKind: sourceKindOf(item),
      anchors,
      approxBytes: approxMemoryBytes(item.statement, anchors),
    };
  });

export const buildContextManifest = (options: {
  localIndexHits: readonly IndexHit[];
  memoryIdsByPath: ReadonlyMap<string, readonly string[]>;
}): ContextManifest => ({
  // The contracts schema caps entries at 500.
  entries: options.localIndexHits.slice(0, 500).map((hit) => ({
    path: hit.path,
    startLine: hit.startLine,
    endLine: hit.endLine,
    contentHash: hit.contentHash,
    category: "index_hit",
    reason: "local_index_hit",
    memoryIds: [...(options.memoryIdsByPath.get(hit.path) ?? [])].slice(0, 50),
  })),
  approxBytes: options.localIndexHits.reduce((total, hit) => total + hit.excerpt.length, 0),
});
```

## FILE: packages/context-core/src/session-start.ts
```ts
// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so the prompt hash can use node:crypto.
/// <reference types="node" />
import { createHash } from "node:crypto";
import type {
  ContextManifest,
  ExcludedContextEntry,
  MemoryManifestEntry,
} from "@codehaven/contracts";
import { applyPreviewRemovals, buildContextPreview } from "./context-preview.ts";
import { buildContextManifest, buildMemoryManifest } from "./manifest.ts";
import {
  MEMORY_PROMPT_VERSION,
  type MemoryContextOptions,
  renderMemoryPrompt,
  selectMemoryForContext,
} from "./memory-context.ts";

export type AgentStartMemoryPackage = {
  promptVersion: typeof MEMORY_PROMPT_VERSION;
  renderedInstructions: string;
  approvedMemory: readonly MemoryManifestEntry[];
  contextManifest: ContextManifest;
  promptHash: string;
  excluded: readonly ExcludedContextEntry[];
};

const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

const memoryIdsByPathOf = (
  entries: readonly MemoryManifestEntry[],
): ReadonlyMap<string, readonly string[]> => {
  const byPath = new Map<string, Set<string>>();

  for (const entry of entries) {
    for (const anchor of entry.anchors) {
      if (anchor.path === undefined) continue;
      const ids = byPath.get(anchor.path);
      if (ids === undefined) {
        byPath.set(anchor.path, new Set([entry.memoryId]));
      } else {
        ids.add(entry.memoryId);
      }
    }
  }

  return new Map([...byPath].map(([path, ids]) => [path, [...ids]]));
};

/**
 * The agent-start package: what a fresh agent is told, and the hash of it.
 *
 * The rendered prompt is returned to the caller and hashed locally; this
 * package never logs it. Removals are applied to the preview first, so a
 * removed memory reaches neither the manifest nor the prompt.
 */
export const buildAgentStartMemoryPackage = (
  options: MemoryContextOptions & { removedMemoryIds?: readonly string[] },
): AgentStartMemoryPackage => {
  // ponytail: selection runs once here and once inside buildContextPreview; fold
  // the two if a workspace ever carries thousands of memory items.
  const { included } = selectMemoryForContext(options);
  const preview = applyPreviewRemovals(
    buildContextPreview(options),
    options.removedMemoryIds ?? [],
  );
  const keptIds = new Set(
    preview.entries.filter((entry) => !entry.removed).map((entry) => entry.memoryId),
  );
  const kept = included.filter((entry) => keptIds.has(entry.item.id));
  const approvedMemory = buildMemoryManifest(kept);
  const renderedInstructions = renderMemoryPrompt({
    instructions: kept,
    manifest: approvedMemory,
    ...(options.sessionGoal === undefined ? {} : { sessionGoal: options.sessionGoal }),
    ...(options.planSummary === undefined ? {} : { planSummary: options.planSummary }),
    ...(options.recoveryInstructions === undefined
      ? {}
      : { recoveryInstructions: options.recoveryInstructions }),
  });

  return {
    promptVersion: MEMORY_PROMPT_VERSION,
    renderedInstructions,
    approvedMemory,
    contextManifest: buildContextManifest({
      localIndexHits: options.localIndexHits,
      memoryIdsByPath: memoryIdsByPathOf(approvedMemory),
    }),
    promptHash: sha256(renderedInstructions),
    excluded: preview.excluded,
  };
};
```

## FILE: packages/context-core/src/context-preview.ts
```ts
import type {
  ExcludedContextEntry,
  MemoryKind,
  MemoryScope,
  MemorySourceKind,
  MemoryStatus,
} from "@codehaven/contracts";
import {
  approxMemoryBytes,
  type ManifestAnchor,
  manifestAnchors,
  sourceKindOf,
} from "./manifest.ts";
import {
  MEMORY_PROMPT_VERSION,
  type MemoryContextOptions,
  type RankedMemoryEntry,
  selectMemoryForContext,
} from "./memory-context.ts";

export type ContextPreviewEntry = {
  memoryId: string;
  scope: MemoryScope;
  kind: MemoryKind;
  status: MemoryStatus;
  confidence: number;
  statement: string;
  reason: string;
  anchors: readonly ManifestAnchor[];
  sourceKind: MemorySourceKind;
  approxBytes: number;
  removed: boolean;
};

export type ContextPreview = {
  promptVersion: string;
  entries: readonly ContextPreviewEntry[];
  excluded: readonly ExcludedContextEntry[];
  approxBytes: number;
};

const toPreviewEntry = (entry: RankedMemoryEntry): ContextPreviewEntry => {
  const anchors = manifestAnchors(entry.item.anchors);
  return {
    memoryId: entry.item.id,
    scope: entry.item.scope,
    kind: entry.item.kind,
    status: entry.item.status,
    confidence: entry.item.confidence,
    statement: entry.item.statement,
    reason: entry.reason,
    anchors,
    sourceKind: sourceKindOf(entry.item),
    approxBytes: approxMemoryBytes(entry.item.statement, anchors),
    removed: false,
  };
};

export const buildContextPreview = (options: MemoryContextOptions): ContextPreview => {
  const { included, excluded } = selectMemoryForContext(options);
  const entries = included.map(toPreviewEntry);

  return {
    promptVersion: MEMORY_PROMPT_VERSION,
    entries,
    excluded,
    approxBytes: entries.reduce((total, entry) => total + entry.approxBytes, 0),
  };
};

export const applyPreviewRemovals = (
  preview: ContextPreview,
  removedMemoryIds: readonly string[],
): ContextPreview => {
  const removed = new Set(removedMemoryIds);
  const entries = preview.entries.map((entry) =>
    removed.has(entry.memoryId) ? { ...entry, removed: true } : entry,
  );

  return {
    ...preview,
    entries,
    approxBytes: entries.reduce(
      (total, entry) => total + (entry.removed ? 0 : entry.approxBytes),
      0,
    ),
  };
};
```

## FILE: packages/context-core/test/memory-context.test.ts
```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  type LaneId,
  MEMORY_SCHEMA_VERSION,
  type MemoryActorRef,
  type MemoryAnchor,
  type MemoryId,
  type MemoryItem,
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
  memoryPolicy: {},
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

test("memory outside the actor scope is excluded with reason scope_denied", () => {
  const { selection } = renderFor({
    memoryItems: [
      item({
        scope: "user_private",
        author: { actorId: OTHER_USER_ID, kind: "user", ownerUserId: OTHER_USER_ID },
      }),
    ],
    freshness: [freshness(MEMORY_ID)],
  });

  assert.deepEqual(selection.excluded, [{ memoryId: MEMORY_ID, reason: "scope_denied" }]);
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
    memoryPolicy: { includeUserPrivate: false },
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
    memoryPolicy: { maxItems: 1 },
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
    memoryPolicy: { maxBytes: 50 },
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
```

## FILE: packages/context-core/test/session-start.test.ts
```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  type IndexHit,
  type LaneId,
  MEMORY_SCHEMA_VERSION,
  type MemoryActorRef,
  type MemoryId,
  type MemoryItem,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import type { FreshnessResult, FreshnessState } from "@codehaven/memory-core";
import { applyPreviewRemovals, buildContextPreview } from "../src/context-preview.ts";
import { MEMORY_PROMPT_VERSION, type MemoryContextOptions } from "../src/memory-context.ts";
import { buildAgentStartMemoryPackage } from "../src/session-start.ts";

const USER_ID = "11111111-1111-4111-8111-111111111111" as UserId;
const WORKSPACE_ID = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const SESSION_ID = "55555555-5555-4555-8555-555555555555" as SessionId;
const LANE_ID = "66666666-6666-4666-8666-666666666666" as LaneId;
const MEMORY_ID = "77777777-7777-4777-8777-777777777777" as MemoryId;
const OTHER_MEMORY_ID = "88888888-8888-4888-8888-888888888888" as MemoryId;

const TIMESTAMP = "2026-10-22T09:00:00.000Z";
const CHECKED_AT = "2026-10-22T12:00:00.000Z";
const CONTENT_HASH = "a".repeat(64);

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
  memoryPolicy: {},
  memoryItems: [],
  freshness: [],
  localIndexHits: [],
  ...overrides,
});

const twoMemories = (overrides: Partial<MemoryContextOptions> = {}): MemoryContextOptions =>
  options({
    memoryItems: [item(), item({ id: OTHER_MEMORY_ID, kind: "decision" })],
    freshness: [freshness(MEMORY_ID), freshness(OTHER_MEMORY_ID)],
    ...overrides,
  });

test("the session start package renders a prompt and a hash", () => {
  const memoryPackage = buildAgentStartMemoryPackage(twoMemories());

  assert.equal(memoryPackage.promptVersion, MEMORY_PROMPT_VERSION);
  assert.match(memoryPackage.promptHash, /^[0-9a-f]{64}$/);
  assert.ok(memoryPackage.renderedInstructions.includes("CODEHAVEN MEMORY OPERATING INSTRUCTIONS"));
  assert.deepEqual(
    memoryPackage.approvedMemory.map((entry) => entry.memoryId),
    [OTHER_MEMORY_ID, MEMORY_ID],
  );
});

test("the prompt hash changes when the approved memory changes", () => {
  const first = buildAgentStartMemoryPackage(
    options({ memoryItems: [item()], freshness: [freshness(MEMORY_ID)] }),
  );
  const second = buildAgentStartMemoryPackage(
    options({
      memoryItems: [item({ statement: "A different approved statement." })],
      freshness: [freshness(MEMORY_ID)],
    }),
  );

  assert.notEqual(first.promptHash, second.promptHash);
});

test("the prompt hash is stable for the same input", () => {
  const built = twoMemories();

  assert.equal(
    buildAgentStartMemoryPackage(built).promptHash,
    buildAgentStartMemoryPackage(built).promptHash,
  );
});

test("the package reports the excluded entries with reasons", () => {
  const memoryPackage = buildAgentStartMemoryPackage(
    options({
      memoryItems: [item(), item({ id: OTHER_MEMORY_ID, status: "proposed" })],
      freshness: [freshness(MEMORY_ID), freshness(OTHER_MEMORY_ID)],
    }),
  );

  assert.deepEqual(memoryPackage.excluded, [{ memoryId: OTHER_MEMORY_ID, reason: "not_approved" }]);
});

test("removing a preview entry removes it from the final package", () => {
  const built = twoMemories();
  const preview = buildContextPreview(built);
  const removed = [OTHER_MEMORY_ID];
  const trimmed = applyPreviewRemovals(preview, removed);
  const memoryPackage = buildAgentStartMemoryPackage({ ...built, removedMemoryIds: removed });

  assert.deepEqual(
    memoryPackage.approvedMemory.map((entry) => entry.memoryId),
    [MEMORY_ID],
  );
  assert.equal(memoryPackage.renderedInstructions.includes(OTHER_MEMORY_ID), false);
  assert.equal(trimmed.entries.find((entry) => entry.memoryId === OTHER_MEMORY_ID)?.removed, true);
});

test("removing a preview entry does not change the other entries", () => {
  const preview = buildContextPreview(twoMemories());
  const trimmed = applyPreviewRemovals(preview, [OTHER_MEMORY_ID]);
  const before = preview.entries.find((entry) => entry.memoryId === MEMORY_ID);
  const after = trimmed.entries.find((entry) => entry.memoryId === MEMORY_ID);

  assert.deepEqual(after, before);
  assert.equal(
    preview.entries.every((entry) => !entry.removed),
    true,
  );
});

test("the context manifest lists the local index hits", () => {
  const path = "packages/context-core/src/memory-context.ts";
  const hit: IndexHit = {
    id: "hit-1",
    path,
    startLine: 1,
    endLine: 10,
    contentHash: CONTENT_HASH,
    reason: "exact_path",
    excerpt: "bounded excerpt",
  };
  const memoryPackage = buildAgentStartMemoryPackage(
    options({
      memoryItems: [item({ anchors: [{ kind: "file", path, contentHash: CONTENT_HASH }] })],
      freshness: [freshness(MEMORY_ID)],
      localIndexHits: [hit],
    }),
  );

  assert.deepEqual(memoryPackage.contextManifest, {
    entries: [
      {
        path,
        startLine: 1,
        endLine: 10,
        contentHash: CONTENT_HASH,
        category: "index_hit",
        reason: "local_index_hit",
        memoryIds: [MEMORY_ID],
      },
    ],
    approxBytes: hit.excerpt.length,
  });
});

test("the session goal and recovery instructions reach the prompt", () => {
  const built = twoMemories({
    userPrompt: "finish the agent-start package",
    sessionGoal: "Ship the memory prompt package.",
    planSummary: "Compose selection, manifest, preview, and prompt.",
    recoveryInstructions: [{ label: "resume", instruction: "Read the handoff before editing." }],
  });
  const memoryPackage = buildAgentStartMemoryPackage(built);

  assert.equal(
    memoryPackage.renderedInstructions.includes("finish the agent-start package"),
    false,
  );
  assert.ok(memoryPackage.renderedInstructions.includes("Ship the memory prompt package."));
  assert.ok(
    memoryPackage.renderedInstructions.includes(
      "Compose selection, manifest, preview, and prompt.",
    ),
  );
  assert.ok(memoryPackage.renderedInstructions.includes("Read the handoff before editing."));
});

test("the prompt never contains a private transcript", () => {
  const hit: IndexHit = {
    id: "hit-1",
    path: "packages/context-core/src/session-start.ts",
    startLine: 1,
    endLine: 5,
    contentHash: CONTENT_HASH,
    reason: "fts",
    excerpt: "RAW TRANSCRIPT EXCERPT",
  };
  const memoryPackage = buildAgentStartMemoryPackage(
    options({
      memoryItems: [
        item({
          sourceRefs: [
            { kind: "session_event", refId: "PRIVATE_TRANSCRIPT_LINE", capturedAt: TIMESTAMP },
          ],
        }),
      ],
      freshness: [freshness(MEMORY_ID)],
      localIndexHits: [hit],
    }),
  );

  assert.equal(memoryPackage.renderedInstructions.includes("RAW TRANSCRIPT EXCERPT"), false);
  assert.equal(memoryPackage.renderedInstructions.includes("PRIVATE_TRANSCRIPT_LINE"), false);
});
```

