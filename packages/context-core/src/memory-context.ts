import type {
  ExcludedContextEntry,
  IndexHit,
  LaneId,
  MemoryActorRef,
  MemoryItem,
  MemoryKind,
  MemoryManifestEntry,
  MemoryPolicy,
  MemoryScope,
  SessionId,
  WorkspaceId,
} from "@codehaven/contracts";
import type { FreshnessResult } from "@codehaven/memory-core";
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
  /**
   * Who may read what. REQUIRED.
   *
   * It used to be optional, falling back to a role-blind default that approved
   * anything — so a caller that said nothing got every memory item in the
   * workspace. The requirement is the fix: there is no longer a way to reach
   * the selection path without stating the rule, and the runtime fallback
   * (below) denies rather than permits.
   *
   * The production implementation is `createRoleMemoryPolicy` from
   * `@codehaven/collaboration-domain`.
   */
  scopePolicy: MemoryPolicy;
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
      // Deliberately unconditional: a private memory has no workspace, session
      // or lane to match against, so ADDRESSING cannot exclude it. Whether this
      // caller owns it is an AUTHORIZATION question, and the scope policy
      // answers it. Until that policy was required, the permissive default was
      // the only thing making this case work — which is why the requirement
      // matters and why this comment exists.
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

/**
 * What a caller gets when it supplies no policy: nothing.
 *
 * The type already requires `scopePolicy`, so this is only reachable from
 * JavaScript or from a caller that spread an object it did not build. It denies
 * for the same reason the policies in the database fail closed: the difference
 * between "no opinion" and "permitted" is the difference between a gate and a
 * comment.
 */
const DENY_ALL: MemoryPolicy = {
  canRead: () => false,
  canPropose: () => false,
  canApprove: () => false,
  canArchive: () => false,
};

export const selectMemoryForContext = (
  options: MemoryContextOptions,
): { included: readonly RankedMemoryEntry[]; excluded: readonly ExcludedContextEntry[] } => {
  const policy = options.memoryPolicy.scopePolicy ?? DENY_ALL;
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
