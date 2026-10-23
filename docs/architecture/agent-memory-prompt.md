# Agent memory prompt — `memory-operating-v1`

The prompt is one string produced by `renderMemoryPrompt` in
`packages/context-core/src/memory-context.ts`. Its prose is a single frozen constant
(`MEMORY_PROMPT_SECTIONS`) so wording changes are a deliberate, test-visible edit. The version
identifier is `MEMORY_PROMPT_VERSION = "memory-operating-v1"` and it is stamped inside the first
section, on the returned package (`promptVersion`), and on the context preview.

Budgets: `MEMORY_PROMPT_MAX_ITEMS = 50` and `MEMORY_PROMPT_MAX_BYTES = 32_000`. Byte figures are a
character count (`approxMemoryBytes`), a documented approximation in
`packages/context-core/src/manifest.ts`. Session goal, plan summary, and recovery instructions are
each truncated to 1000 characters (`SESSION_TEXT_MAX_LENGTH`), proven by
`packages/context-core/test/memory-context.test.ts` ("an over-length session goal is truncated to
1000 characters").

## The six sections, in render order

Sections are joined with a blank line and the result ends with one newline.

````text
CODEHAVEN MEMORY OPERATING INSTRUCTIONS
Version: memory-operating-v1
- Memory is evidence and coordination context, not unquestionable authority. Check it against the current checkout before relying on it.
- Only approved, non-stale memory is used by default. Memory withheld from this prompt is listed as excluded with a reason.
- File, symbol, and commit anchors are verified against the current checkout before being relied on. An anchor is a pointer to evidence, never a substitute for reading the file.
- When memory conflicts with current evidence, report the conflict and propose the memory as superseding or competing. Never erase or silently rewrite memory.
- A bounded proposal may be made for a durable decision, constraint, lesson, handoff, or preference. Never propose memory for routine activity.
- Credentials, tokens, environment values, private transcript text, raw shell output, and unapproved source contents never appear in a proposal.
- A proposal is not shared truth until an authorized human or workspace policy approves it.
- Cite the memory ids and anchors you relied on at the end of the work.

MEMORY SCOPE AND AUTHORITY
- The five scopes are agent_private, user_private, session_shared, workspace_shared, and portable_user.
- Agent private memory is readable only by the agent lane that wrote it; user private and portable user memory only by its owner; session shared memory by its session; workspace shared memory by its workspace.
- You may propose memory, but you may not approve, reject, confirm staleness, supersede, or archive shared memory. Those decisions belong to an authorized human or to workspace policy.

APPROVED MEMORY MANIFEST
- <memoryId> [<scope>/<kind>] <statement> (anchors: <kind> <path>#<symbol>, …; confidence: <0..1>)
- none

CURRENT SESSION AND RECOVERY CONTEXT
Session goal: <sessionGoal>
Plan summary: <planSummary>
Recovery instructions:
- <label>: <instruction>
- none

MEMORY PROPOSAL FORMAT
Use this fallback envelope when you propose memory:
<codehaven-memory-proposal version="1">
{"scope": "...", "kind": "...", "statement": "...", "claims": [], "anchors": [], "confidence": 0.0, "futureValue": "..."}
</codehaven-memory-proposal>
Fields: scope, kind, statement, claims, anchors, confidence, futureValue.
Keep a proposal evidence-shaped: a bounded statement, typed claims, and anchors. Propose it; do not approve it.

PRIVACY AND NON-DISCLOSURE RULES
- Raw prompts, transcripts, shell output, credentials, tokens, environment values, and unapproved source never travel into memory or into a proposal.
- A memory statement is the only free-text channel and is screened for credentials before it is stored.
- A manifest carries ids, scopes, kinds, statements, anchor paths or symbols, and confidence only, never file contents.
- Do not reproduce withheld memory beyond its id and reason code.
````

The placeholder lines above are the only dynamic parts. The manifest section renders `- none` when
nothing is approved, and each present entry is exactly:

```text
- ${memoryId} [${scope}/${kind}] ${statement} (anchors: ${anchors}; confidence: ${confidence})
```

with anchors rendered as `kind`, `kind path`, or `kind path#symbol`, or `none`. The session section
renders `- none` when there is no goal, plan summary, or recovery instruction; otherwise it prints
whichever lines exist, in the order goal, plan summary, retrieval. Proof that the six headings exist
for an empty memory set: `packages/context-core/test/memory-context.test.ts` ("an empty memory set
still yields the six prompt sections"). Proof that anchors carry no file contents: the same file,
"the rendered prompt lists anchors without file contents".

## What may reach the prompt

Selection runs before rendering (`selectMemoryForContext`):

- included only when status is `approved` or `refreshed` **and** freshness is `fresh` **and** the
  scope + actor policy allows it; the item must also belong to the same workspace, session, or lane
  as the request (`sameIdentity`).
- every other item is recorded in `excluded` with one of `not_approved`, `stale`, `rejected`,
  `archived`, `superseded`, `scope_denied`, `over_budget` (contract enum in
  `packages/contracts/src/memory.ts`).
- the ordered budget pass includes by rank and marks anything past 50 items or 32 000 approximate
  bytes `over_budget`; it does not silently drop entries. Proof:
  `packages/context-core/test/memory-context.test.ts` ("the item cap excludes the lowest ranked
  entry with reason over_budget", "the byte cap excludes the lowest ranked entry with reason
  over_budget").

Ranking is a total order: scope (`workspace_shared`, `session_shared`, `user_private`,
`agent_private`, `portable_user`), then kind (`constraint`, `decision`, `fact`, `handoff`, `lesson`,
`preference`, `episode`), then prompt anchor-word overlap, confidence, `createdAt` descending, then
memory id ascending.

## Session-start package — `packages/context-core/src/session-start.ts`

`buildAgentStartMemoryPackage` returns `promptVersion`, `renderedInstructions`, `approvedMemory`,
`contextManifest`, `promptHash` (sha256 of the rendered prompt), and `excluded`. A user removal
(`removedMemoryIds`) is applied to the preview first, so a removed memory reaches neither the
manifest nor the prompt; `promptHash` changes when it does. Proof:
`packages/context-core/test/session-start.test.ts` ("removing a preview entry removes it from the
final package", "the prompt hash changes when the approved memory changes"). The prompt text is
returned to the caller and hashed locally; nothing in this package logs it.

## Capability rules

Two boolean fields, both defaulting to `false` for manifests written before the fabric
(`packages/contracts/src/capabilities.ts`):

- `memoryContext` — the adapter can deliver the start package through a supported session-start
  input. When false, delivery must be a visible first-turn context message or be reported
  unavailable; it must never claim hidden system-level delivery.
- `structuredMemoryProposals` — the adapter can return a typed proposal without parsing ordinary
  transcript text. When false, the surface offers manual "Propose selected memory"; transcript
  parsing is never treated as authoritative.

Proof of the defaults: `packages/contracts/test/capabilities.test.ts` ("a capability set without the
memory fields parses with both disabled"). Delivery modes themselves (`structured`,
`visible-first-turn`, `unavailable`) belong to deferred T6, which needs CP5 `packages/agent-core`.

## Fallback proposal envelope

Adapters that can preserve bounded structured output but cannot emit a native event use the
envelope above verbatim: `<codehaven-memory-proposal version="1">`, a JSON object, and the closing
tag. The fields named in the prompt are `scope`, `kind`, `statement`, `claims`, `anchors`,
`confidence`, `futureValue`. The envelope is a rendering of the same rules as
`memoryProposalSchema` (`packages/contracts/src/memory.ts`), which is what validates the parsed
proposal; the envelope itself grants no approval.
