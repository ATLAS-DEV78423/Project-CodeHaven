import type { ExcludedContextEntry, IndexHit, LaneId, MemoryActorRef, MemoryItem, MemoryManifestEntry, SessionId, WorkspaceId } from "@codehaven/contracts";
import { type FreshnessResult, type MemoryPolicy } from "@codehaven/memory-core";
export declare const MEMORY_PROMPT_VERSION = "memory-operating-v1";
export declare const MEMORY_PROMPT_MAX_ITEMS = 50;
export declare const MEMORY_PROMPT_MAX_BYTES = 32000;
/**
 * The fixed prompt prose.
 *
 * The wording is a contract: it says memory is evidence, not authority, and it
 * fixes what may be proposed and what may never travel into memory. Keep it in
 * one constant so a test can pin the behavior an agent is told to follow.
 */
export declare const MEMORY_PROMPT_SECTIONS: {
    readonly operatingInstructions: "CODEHAVEN MEMORY OPERATING INSTRUCTIONS\nVersion: memory-operating-v1\n- Memory is evidence and coordination context, not unquestionable authority. Check it against the current checkout before relying on it.\n- Only approved, non-stale memory is used by default. Memory withheld from this prompt is listed as excluded with a reason.\n- File, symbol, and commit anchors are verified against the current checkout before being relied on. An anchor is a pointer to evidence, never a substitute for reading the file.\n- When memory conflicts with current evidence, report the conflict and propose the memory as superseding or competing. Never erase or silently rewrite memory.\n- A bounded proposal may be made for a durable decision, constraint, lesson, handoff, or preference. Never propose memory for routine activity.\n- Credentials, tokens, environment values, private transcript text, raw shell output, and unapproved source contents never appear in a proposal.\n- A proposal is not shared truth until an authorized human or workspace policy approves it.\n- Cite the memory ids and anchors you relied on at the end of the work.";
    readonly scopeAndAuthority: "MEMORY SCOPE AND AUTHORITY\n- The five scopes are agent_private, user_private, session_shared, workspace_shared, and portable_user.\n- Agent private memory is readable only by the agent lane that wrote it; user private and portable user memory only by its owner; session shared memory by its session; workspace shared memory by its workspace.\n- You may propose memory, but you may not approve, reject, confirm staleness, supersede, or archive shared memory. Those decisions belong to an authorized human or to workspace policy.";
    readonly manifest: "APPROVED MEMORY MANIFEST";
    readonly sessionContext: "CURRENT SESSION AND RECOVERY CONTEXT";
    readonly proposalFormat: "MEMORY PROPOSAL FORMAT\nUse this fallback envelope when you propose memory:\n<codehaven-memory-proposal version=\"1\">\n{\"scope\": \"...\", \"kind\": \"...\", \"statement\": \"...\", \"claims\": [], \"anchors\": [], \"confidence\": 0.0, \"futureValue\": \"...\"}\n</codehaven-memory-proposal>\nFields: scope, kind, statement, claims, anchors, confidence, futureValue.\nKeep a proposal evidence-shaped: a bounded statement, typed claims, and anchors. Propose it; do not approve it.";
    readonly privacy: "PRIVACY AND NON-DISCLOSURE RULES\n- Raw prompts, transcripts, shell output, credentials, tokens, environment values, and unapproved source never travel into memory or into a proposal.\n- A memory statement is the only free-text channel and is screened for credentials before it is stored.\n- A manifest carries ids, scopes, kinds, statements, anchor paths or symbols, and confidence only, never file contents.\n- Do not reproduce withheld memory beyond its id and reason code.";
};
export type MemoryContextPolicy = {
    includeUserPrivate?: boolean;
    includeAgentPrivate?: boolean;
    includeSessionShared?: boolean;
    maxItems?: number;
    maxBytes?: number;
    scopePolicy?: MemoryPolicy;
};
export type RecoveryInstruction = {
    label: string;
    instruction: string;
};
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
export type RankedMemoryEntry = {
    item: MemoryItem;
    score: number;
    reason: string;
};
/**
 * Rank memory by the pinned comparator chain.
 *
 * `score` is the anchor overlap with the user prompt: it is the only relevance
 * signal available locally. The order itself is the comparator below, so equal
 * inputs always produce the same order. `freshness` is accepted for parity with
 * selection; freshness gates inclusion rather than ranking.
 */
export declare const rankMemory: (items: readonly MemoryItem[], options: {
    freshness: readonly FreshnessResult[];
    userPrompt: string;
}) => readonly RankedMemoryEntry[];
export declare const selectMemoryForContext: (options: MemoryContextOptions) => {
    included: readonly RankedMemoryEntry[];
    excluded: readonly ExcludedContextEntry[];
};
type RenderMemoryPromptInput = {
    /** Accepted for parity with the composition API; the manifest is what renders. */
    instructions: readonly RankedMemoryEntry[];
    manifest: readonly MemoryManifestEntry[];
    sessionGoal?: string;
    planSummary?: string;
    recoveryInstructions?: readonly RecoveryInstruction[];
};
export declare const renderMemoryPrompt: (input: RenderMemoryPromptInput) => string;
export {};
//# sourceMappingURL=memory-context.d.ts.map