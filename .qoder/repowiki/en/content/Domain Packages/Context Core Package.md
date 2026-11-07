# Context Core Package

<cite>
**Referenced Files in This Document **
- [index.ts](file://packages/context-core/src/index.ts)
- [manifest.ts](file://packages/context-core/src/manifest.ts)
- [memory-context.ts](file://packages/context-core/src/memory-context.ts)
- [context-preview.ts](file://packages/context-core/src/context-preview.ts)
- [session-start.ts](file://packages/context-core/src/session-start.ts)
- [package.json](file://packages/context-core/package.json)
- [memory-context.test.ts](file://packages/context-core/test/memory-context.test.ts)
- [context-preview.test.ts](file://packages/context-core/test/context-preview.test.ts)
- [local-context.test.ts](file://packages/context-core/test/local-context.test.ts)
- [session-start.test.ts](file://packages/context-core/test/session-start.test.ts)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)
7. [Performance Considerations](#performance-considerations)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Conclusion](#conclusion)
10. [Appendices](#appendices)

## Introduction
The context core package is the intelligent selection and preview layer for Codehaven’s agent context system. It answers three questions before work begins:

1. Which approved memory should be shown to the agent?
2. Which local index hits are relevant enough to attach as source pointers?
3. How can a person review, remove, or confirm those choices before they become part of the final prompt and manifest?

It separates **what the agent is told** (approved memory plus operating instructions) from **where the code was found** (a local index manifest), while keeping file excerpts visible only in the local preview. The package exports both a fresh session builder and a server-package merger so that server-side policy and client-side indexing can coexist safely.

## Project Structure
The package is small and layered by responsibility rather than by feature folder:

| File | Responsibility |
| --- | --- |
| `src/index.ts` | Public API surface; re-exports preview, manifest, memory selection, and session builders. |
| `src/manifest.ts` | Manifest construction helpers: anchors, byte estimates, memory-to-manifest mapping, and the context manifest schema. |
| `src/memory-context.ts` | Memory filtering, identity checks, freshness gating, ranking, budgeting, and prompt rendering. |
| `src/context-preview.ts` | Preview model and user removals; also builds a preview directly from a server package. |
| `src/session-start.ts` | Final agent-start package builder and server-package merger. |
| `test/*.ts` | Unit tests covering selection, preview, attachment, exclusion reasons, idempotency, and privacy guarantees. |

```mermaid
graph TB
  Index["Public API<br/>index.ts"] --> Manifest["Manifest helpers<br/>manifest.ts"]
  Index --> Memory["Memory selection & prompt<br/>memory-context.ts"]
  Index --> Preview["Preview model & removals<br/>context-preview.ts"]
  Index --> Session["Session builder & merge<br/>session-start.ts"]
  Session --> Memory
  Session --> Manifest
  Session --> Preview
```

**Diagram sources**
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)

**Section sources**
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)
- [package.json:1-14](file://packages/context-core/package.json#L1-L14)

## Core Components
The package has five public-facing responsibilities:

| Area | Key Exports | Purpose |
| --- | --- | --- |
| Memory selection | `rankMemory`, `selectMemoryForContext`, `renderMemoryPrompt` | Filter, rank, and render approved memory into an agent prompt. |
| Manifest building | `buildMemoryManifest`, `buildContextManifest` | Produce durable manifests for memory entries and local index hits. |
| Preview model | `buildContextPreview`, `applyPreviewRemovals`, `previewFromPackage` | Prepare human-readable context with excerpts and removal marks. |
| Session packaging | `buildAgentStartMemoryPackage`, `attachLocalContext` | Build the final agent-start payload and merge server + local context. |
| Types | `RankedMemoryEntry`, `MemoryContextOptions`, `AgentStartMemoryPackage`, `ContextPreview`, etc. | Stable contracts between caller, preview, manifest, and session layers. |

**Section sources**
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)
- [memory-context.ts:1-120](file://packages/context-core/src/memory-context.ts#L1-L120)
- [context-preview.ts:1-60](file://packages/context-core/src/context-preview.ts#L1-L60)
- [session-start.ts:1-40](file://packages/context-core/src/session-start.ts#L1-L40)

## Architecture Overview
The context pipeline has two main flows:

1. **Fresh session flow**: raw memory items → selection → preview → final agent-start package.
2. **Server-package flow**: backend builds approved memory and prompt hash → client attaches local index hits → client builds its own preview.

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant Selection as "selectMemoryForContext"
    participant Preview as "buildContextPreview"
    participant Manifest as "buildMemoryManifest / buildContextManifest"
    participant Session as "buildAgentStartMemoryPackage"
    participant Merge as "attachLocalContext"

    Caller->>Selection: "Filter, identity-check, freshness-gate, rank, budget"
    Selection-->>Caller: "Included + excluded memory"
    Caller->>Preview: "Build preview with local index hits"
    Preview-->>Caller: "Preview with excerpts and removal flags"
    Caller->>Session: "Apply removed ids, render prompt, build manifests"
    Session->>Manifest: "Map memory and index hits"
    Session-->>Caller: "AgentStartMemoryPackage"
    Caller->>Merge: "Attach local hits to server package"
    Merge-->>Caller: "Merged package with unchanged prompt hash"
```

**Diagram sources**
- [memory-context.ts:240-380](file://packages/context-core/src/memory-context.ts#L240-L380)
- [context-preview.ts:80-201](file://packages/context-core/src/context-preview.ts#L80-L201)
- [session-start.ts:40-170](file://packages/context-core/src/session-start.ts#L40-L170)

## Detailed Component Analysis

### Memory Context Selection Algorithm
`selectMemoryForContext` is the gatekeeper for memory entering the agent prompt. It does not simply return all approved items; it applies ordered constraints:

1. **Status gating**: rejected, archived, superseded, stale, possibly stale, and proposed items are excluded with explicit reasons.
2. **Anchor freshness**: memories with anchors must be fresh; memories without anchors are treated as unanchored facts.
3. **Identity check**: workspace-shared memory must belong to the same workspace, session-shared memory to the same workspace and session, and lane-private memory to the same lane.
4. **Policy check**: the injected `MemoryPolicy` decides whether the current actor may read each scope.
5. **Ranking**: eligible items are ranked by scope precedence, kind precedence, anchor overlap with the user prompt, confidence, recency, and id.
6. **Budget enforcement**: at most `maxItems` entries and approximately `maxBytes` bytes are accepted; excess items are recorded as excluded with reason `over_budget`.

```mermaid
flowchart TD
  Start(["Select memory"]) --> Status["Check status"]
  Status --> Freshness{"Has anchors?"}
  Freshness -->|Yes| FreshCheck["Verify freshness result"]
  Freshness -->|No| Identity["Check identity"]
  FreshCheck --> Identity
  Identity --> Policy["Check scope policy"]
  Policy --> Eligible["Add to eligible set"]
  Eligible --> Rank["Rank eligible items"]
  Rank --> Budget{"Within item and byte budget?"}
  Budget -->|Yes| Include["Include"]
  Budget -->|No| Exclude["Exclude as over_budget"]
  Include --> End(["Return included + excluded"])
  Exclude --> End
```

**Diagram sources**
- [memory-context.ts:201-340](file://packages/context-core/src/memory-context.ts#L201-L340)

#### Relevance and Priority Scoring
Relevance is intentionally conservative:

| Signal | Role |
| --- | --- |
| Anchor overlap | Counts how many anchor texts share words with the user prompt. |
| Scope precedence | Workspace shared comes before session shared, then private scopes. |
| Kind precedence | Constraints outrank decisions, facts, handoffs, lessons, preferences, and episodes. |
| Confidence | Higher-confidence items rank above lower-confidence ones. |
| Recency | Newer items rank above older ones. |
| Id tiebreak | Guarantees deterministic ordering when everything else ties. |

The relevance score itself is only used within this comparator chain; freshness gates inclusion rather than ranking. This avoids accidentally promoting stale but highly overlapping memory.

**Section sources**
- [memory-context.ts:20-80](file://packages/context-core/src/memory-context.ts#L20-L80)
- [memory-context.ts:120-240](file://packages/context-core/src/memory-context.ts#L120-L240)
- [memory-context.ts:240-340](file://packages/context-core/src/memory-context.ts#L240-L340)

### Preview Model
The preview is the human-facing preparation layer. Its contract is deliberately split:

| Field Group | Meaning |
| --- | --- |
| `entries` | Approved memory entries, including scope, kind, status, confidence, statement, reason, anchors, source kind, and byte estimate. |
| `indexHits` | Local index hits with path, line range, content hash, reason, excerpt, and byte estimate. |
| `excluded` | Server-provided exclusions such as rejected, archived, stale, not approved, or scope denied. |
| `approxBytes` | Approximate memory byte count. |
| `indexApproxBytes` | Separate approximate index byte count. |

The preview is the only artifact allowed to carry file excerpts. The prompt and manifest carry metadata and pointers, not unreviewed source text.

```mermaid
classDiagram
  class ContextPreview {
    +string promptVersion
    +ContextPreviewEntry[] entries
    +ContextPreviewHit[] indexHits
    +ExcludedContextEntry[] excluded
    +number approxBytes
    +number indexApproxBytes
  }

  class ContextPreviewEntry {
    +string memoryId
    +string scope
    +string kind
    +string status
    +number confidence
    +string statement
    +string reason
    +ManifestAnchor[] anchors
    +string sourceKind
    +number approxBytes
    +boolean removed
  }

  class ContextPreviewHit {
    +string id
    +string path
    +number startLine
    +number endLine
    +string reason
    +string contentHash
    +string excerpt
    +number approxBytes
    +boolean removed
  }

  ContextPreview --> ContextPreviewEntry : "contains"
  ContextPreview --> ContextPreviewHit : "contains"
```

**Diagram sources**
- [context-preview.ts:12-60](file://packages/context-core/src/context-preview.ts#L12-L60)

#### Removal Strategy
`applyPreviewRemovals` does not delete rows. It marks them `removed` and recalculates byte totals without their contribution. This preserves auditability: a person can see what they removed and why.

**Section sources**
- [context-preview.ts:12-60](file://packages/context-core/src/context-preview.ts#L12-L60)
- [context-preview.ts:120-201](file://packages/context-core/src/context-preview.ts#L120-L201)

### Local Merge Strategy
The local merge strategy exists because the server owns memory policy and projection while the client owns the local checkout and index.

Key rules:

- The server builds the prompt, approved memory manifest, and prompt hash.
- The client attaches local index hits to the context manifest.
- The client does **not** rebuild the prompt or recompute the prompt hash.
- Duplicate hits are ignored using a composite key of path, start line, and end line.
- Removed hit ids are skipped.
- The merged manifest stays capped at 500 entries.
- Approximate bytes are additive across server and local contributions.

```mermaid
flowchart TD
  Start(["Attach local context"]) --> Removed["Build removed-hit set"]
  Removed --> Present["Build present-manifest-key set"]
  Present --> Filter["Filter local hits by removed and duplicate"]
  Filter --> AnyAdded{"Any added hits?"}
  AnyAdded -->|No| ReturnOriginal["Return original server package"]
  AnyAdded -->|Yes| BuildLocal["Build local context manifest"]
  BuildLocal --> Append["Append to server manifest entries"]
  Append --> Cap["Cap at 500 entries"]
  Cap --> SumBytes["Sum server and local approx bytes"]
  SumBytes --> ReturnMerged["Return merged package"]
```

**Diagram sources**
- [session-start.ts:110-170](file://packages/context-core/src/session-start.ts#L110-L170)

**Section sources**
- [session-start.ts:40-170](file://packages/context-core/src/session-start.ts#L40-L170)
- [local-context.test.ts:1-214](file://packages/context-core/test/local-context.test.ts#L1-L214)

### Manifest Construction
Two kinds of manifest are produced:

| Manifest | Builder | Content |
| --- | --- | --- |
| Memory manifest | `buildMemoryManifest` | One entry per selected memory item: id, scope, kind, status, confidence, statement, reason, source kind, anchors, and approximate bytes. |
| Context manifest | `buildContextManifest` | Up to 500 local index hits with path, line range, content hash, category, reason, linked memory ids, and total approximate bytes. |

Anchors in the memory manifest drop commit identifiers, test results, and session identifiers; they keep only the evidence pointer: kind, optional path, optional symbol, and optional content hash.

**Section sources**
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)

### Prompt Rendering
`renderMemoryPrompt` produces a fixed-format instruction block containing:

- Operating instructions.
- Scope and authority rules.
- Approved memory manifest.
- Current session and recovery context.
- Memory proposal format.
- Privacy and non-disclosure rules.

Session-level inputs such as session goal, plan summary, and recovery instructions are bounded to prevent oversized prompts. The rendered output is hashed locally to produce `promptHash`.

**Section sources**
- [memory-context.ts:80-120](file://packages/context-core/src/memory-context.ts#L80-L120)
- [memory-context.ts:340-380](file://packages/context-core/src/memory-context.ts#L340-L380)
- [session-start.ts:40-110](file://packages/context-core/src/session-start.ts#L40-L110)

## Dependency Analysis
The package depends on external contracts and memory domain types but keeps its runtime dependencies minimal:

```mermaid
graph LR
  ContextCore["@codehaven/context-core"] --> Contracts["@codehaven/contracts"]
  ContextCore --> MemoryCore["@codehaven/memory-core"]
  ContextCore --> Manifest["manifest.ts"]
  ContextCore --> Memory["memory-context.ts"]
  ContextCore --> Preview["context-preview.ts"]
  ContextCore --> Session["session-start.ts"]
```

**Diagram sources**
- [package.json:1-14](file://packages/context-core/package.json#L1-L14)
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)

### Coupling Notes
- `session-start.ts` depends on both `context-preview.ts` and `manifest.ts`.
- `context-preview.ts` depends on `manifest.ts` and `memory-context.ts`.
- `memory-context.ts` depends on `manifest.ts`.
- Tests import helpers from sibling modules but do not introduce runtime coupling.

**Section sources**
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)
- [session-start.ts:1-40](file://packages/context-core/src/session-start.ts#L1-L40)
- [context-preview.ts:1-40](file://packages/context-core/src/context-preview.ts#L1-L40)
- [memory-context.ts:1-20](file://packages/context-core/src/memory-context.ts#L1-L20)

## Performance Considerations
The package is designed for large codebases and large memory sets through several bounded operations:

| Optimization | Behavior |
| --- | --- |
| Fixed prompt version | Avoids drift between generated prompts and stored hashes. |
| Item budget | Default maximum of 50 memory items. |
| Byte budget | Default maximum of approximately 32 KB of memory content. |
| Index manifest cap | Context manifest entries are sliced to 500. |
| Bounded session context | Session goal, plan summary, and recovery instructions are limited to 1,000 characters. |
| Deterministic sort | Ranking uses a full comparator chain so repeated runs produce stable order. |
| Idempotent merge | Attaching the same local hits twice does not duplicate entries. |
| Map-based lookups | Freshness and presence checks use maps and sets for near-constant-time lookup. |
| Early rejection | Status, freshness, identity, and policy checks run before ranking. |

For very large memory collections, the implementation notes recommend considering folding the selection call used by both preview and session package if workspaces grow beyond thousands of items.

**Section sources**
- [memory-context.ts:10-20](file://packages/context-core/src/memory-context.ts#L10-L20)
- [memory-context.ts:240-340](file://packages/context-core/src/memory-context.ts#L240-L340)
- [manifest.ts:40-79](file://packages/context-core/src/manifest.ts#L40-L79)
- [session-start.ts:80-110](file://packages/context-core/src/session-start.ts#L80-L110)

## Troubleshooting Guide

### Common Issues and Diagnoses

| Symptom | Likely Cause | Resolution |
| --- | --- | --- |
| No memory appears in the agent prompt | All items were excluded by status, freshness, identity, policy, or budget. | Inspect `excluded` entries and their reasons. |
| A preview shows different memory than the agent receives | Client preview was built from raw items instead of the server package. | Use `previewFromPackage` for server-built packages. |
| Source excerpts appear in logs or manifests | Local index excerpts were accidentally included in the prompt or manifest. | Verify usage of `buildContextManifest` and avoid copying excerpts outside the preview. |
| Removing an item does not remove it from the prompt | Removal ids were not passed to `buildAgentStartMemoryPackage`. | Pass `removedMemoryIds` and `removedHitIds` from the preview state. |
| Merging local hits duplicates entries | The same path-range combination was attached more than once. | Rely on `attachLocalContext`; it deduplicates by composite key. |
| Prompt hash changes unexpectedly | The approved memory or rendered instructions changed. | Compare `approvedMemory` and `renderedInstructions`; the hash is derived from rendered instructions. |
| Private memory leaks across lanes or sessions | Identity fields were omitted or policy was misconfigured. | Ensure workspace, session, and lane values are correct and `scopePolicy` denies unauthorized reads. |

**Section sources**
- [context-preview.test.ts:1-181](file://packages/context-core/test/context-preview.test.ts#L1-L181)
- [local-context.test.ts:1-214](file://packages/context-core/test/local-context.test.ts#L1-L214)
- [session-start.test.ts:1-256](file://packages/context-core/test/session-start.test.ts#L1-L256)

## Conclusion
The context core package implements a careful separation of concerns:

- **Memory** is selected by policy, identity, freshness, and relevance, then rendered as a bounded, auditable prompt.
- **Local index hits** inform where code was found without becoming authoritative prompt text.
- **The preview** is the only place file excerpts live, giving humans a safe inspection surface.
- **The server-client boundary** is preserved by letting the server build approved memory and the client attach local index context.
- **Determinism, budgets, and exclusion reasons** make the behavior predictable, debuggable, and safe for large codebases.

## Appendices

### Example: Selecting Memory from Raw Items
Use `selectMemoryForContext` when you have raw memory items, freshness results, and a `MemoryPolicy`:

- Provide workspace, session, lane, actor, and user prompt.
- Provide `memoryItems`, `freshness`, and `localIndexHits`.
- Provide a required `scopePolicy`.
- Read `included` for the ranked memory and `excluded` for reasons.

This is primarily useful for local preview generation or testing. Production agents receive the final package from `buildAgentStartMemoryPackage`.

**Section sources**
- [memory-context.ts:100-160](file://packages/context-core/src/memory-context.ts#L100-L160)
- [memory-context.ts:240-340](file://packages/context-core/src/memory-context.ts#L240-L340)
- [memory-context.test.ts:1-200](file://packages/context-core/test/memory-context.test.ts#L1-L200)

### Example: Building a Fresh Agent-Start Package
Use `buildAgentStartMemoryPackage` when assembling context for a new agent invocation:

- Call `selectMemoryForContext` internally.
- Apply user removals via `removedMemoryIds` and `removedHitIds`.
- Render the memory prompt.
- Build memory and context manifests.
- Hash the rendered instructions.

**Section sources**
- [session-start.ts:40-110](file://packages/context-core/src/session-start.ts#L40-L110)
- [session-start.test.ts:1-256](file://packages/context-core/test/session-start.test.ts#L1-L256)

### Example: Previewing Context Before Offering It
Use `buildContextPreview` for local assembly or `previewFromPackage` for server-backed previews:

- `buildContextPreview` selects memory and includes local index excerpts.
- `previewFromPackage` reads approved memory from the server package and adds local index hits.
- Always apply removals with `applyPreviewRemovals` before showing the final view.

**Section sources**
- [context-preview.ts:60-201](file://packages/context-core/src/context-preview.ts#L60-L201)
- [context-preview.test.ts:1-181](file://packages/context-core/test/context-preview.test.ts#L1-L181)

### Example: Merging Server and Local Context
Use `attachLocalContext` when the backend already built the approved memory and prompt hash:

- Pass the server package and local index hits.
- Optionally pass `removedHitIds`.
- Keep `renderedInstructions` and `promptHash` unchanged.
- Attach only missing, non-removed local hits.

**Section sources**
- [session-start.ts:110-170](file://packages/context-core/src/session-start.ts#L110-L170)
- [local-context.test.ts:1-214](file://packages/context-core/test/local-context.test.ts#L1-L214)

### Custom Context Providers
The package exposes providers through input objects rather than plugin callbacks:

| Provider | Interface | Notes |
| --- | --- | --- |
| Memory provider | `MemoryContextOptions.memoryItems` | Supplies raw memory records. |
| Freshness provider | `MemoryContextOptions.freshness` | Supplies freshness results per memory id. |
| Policy provider | `MemoryContextOptions.memoryPolicy.scopePolicy` | Decides who may propose, approve, archive, and read memory. |
| Index provider | `MemoryContextOptions.localIndexHits` | Supplies local search hits with excerpts. |
| User intent provider | `userPrompt`, `sessionGoal`, `planSummary`, `recoveryInstructions` | Shapes relevance and session context. |

Customization points are input-shaped, which keeps the package pure and testable. Authorization logic belongs in the collaboration-domain policy implementation referenced by `MemoryPolicy`.

**Section sources**
- [memory-context.ts:100-160](file://packages/context-core/src/memory-context.ts#L100-L160)
- [memory-context.test.ts:1-120](file://packages/context-core/test/memory-context.test.ts#L1-L120)