# Session Context Package

<cite>
**Referenced Files in This Document**
- [context-package.ts](file://packages/collaboration-domain/src/context-package.ts)
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [coordination.ts](file://packages/contracts/src/coordination.ts)
- [index.ts](file://packages/contracts/src/index.ts)
- [context-package.test.ts](file://packages/collaboration-domain/test/context-package.test.ts)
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
The Session Context package defines the bounded shared plan every lane receives when it joins a session. It is intentionally narrow: lanes get their identity, the session goal, the base commit, the resource model, and an approved memory manifest. The package does not carry statement text, prompts, transcripts, or credentials. Its validation order makes rejection predictable, and its `resourceKinds` field is derived from the contracts enum so schema changes propagate automatically.

This slice is a fixture boundary. Real memory items, statement content, freshness, and provenance belong to later waves; the context only carries opaque references and hashes that identify them without leaking sensitive content across trust boundaries.

## Project Structure
The package lives inside the collaboration domain and depends on two contract layers:

- **Contracts**: Lane identifiers, session identifiers, workspace identifiers, memory scopes, and the canonical coordination resource kind enum.
- **Session domain**: The `SessionRecord`, its creation/validation rules, and the `GOAL_MAX_LENGTH` bound reused by context construction.

```mermaid
graph TB
  Contracts["contracts<br/>LaneId, SessionId, WorkspaceId,<br/>MemoryScope, CoordinationResourceKind"] --> Context["context-package<br/>buildSessionContext, SessionContext"]
  Session["collaboration-domain session<br/>SessionRecord, GOAL_MAX_LENGTH"] --> Context
  Context --> Lanes["Every lane in one session"]
```

**Diagram sources**
- [context-package.ts:1-123](file://packages/collaboration-domain/src/context-package.ts#L1-L123)
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)

**Section sources**
- [context-package.ts:1-123](file://packages/collaboration-domain/src/context-package.ts#L1-L123)
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)

## Core Components
The package exposes three public types and one builder:

| Symbol | Purpose |
|---|---|
| `MemoryManifestItem` | One approved memory reference with exactly `memoryId`, `scope`, and `contentHash`. |
| `SessionContext` | The bounded shared plan published to each lane. |
| `buildSessionContext` | Ordered validator and factory for `SessionContext`. |
| `SessionContextResult` | Either `{ status: "ok", value }` or `{ status: "rejected", code }`. |

`SessionContext` fields:

| Field | Meaning | Source |
|---|---|---|
| `workspaceId` | The workspace this session belongs to. | Input session |
| `sessionId` | The session identifier. | Input session |
| `laneId` | The lane receiving this context copy. | Builder input |
| `goal` | The bounded shared summary. | Input session |
| `baseCommit` | The single starting revision both lanes use. | Input session |
| `resourceKinds` | Every coordination resource kind supported by the protocol. | Contracts enum |
| `memoryManifest` | Approved opaque memory references and hashes. | Optional input, defaults to empty array |

`MemoryManifestItem` shape:

| Field | Type | Constraint |
|---|---|---|
| `memoryId` | String | Lowercase code matching `[a-z0-9][a-z0-9._:-]*`, at most 128 characters. |
| `scope` | Enum member | Must be a valid `MemoryScope` from contracts. |
| `contentHash` | String | Exactly 64 lowercase hexadecimal characters. |

The item has no `statement`, `text`, `prompt`, `transcript`, or credential fields. A fourth field causes strict rejection.

**Section sources**
- [context-package.ts:17-123](file://packages/collaboration-domain/src/context-package.ts#L17-L123)
- [context-package.test.ts:1-120](file://packages/collaboration-domain/test/context-package.test.ts#L1-L120)

## Architecture Overview
`buildSessionContext` is the single entry point that turns a session record, a lane identity, and an optional manifest into a publishable context. It performs ordered validation before constructing the result.

```mermaid
flowchart TD
  Start(["buildSessionContext(input)"]) --> ValidateLane["Validate laneId against contracts schema"]
  ValidateLane -->|Invalid| RejectLane["Return rejected('invalid-lane')"]
  ValidateLane --> ReadGoal["Read goal from session.record"]
  ReadGoal --> ValidateGoal["Check goal is string, non-empty, within GOAL_MAX_LENGTH"]
  ValidateGoal -->|Invalid| RejectGoal["Return rejected('invalid-goal')"]
  ValidateGoal --> LoadManifest["Load memoryManifest or default []"]
  LoadManifest --> ValidateArray["Verify manifest is an array"]
  ValidateArray -->|Not array| RejectManifest["Return rejected('invalid-manifest')"]
  ValidateArray --> ValidateItems["Validate each MemoryManifestItem shape"]
  ValidateItems -->|Invalid item| RejectManifest
  ValidateItems --> CheckDuplicates["Check memoryId uniqueness"]
  CheckDuplicates -->|Duplicate| RejectManifest
  CheckDuplicates --> Build["Construct SessionContext"]
  Build --> Ok(["Return ok(context)"])
```

**Diagram sources**
- [context-package.ts:68-123](file://packages/collaboration-domain/src/context-package.ts#L68-L123)
- [session.ts:16-33](file://packages/collaboration-domain/src/session.ts#L16-L33)

## Detailed Component Analysis

### SessionContext Type
`SessionContext` is immutable and serializable. It contains everything a lane needs to understand its shared boundaries without receiving full memory statements.

Key design points:

- `workspaceId`, `sessionId`, `goal`, and `baseCommit` are copied from the session record.
- `laneId` is per-context, so two lanes receive identical shared data but different lane identities.
- `resourceKinds` is not hand-maintained; it is the typed options of the contracts enum.
- `memoryManifest` is deep-copied so callers cannot mutate the built context through their original array.

```mermaid
classDiagram
  class SessionContext {
    +string workspaceId
    +string sessionId
    +string laneId
    +string goal
    +string baseCommit
    +readonly CoordinationResourceKind[] resourceKinds
    +readonly MemoryManifestItem[] memoryManifest
  }

  class MemoryManifestItem {
    +string memoryId
    +MemoryScope scope
    +string contentHash
  }

  SessionContext --> MemoryManifestItem : "contains"
```

**Diagram sources**
- [context-package.ts:27-44](file://packages/collaboration-domain/src/context-package.ts#L27-L44)

**Section sources**
- [context-package.ts:27-44](file://packages/collaboration-domain/src/context-package.ts#L27-L44)

### buildSessionContext Validation Order
The builder enforces a deliberate failure order:

1. **Lane identity** — validated through the contracts `laneIdSchema`.
2. **Goal reuse** — reads `session.goal` and checks it is a non-empty string whose length does not exceed `GOAL_MAX_LENGTH`.
3. **Manifest validation** — requires an array, validates each item’s exact three-field shape, then rejects duplicate `memoryId` values.

This ordering ensures callers fix problems in the same order the package is assembled. Tests verify that an invalid lane rejects before an invalid goal, which rejects before an invalid manifest.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Builder as "buildSessionContext"
  participant Contracts as "contracts schemas"
  participant Session as "session record"

  Caller->>Builder: { session, laneId, memoryManifest? }
  Builder->>Contracts: validate laneId
  Contracts-->>Builder: success or failure
  alt Invalid lane
    Builder-->>Caller: rejected("invalid-lane")
  else Valid lane
    Builder->>Session: read goal
    Builder->>Builder: check 1..GOAL_MAX_LENGTH
    alt Invalid goal
      Builder-->>Caller: rejected("invalid-goal")
    else Valid goal
      Builder->>Builder: normalize manifest to array
      Builder->>Builder: validate each item shape
      alt Invalid item or extra fields
        Builder-->>Caller: rejected("invalid-manifest")
      else Unique IDs
        Builder-->>Caller: ok(SessionContext)
      end
    end
  end
```

**Diagram sources**
- [context-package.ts:68-123](file://packages/collaboration-domain/src/context-package.ts#L68-L123)
- [session.ts:16-33](file://packages/collaboration-domain/src/session.ts#L16-L33)

**Section sources**
- [context-package.ts:68-123](file://packages/collaboration-domain/src/context-package.ts#L68-L123)
- [context-package.test.ts:221-264](file://packages/collaboration-domain/test/context-package.test.ts#L221-L264)

### MemoryManifestItem Strict Shape
Each manifest item is a fixed triple:

- `memoryId`: an opaque lowercased code.
- `scope`: a protocol-defined memory scope.
- `contentHash`: a 64-character lowercase SHA-like hash.

The implementation rejects:

- Non-object inputs.
- Arrays passed as individual items.
- Items missing any of the three fields.
- Items carrying additional fields such as `statement`.
- `memoryId` values outside the allowed character set or longer than 128 characters.
- Scopes not recognized by `memoryScopeSchema`.
- Content hashes that are not exactly 64 lowercase hex characters.
- Duplicate `memoryId` entries in the same manifest.

```mermaid
flowchart TD
  Start(["Manifest Item"]) --> IsPlainObject{"Is plain object?"}
  IsPlainObject -->|No| Reject["Reject item"]
  IsPlainObject --> FieldCount["Exactly three fields?"]
  FieldCount -->|No| Reject
  FieldCount --> MemoryIdType{"memoryId is string?"}
  MemoryIdType -->|No| Reject
  MemoryIdType --> MemoryIdPattern{"Matches bounded opaque code?"}
  MemoryIdPattern -->|No| Reject
  MemoryIdPattern --> ScopeValid{"scope is valid MemoryScope?"}
  ScopeValid -->|No| Reject
  ScopeValid --> HashType{"contentHash is string?"}
  HashType -->|No| Reject
  HashType --> HashPattern{"64 lowercase hex characters?"}
  HashPattern -->|No| Reject
  HashPattern --> Accept["Accept item"]
```

**Diagram sources**
- [context-package.ts:56-67](file://packages/collaboration-domain/src/context-package.ts#L56-L67)

**Section sources**
- [context-package.ts:56-67](file://packages/collaboration-domain/src/context-package.ts#L56-L67)
- [context-package.test.ts:201-264](file://packages/collaboration-domain/test/context-package.test.ts#L201-L264)

### Opaque References and Trust Boundary
The manifest deliberately carries opaque references and cryptographic-style hashes rather than statement text. This preserves the trust boundary between:

- The context channel, which every lane can inspect.
- The memory layer, which may contain prompts, transcripts, user input, generated output, and credentials.

If statement text were included in the manifest, it could leak through logging, telemetry, error serialization, persisted logs, or cross-process channels even if developers do not intend it as a data carrier. The test suite explicitly asserts that serialized contexts do not contain private words such as prompt, transcript, stdout, credential, secret, or source, and that the manifest item keys are exactly `contentHash`, `memoryId`, and `scope`.

```mermaid
graph TB
  Prompt["Prompt / Transcript / Credential"] --> MemoryLayer["Memory Layer<br/>E8/E9 responsibility"]
  MemoryLayer --> Reference["Opaque memoryId + contentHash"]
  Reference --> Manifest["SessionContext.memoryManifest"]
  Manifest --> Lane["Every lane"]
  Note1["Text never crosses the boundary"] -.-> Reference
  Note2["Only identifiers and hashes cross"] -.-> Reference
```

**Diagram sources**
- [context-package.ts:17-44](file://packages/collaboration-domain/src/context-package.ts#L17-L44)
- [context-package.test.ts:265-338](file://packages/collaboration-domain/test/context-package.test.ts#L265-L338)

**Section sources**
- [context-package.ts:17-44](file://packages/collaboration-domain/src/context-package.ts#L17-L44)
- [context-package.test.ts:265-338](file://packages/collaboration-domain/test/context-package.test.ts#L265-L338)

### Deriving resourceKinds from the Contracts Enum
`resourceKinds` is assigned from `coordinationResourceKindSchema.options`. This means:

- Adding a new resource kind in contracts automatically appears in every constructed context.
- Consumers can rely on `resourceKinds` being exhaustive.
- Tests assert equality with the schema options and round-trip every kind through `parseCanonicalResourceKey`.

```mermaid
graph LR
  Enum["coordinationResourceKindSchema<br/>contracts/coordination.ts"] --> Options["options array"]
  Options --> ResourceKinds["SessionContext.resourceKinds"]
  ResourceKinds --> Consumers["Protocol consumers and tests"]
```

**Diagram sources**
- [context-package.ts:50-55](file://packages/collaboration-domain/src/context-package.ts#L50-L55)
- [coordination.ts:22-31](file://packages/contracts/src/coordination.ts#L22-L31)
- [index.ts:107-117](file://packages/contracts/src/index.ts#L107-L117)

**Section sources**
- [context-package.ts:50-55](file://packages/collaboration-domain/src/context-package.ts#L50-L55)
- [coordination.ts:22-31](file://packages/contracts/src/coordination.ts#L22-L31)
- [context-package.test.ts:316-338](file://packages/collaboration-domain/test/context-package.test.ts#L316-L338)

### Usage Examples

#### Constructing Context for a New Lane
A caller constructs a session record through the session package, then calls `buildSessionContext` with the lane identity and an approved manifest. Two lanes share all fields except `laneId`; the test verifies they differ only there while keeping `goal`, `baseCommit`, `resourceKinds`, and `memoryManifest` equal.

Recommended call pattern:

1. Create the session via `createSession`.
2. For each lane, pass the same session record and the lane-specific `laneId`.
3. Pass the approved `memoryManifest` or omit it to receive an empty list.
4. Handle `SessionContextResult.ok` and `SessionContextResult.rejected`.

**Section sources**
- [context-package.test.ts:89-120](file://packages/collaboration-domain/test/context-package.test.ts#L89-L120)
- [session.ts:16-33](file://packages/collaboration-domain/src/session.ts#L16-L33)

#### Rejecting Malformed Manifests
Rejections cover:

- Manifest is not an array.
- An item is not a plain object.
- An item has too few or too many fields.
- `memoryId` is empty, uppercase, disallowed characters, or longer than 128 characters.
- `scope` is not a valid `MemoryScope`.
- `contentHash` is wrong length, wrong case, or contains non-hex characters.
- Duplicate `memoryId` values.

The test includes fixtures for a fourth field (`statement`) and confirms strict rejection, ensuring nothing accidentally becomes a second channel for sensitive text.

**Section sources**
- [context-package.test.ts:201-264](file://packages/collaboration-domain/test/context-package.test.ts#L201-L264)
- [context-package.ts:56-67](file://packages/collaboration-domain/src/context-package.ts#L56-L67)

#### Deriving resourceKinds Automatically
Callers should not maintain a local list of resource kinds. Instead, they consume `SessionContext.resourceKinds`, which equals the contracts enum options. When the protocol adds a kind, the context and its consumers update automatically.

**Section sources**
- [context-package.ts:50-55](file://packages/collaboration-domain/src/context-package.ts#L50-L55)
- [context-package.test.ts:316-338](file://packages/collaboration-domain/test/context-package.test.ts#L316-L338)

## Dependency Analysis
The package has low coupling and clear directionality:

- It imports lane, session, workspace, and memory scope identifiers from contracts.
- It imports `GOAL_MAX_LENGTH` from the collaboration-domain session module.
- It derives `resourceKinds` from the contracts coordination enum.
- It exports only the context types, result types, and the builder.

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> ContextPackage["context-package.ts"]
  SessionModule["session.ts"] --> ContextPackage
  ContextPackage --> Protocol["Protocol consumers"]
```

**Diagram sources**
- [context-package.ts:1-12](file://packages/collaboration-domain/src/context-package.ts#L1-L12)
- [context-package.ts:50-55](file://packages/collaboration-domain/src/context-package.ts#L50-L55)

Potential circular dependencies are avoided because the package depends on contracts and session but is not imported back into either during context construction.

**Section sources**
- [context-package.ts:1-12](file://packages/collaboration-domain/src/context-package.ts#L1-L12)
- [context-package.ts:50-55](file://packages/collaboration-domain/src/context-package.ts#L50-L55)

## Performance Considerations
Validation is linear in the size of the manifest:

- Array iteration validates each item once.
- Duplicate detection builds a `Set` over `memoryId` values.
- No database, network, or hashing work occurs inside the builder.

Memory usage grows with the number of manifest entries. Because the manifest carries opaque identifiers and hashes, not statement bodies, the payload remains small compared with raw memory content.

## Troubleshooting Guide

| Symptom | Likely Cause | Fix |
|---|---|---|
| Rejection code is `invalid-lane` | `laneId` failed the contracts schema. | Use a valid UUID-shaped lane identifier from the contracts layer. |
| Rejection code is `invalid-goal` | Goal is not a string, empty, or longer than `GOAL_MAX_LENGTH`. | Ensure the session record was created with a bounded, non-empty goal. |
| Rejection code is `invalid-manifest` | Manifest is not an array, contains invalid items, or has duplicate `memoryId` values. | Normalize the manifest to an array, remove duplicates, and enforce the three-field shape. |
| Extra field appears in serialized context | Code bypassed `buildSessionContext` or mutated the returned object. | Construct context only through the builder and treat the result as immutable. |
| `resourceKinds` differs between environments | Local list was maintained instead of using the contracts enum. | Import and compare against `coordinationResourceKindSchema.options`. |
| Sensitive text appears in logs | Statement, prompt, or transcript was placed into the manifest. | Replace text with `memoryId`, `scope`, and `contentHash`. |

**Section sources**
- [context-package.ts:45-123](file://packages/collaboration-domain/src/context-package.ts#L45-L123)
- [context-package.test.ts:121-338](file://packages/collaboration-domain/test/context-package.test.ts#L121-L338)

## Conclusion
The Session Context package is a thin, security-conscious adapter around the session record. It publishes lane identity, the bounded goal, the base commit, the full resource model, and an approved memory manifest. Its strict manifest shape prevents accidental leakage of prompts, transcripts, or credentials, and its dependency on the contracts enum keeps the resource model consistent across the system. Real memory content and freshness remain E8/E9 responsibilities; this package owns only the bounded, publishable fixture.