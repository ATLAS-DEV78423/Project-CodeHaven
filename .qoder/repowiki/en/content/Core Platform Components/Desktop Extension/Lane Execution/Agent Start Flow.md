# Agent Start Flow

<cite>
**Referenced Files in This Document**
- [agent-start.ts](file://apps/desktop-extension/src/session/agent-start.ts)
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [context-preview.ts](file://packages/context-core/src/context-preview.ts)
- [session-start.ts](file://packages/context-core/src/session-start.ts)
- [freshness.ts](file://packages/memory-core/src/freshness.ts)
- [workspace-state.ts](file://packages/memory-core/src/workspace-state.ts)
- [memory-threat-model.md](file://docs/architecture/memory-threat-model.md)
- [agent-start.test.ts](file://apps/desktop-extension/test/agent-start.test.ts)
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

## Introduction
The agent start flow prepares the context and memory that a lane execution receives before it begins. It is a client-side orchestration step: it asks the server for the approved memory, resolves anchor freshness against the local checkout, asks the server to start the agent with that freshness, searches the local index for relevant source hits, merges those hits into the server-built package, and returns both the merged package and a human-readable preview.

The design intentionally avoids two unsafe or incorrect patterns:
- It never rebuilds the prompt package locally, because the server owns the memory projection, policy, approved items, and prompt hash.
- It never sends sensitive source excerpts across the network; only the preview on this machine contains code text.

Instead, it performs a merge. The server builds the reviewed prompt package. The client adds local index hits to the manifest and shows both halves in the preview.

## Project Structure
The agent start flow crosses three packages and one desktop session module:

| Layer | File | Responsibility |
|---|---|---|
| Desktop session | `apps/desktop-extension/src/session/agent-start.ts` | Orchestrates API calls, freshness resolution, local index search, merging, and failure classification. |
| API boundary | `apps/desktop-extension/src/session/api-client.ts` | Defines the typed HTTP client contract, failure kinds, and request/response shapes. |
| Context model | `packages/context-core/src/context-preview.ts` | Builds the human-readable preview and converts the server package into preview entries. |
| Package model | `packages/context-core/src/session-start.ts` | Builds and merges the agent-start memory package. |
| Freshness domain | `packages/memory-core/src/freshness.ts` | Purely evaluates whether anchors still match the local workspace. |
| Workspace observation | `packages/memory-core/src/workspace-state.ts` | Observes Git state and file hashes without leaking content outside the machine. |
| Threat model | `docs/architecture/memory-threat-model.md` | Documents why sensitive data stays local and how stale decisions are prevented. |

```mermaid
graph TB
    Caller["Caller"] --> AgentStart["Agent start flow<br/>apps/desktop-extension/src/session/agent-start.ts"]
    AgentStart --> ApiClient["API client<br/>apps/desktop-extension/src/session/api-client.ts"]
    AgentStart --> Freshness["Anchor resolver<br/>packages/memory-core/src/freshness.ts"]
    AgentStart --> LocalWorkspace["Local workspace state<br/>packages/memory-core/src/workspace-state.ts"]
    AgentStart --> Index["Local index"]
    AgentStart --> Preview["Context preview<br/>packages/context-core/src/context-preview.ts"]
    AgentStart --> Package["Agent-start package<br/>packages/context-core/src/session-start.ts"]
```

**Diagram sources**
- [agent-start.ts:1-218](file://apps/desktop-extension/src/session/agent-start.ts#L1-L218)
- [api-client.ts:1-852](file://apps/desktop-extension/src/session/api-client.ts#L1-L852)
- [freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)
- [workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)
- [context-preview.ts:1-200](file://packages/context-core/src/context-preview.ts#L1-L200)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)

**Section sources**
- [agent-start.ts:1-218](file://apps/desktop-extension/src/session/agent-start.ts#L1-L218)
- [api-client.ts:1-852](file://apps/desktop-extension/src/session/api-client.ts#L1-L852)
- [context-preview.ts:1-200](file://packages/context-core/src/context-preview.ts#L1-L200)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)
- [workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)

## Core Components
This section documents the types and responsibilities most directly used by callers integrating the flow.

### AgentStartFlowOptions
`AgentStartFlowOptions` is the input object for the flow. It separates network inputs from local state:

| Option | Meaning |
|---|---|
| `client` | The authenticated API client used to fetch memory and start the agent. |
| `accessToken` | Short-lived bearer token sent with each API call. |
| `workspaceId` | Identifies the workspace whose memory is requested. |
| `sessionId` | Identifies the conversation driving this lane. |
| `laneId` | Identifies the lane being started. |
| `userPrompt` | The exact user prompt used to search the local index; summaries are not used. |
| `sessionGoal` | Optional higher-level goal passed through to the agent-start request. |
| `workspace` | Observed local checkout state used for anchor freshness. |
| `index` | Already open local index exposing `hitsFor(prompt)`. |
| `removedMemoryIds` | Memory IDs the person removed from the preview. |
| `removedHitIds` | Hit IDs the person removed from the preview. |
| `now` | Injectable clock used to timestamp freshness checks. |

The option shape enforces separation between the credential path (`client`, `accessToken`) and the local checkout path (`workspace`, `index`).

### Failure Kinds
The flow classifies failures as fixed domain kinds rather than throwing exceptions:

| Kind | When it applies | Example caller interpretation |
|---|---|---|
| `refused` | Authorization or identity problems such as unauthorized, forbidden, or missing resources. | Ask the caller to sign in or select a workspace. |
| `unavailable` | Network or service problems such as unavailable or rate-limited responses. | Retry later or show an availability warning. |
| `malformed` | A response could not be parsed according to the expected schema. | Treat the server response as invalid and avoid retrying blindly. |

These kinds come from mapping the API client's broader `ApiFailureKind` values to the smaller vocabulary the surface layer should display.

### Success Result
On success, the result carries four values:

| Field | Meaning |
|---|---|
| `ok: true` | Indicates success. |
| `preview` | Human-readable `ContextPreview` containing server-approved memory rows and local index hit rows. |
| `package` | The merged `AgentStartMemoryPackage` that would be told to the agent. |
| `droppedHits` | Count of local index hits excluded by the index budget but still available in the preview. |

### Error Result
On failure, the result carries:

| Field | Meaning |
|---|---|
| `ok: false` | Indicates failure. |
| `kind` | One of `refused`, `unavailable`, or `malformed`. |
| `message` | A safe, caller-facing sentence from the API client. |

No secret, prompt, path, token, or excerpt is placed into the error message.

**Section sources**
- [agent-start.ts:29-120](file://apps/desktop-extension/src/session/agent-start.ts#L29-L120)
- [api-client.ts:100-220](file://apps/desktop-extension/src/session/api-client.ts#L100-L220)

## Architecture Overview
The agent start flow runs in this order:

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant Flow as "runAgentStart"
    participant Client as "ApiClient"
    participant Server as "Server"
    participant Resolver as "Anchor resolver"
    participant Workspace as "LocalWorkspaceState"
    participant Index as "Local index"
    participant Preview as "Context preview"

    Caller->>Flow: Call with options
    Flow->>Client: GET workspace memory
    Client->>Server: Request memories
    Server-->>Client: Memory rows
    Client-->>Flow: Parsed list or failure
    alt Failure
        Flow-->>Caller: Refused, unavailable, or malformed
    else Parse failure
        Flow-->>Caller: Malformed
    else Success
        Flow->>Resolver: Resolve freshness for all memories
        Resolver->>Workspace: Read hashes, commits, changed paths
        Workspace-->>Resolver: Observed state facts
        Flow->>Client: Start agent with freshness
        Client->>Server: Agent start request
        Server-->>Client: Approved memory package
        Client-->>Flow: Merged package or failure
        alt Failure
            Flow-->>Caller: Classified failure
        else Success
            Flow->>Index: Search by user prompt
            Index-->>Flow: Hits and dropped count
            Flow->>Preview: Attach hits and build preview
            Preview-->>Flow: Context preview
            Flow-->>Caller: Success with preview and package
        end
    end
```

**Diagram sources**
- [agent-start.ts:120-218](file://apps/desktop-extension/src/session/agent-start.ts#L120-L218)
- [api-client.ts:100-220](file://apps/desktop-extension/src/session/api-client.ts#L100-L220)
- [freshness.ts:120-200](file://packages/memory-core/src/freshness.ts#L120-L200)
- [workspace-state.ts:120-200](file://packages/memory-core/src/workspace-state.ts#L120-L200)
- [context-preview.ts:120-200](file://packages/context-core/src/context-preview.ts#L120-L200)
- [session-start.ts:90-170](file://packages/context-core/src/session-start.ts#L90-L170)

The critical invariant is that the preview and the agent package stay aligned: the same server-selected memory, the same exclusions, and the same local hits are used for both.

## Detailed Component Analysis

### Agent Start Flow Orchestration
The `runAgentStart` function is the entry point. Its lifecycle is:

1. Build the workspace-scoped memory endpoint path.
2. Fetch memories from the server using `client.get`.
3. Parse server rows into validated `MemoryItem` objects using the shared schema and workspace ID.
4. If parsing fails, return a `malformed` failure.
5. Create an anchor resolver with an injectable clock.
6. Resolve freshness for every memory against `LocalWorkspaceState`.
7. Start the agent with the workspace, session, lane, prompt, optional session goal, optional removed memory IDs, and freshness results.
8. If the API call fails, classify the failure.
9. Search the local index with the raw `userPrompt`.
10. Attach local hits to the server package using `attachLocalContext`.
11. Build the preview from the merged package and local hits.
12. Return success with the preview, merged package, and dropped hit count.

```mermaid
flowchart TD
    Start(["runAgentStart"]) --> Fetch["Fetch memories from server"]
    Fetch --> Parse{"Parse OK?"}
    Parse -->|No| Malformed["Return malformed"]
    Parse -->|Yes| Freshness["Resolve anchor freshness"]
    Freshness --> AgentStart["Call agentStart on server"]
    AgentStart --> Started{"Agent start OK?"}
    Started -->|No| Classify["Classify API failure"]
    Started -->|Yes| IndexSearch["Search local index with user prompt"]
    IndexSearch --> Merge["Attach local hits to package"]
    Merge --> BuildPreview["Build preview from merged package"]
    BuildPreview --> Success["Return success"]
    Classify --> End(["Exit"])
    Malformed --> End
    Success --> End
```

**Diagram sources**
- [agent-start.ts:120-218](file://apps/desktop-extension/src/session/agent-start.ts#L120-L218)

**Section sources**
- [agent-start.ts:120-218](file://apps/desktop-extension/src/session/agent-start.ts#L120-L218)

### Context Preview Construction
The preview has two independent halves:

| Half | Source | Content |
|---|---|---|
| Memory half | Server-built `AgentStartMemoryPackage` | Scope, kind, status, confidence, statement, reason, anchors, byte estimate, removal mark. |
| Index half | Local `IndexHit[]` | Path, line range, reason, content hash, excerpt, byte estimate, removal mark. |

`buildContextPreview` selects memory items and local hits when building from raw inputs. `previewFromPackage` reads the already-selected memory from the server package and attaches local hits. This distinction prevents the preview from disagreeing with the package given to the agent.

A key security property is that the index excerpt appears only in `ContextPreviewHit.excerpt`. That value reaches the preview and stops there; it does not enter the prompt package.

**Section sources**
- [context-preview.ts:1-200](file://packages/context-core/src/context-preview.ts#L1-L200)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)

### Freshness Resolution Against Local Checkout
Freshness is the client's contribution to the memory fabric. The server has no checkout, so only this machine can determine whether an anchor still points at what the memory was written about.

`createAnchorResolver` consumes `LocalWorkspaceState`, which exposes:

| Field | Purpose |
|---|---|
| `headCommit` | Current commit used for commit anchors. |
| `baseCommit` | Optional upstream merge base used to distinguish unknown drift from possible drift. |
| `fileHashes` | SHA-256 hashes for tracked files. |
| `symbolHashes` | Optional symbol hashes; absence means symbols cannot be checked. |
| `changedPaths` | Paths changed since the base commit. |

The resolver produces `FreshnessResult` objects with states:

| State | Meaning |
|---|---|
| `fresh` | Anchor matches observed state. |
| `possibly_stale` | Something changed, but proof is incomplete. |
| `stale` | Anchor clearly no longer matches. |
| `unresolvable` | Cannot check this anchor. |

Each result includes machine-readable reasons such as `file_hash_changed`, `file_missing`, `symbol_changed`, `symbol_missing`, `commit_mismatch`, `changed_path_overlap`, `index_unavailable`, and `no_anchors`.

The resolver is pure over the supplied workspace state. It opens no filesystem, runs no Git command, and writes nothing.

```mermaid
classDiagram
    class AnchorResolver {
        +resolve(item, workspace) FreshnessResult
        +resolveMany(items, workspace) FreshnessResult[]
    }

    class LocalWorkspaceState {
        +string headCommit
        +string baseCommit
        +ReadonlyMap~string,string~ fileHashes
        +ReadonlyMap~string,string~ symbolHashes
        +readonly string[] changedPaths
    }

    class FreshnessResult {
        +string memoryId
        +string state
        +readonly string[] reasons
        +string checkedAt
        +string observedCommit
    }

    class MemoryItem {
        +string id
        +MemoryAnchor[] anchors
    }

    AnchorResolver --> LocalWorkspaceState : "reads"
    AnchorResolver --> MemoryItem : "evaluates"
    AnchorResolver --> FreshnessResult : "produces"
```

**Diagram sources**
- [freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)

**Section sources**
- [freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)

### Local Workspace State Observation
`collectLocalWorkspaceState` observes a Git worktree and returns either:

- `{ ok: true, state: LocalWorkspaceState }`
- `{ ok: false, reason: WorkspaceStateFailureReason }`

Failure reasons include:

| Reason | Meaning |
|---|---|
| `git_unavailable` | The Git binary could not be spawned. |
| `not_a_repository` | The root is not a Git repository. |
| `no_commits` | HEAD exists but is unborn. |

The implementation:

- Runs Git commands directly without a shell.
- Reads tracked file contents through streams to compute SHA-256 hashes.
- Parses porcelain output for changed paths.
- Resolves symlinks within the worktree root and refuses paths escaping the root.
- Does not leak file content outside the process; only hashes and metadata are returned.

Because this producer computes hashes for tracked files, its cost is proportional to the worktree size. For a first slice, this is acceptable, but it is a known performance characteristic.

**Section sources**
- [workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)

### Security Model
The security model rests on three boundaries:

1. **Network boundary**: The API client sends credentials and structured requests, but never sends prompts, transcripts, paths, or source excerpts in logs or error messages.
2. **Machine boundary**: Sensitive source excerpts live only in the local context preview and never cross the network.
3. **Process boundary**: Workspace observation reads hashes and Git metadata without sending source code to the server or bridge.

The threat model documents that memory statements are constrained by schema validation and screening, that anchors point to checked-out evidence rather than embedding it, and that freshness prevents stale decisions from silently reaching a new agent.

```mermaid
graph TB
    Subgraph["This machine"] --> Preview["Context preview<br/>contains excerpts"]
    Subgraph --> Workspace["Workspace observer<br/>hashes and Git state"]
    Subgraph --> Resolver["Freshness resolver<br/>pure evaluation"]
    Boundary["Network boundary"]
    Server["Server"]
    Preview -. "never leaves machine" .-> Boundary
    Workspace -. "hashes only" .-> Boundary
    Resolver -. "metadata only" .-> Boundary
    Boundary --> Server
```

**Diagram sources**
- [memory-threat-model.md:1-158](file://docs/architecture/memory-threat-model.md#L1-L158)
- [agent-start.ts:1-60](file://apps/desktop-extension/src/session/agent-start.ts#L1-L60)
- [api-client.ts:1-80](file://apps/desktop-extension/src/session/api-client.ts#L1-L80)

**Section sources**
- [memory-threat-model.md:1-158](file://docs/architecture/memory-threat-model.md#L1-L158)
- [agent-start.ts:1-60](file://apps/desktop-extension/src/session/agent-start.ts#L1-L60)
- [api-client.ts:1-80](file://apps/desktop-extension/src/session/api-client.ts#L1-L80)

### Why This Is a Merge, Not a Rebuild
Rebuilding would require the client to own the memory projection, policy, approved items, and prompt hash. It does not. Rebuilding also risks showing a preview that disagrees with the actual package sent to the agent.

Merging preserves these guarantees:

- The server's prompt instructions and hash remain untouched.
- Only the manifest gains local index hits.
- Idempotency is preserved: attaching the same hits twice does not duplicate them.
- The preview reads the same server-selected memory and the same local hits.

```mermaid
flowchart TD
    ServerPackage["Server package<br/>prompt + approved memory"] --> Merge["attachLocalContext"]
    LocalHits["Local index hits"] --> Merge
    Merge --> MergedPackage["Merged package<br/>same prompt, extended manifest"]
    MergedPackage --> Preview["previewFromPackage"]
```

**Diagram sources**
- [session-start.ts:90-170](file://packages/context-core/src/session-start.ts#L90-L170)
- [context-preview.ts:120-200](file://packages/context-core/src/context-preview.ts#L120-L200)

**Section sources**
- [session-start.ts:90-170](file://packages/context-core/src/session-start.ts#L90-L170)
- [context-preview.ts:120-200](file://packages/context-core/src/context-preview.ts#L120-L200)

## Dependency Analysis
The flow depends on several layers, each with a narrow responsibility:

```mermaid
graph LR
    AgentStart["agent-start.ts"] --> ApiClient["api-client.ts"]
    AgentStart --> Freshness["freshness.ts"]
    AgentStart --> SessionStart["session-start.ts"]
    AgentStart --> ContextPreview["context-preview.ts"]
    Freshness --> WorkspaceState["workspace-state.ts"]
    SessionStart --> Contracts["@codehaven/contracts"]
    ContextPreview --> Contracts
```

**Diagram sources**
- [agent-start.ts:1-218](file://apps/desktop-extension/src/session/agent-start.ts#L1-L218)
- [api-client.ts:1-852](file://apps/desktop-extension/src/session/api-client.ts#L1-L852)
- [freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)
- [workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [context-preview.ts:1-200](file://packages/context-core/src/context-preview.ts#L1-L200)

Key dependency observations:

- `agent-start.ts` is the composition point but does not implement freshness, preview rendering, or Git observation.
- `freshness.ts` has no I/O dependency; it is testable with any `LocalWorkspaceState`.
- `workspace-state.ts` owns Git and filesystem access.
- `context-preview.ts` owns presentation-friendly conversion and exclusion marking.
- `session-start.ts` owns the agent-start package contract and idempotent merge logic.

**Section sources**
- [agent-start.ts:1-218](file://apps/desktop-extension/src/session/agent-start.ts#L1-L218)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [context-preview.ts:1-200](file://packages/context-core/src/context-preview.ts#L1-L200)
- [freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)
- [workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)

## Performance Considerations
- **Memory listing**: One authenticated GET per agent start. No retry or caching is implemented here; retry policy belongs to the credential owner.
- **Parsing**: All server memory rows are validated against the shared schema. Invalid rows short-circuit to `malformed` rather than partially loading memory.
- **Freshness**: Anchor resolution is linear in the number of anchors per memory. The resolver itself is pure and cheap; the expensive part is constructing `LocalWorkspaceState`.
- **Workspace observation**: Hashing every tracked file is O(worktree). This is acceptable for a first slice but may need optimization if worktrees grow significantly.
- **Index search**: The local index decides relevance and budget independently. `droppedHits` reports hits excluded by the index budget but still visible in the preview.
- **Merge**: Attaching local hits is idempotent and bounded by the manifest entry cap.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Handling `refused` Failures
Use this when the API client reports `unauthorized`, `forbidden`, or `not_found`.

Recommended handling:
- Do not retry immediately.
- Prompt the caller to reauthenticate or select a valid workspace.
- Avoid logging the access token, path, or full request.
- Surface a stable message mapped from the API failure kind.

Example pattern:

```typescript
const result = await runAgentStart(options);
if (!result.ok && result.kind === "refused") {
  // Ask caller to authenticate or select a workspace
}
```

**Section sources**
- [agent-start.ts:80-120](file://apps/desktop-extension/src/session/agent-start.ts#L80-L120)
- [api-client.ts:100-220](file://apps/desktop-extension/src/session/api-client.ts#L100-L220)

### Handling `unavailable` Failures
Use this when the API client reports `unavailable` or `rate_limited`.

Recommended handling:
- Treat the server as temporarily unreachable.
- Use backoff-aware retry if owned by the caller.
- Show an availability notice rather than treating it as a credential problem.

Example pattern:

```typescript
const result = await runAgentStart(options);
if (!result.ok && result.kind === "unavailable") {
  // Retry with backoff or inform the user
}
```

**Section sources**
- [agent-start.ts:80-120](file://apps/desktop-extension/src/session/agent-start.ts#L80-L120)
- [api-client.ts:100-220](file://apps/desktop-extension/src/session/api-client.ts#L100-L220)

### Handling `malformed` Failures
Use this when the server returns a response that cannot be parsed as expected.

Recommended handling:
- Do not retry blindly.
- Report the response as malformed.
- Capture non-sensitive diagnostics through a separate telemetry channel.
- Avoid assuming partial memory data is usable.

Example pattern:

```typescript
const result = await runAgentStart(options);
if (!result.ok && result.kind === "malformed") {
  // Report invalid server response
}
```

**Section sources**
- [agent-start.ts:60-120](file://apps/desktop-extension/src/session/agent-start.ts#L60-L120)

### Working With `LocalWorkspaceState`
When constructing workspace state for tests or integration:

- Provide `headCommit` even when anchors do not use commits.
- Populate `fileHashes` with SHA-256 hashes matching the checkout.
- Include `changedPaths` for paths modified relative to the base commit.
- Leave `symbolHashes` absent when symbols cannot be checked; the resolver will report `symbol_missing`.
- Do not populate hashes with source content.

Example pattern:

```typescript
const workspace: LocalWorkspaceState = {
  headCommit: "observed-head-commit",
  fileHashes: new Map([["src/file.ts", "sha256-of-current-content"]]),
  changedPaths: ["src/file.ts"],
};
```

**Section sources**
- [freshness.ts:1-120](file://packages/memory-core/src/freshness.ts#L1-L120)
- [workspace-state.ts:120-200](file://packages/memory-core/src/workspace-state.ts#L120-L200)

### Integrating With the API Client
The flow expects an `ApiClient` implementing the typed contract. Key integration points:

- Use `client.get` to fetch workspace memory.
- Use `client.agentStart` to start the agent with freshness and optional removals.
- Pass the same `removedMemoryIds` to both the preview and the agent-start request so the prompt and preview agree.
- Never pass excerpts, tokens, or prompts through error logging.

Example pattern:

```typescript
const result = await runAgentStart({
  client,
  accessToken,
  workspaceId,
  sessionId,
  laneId,
  userPrompt,
  sessionGoal,
  workspace,
  index,
  removedMemoryIds,
  removedHitIds,
});
```

**Section sources**
- [agent-start.ts:29-120](file://apps/desktop-extension/src/session/agent-start.ts#L29-L120)
- [api-client.ts:100-220](file://apps/desktop-extension/src/session/api-client.ts#L100-L220)

## Conclusion
The agent start flow is a carefully scoped integration point. It combines server-owned memory with local-only index evidence without crossing security boundaries. It resolves freshness purely against observed workspace state, classifies failures into a small stable vocabulary, and returns both a human-readable preview and the merged package that the agent would receive.

Its most important design choices are:

- The backend builds the prompt; the client merges local hits into the manifest.
- Source excerpts never leave the machine.
- Freshness is computed locally because only the checkout can validate anchors.
- Failures are typed kinds, not thrown exceptions.
- The preview and the agent package are derived from the same server-selected memory and the same local hits.

[No sources needed since this section summarizes without analyzing specific files]