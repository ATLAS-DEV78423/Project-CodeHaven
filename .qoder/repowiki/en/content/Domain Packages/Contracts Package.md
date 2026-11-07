# Contracts Package

<cite>
**Referenced Files in This Document**   
- [package.json](file://packages/contracts/package.json)
- [index.ts](file://packages/contracts/src/index.ts)
- [schemas.ts](file://packages/contracts/src/schemas.ts)
- [errors.ts](file://packages/contracts/src/errors.ts)
- [ids.ts](file://packages/contracts/src/ids.ts)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [coordination.ts](file://packages/contracts/src/coordination.ts)
- [events.ts](file://packages/contracts/src/events.ts)
- [memory.ts](file://packages/contracts/src/memory.ts)
- [memory-events.ts](file://packages/contracts/src/memory-events.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [git.ts](file://packages/contracts/src/git.ts)
- [repository.ts](file://packages/contracts/src/repository.ts)
- [comments.ts](file://packages/contracts/src/comments.ts)
- [presence.ts](file://packages/contracts/src/presence.ts)
- [logging.ts](file://packages/contracts/src/logging.ts)
- [memory-policy.ts](file://packages/contracts/src/memory-policy.ts)
- [schemas.test.ts](file://packages/contracts/test/schemas.test.ts)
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
The contracts package is the single source of truth for all cross-process wire schemas in this repository. It defines shared Zod v4.6.7 validators and TypeScript types that describe identity values, workspace roles, sessions, lanes, memory records, activity events, Git operations, collaboration coordination, comments, presence leases, bridge protocol frames, and structured logging redaction. Every consumer—API server, desktop extension, local agent bridge, index service, memory fabric, and domain packages—imports from here instead of duplicating shape definitions.

Its goals are:

- Enforce type safety at process boundaries where JSON crosses IPC, HTTP, event streams, or disk.
- Fail closed on malformed data rather than silently accepting unsafe or oversized payloads.
- Keep free-text channels bounded, screened for control characters, and filtered for secrets.
- Make schema evolution explicit through version constants, defaults, and discriminated unions.
- Provide reusable building blocks such as branded UUIDs, repository-relative paths, ISO timestamps, error envelopes, and policy interfaces.

The package depends only on `zod` at runtime. Its `exports` field exposes a single entry point under `./src/index.ts`, which re-exports the public surface for consumers.

**Section sources**
- [package.json:1-20](file://packages/contracts/package.json#L1-L20)
- [index.ts:1-200](file://packages/contracts/src/index.ts#L1-L200)

## Project Structure
The package is organized by domain area rather than by layer:

| Area | Responsibility | Key files |
|---|---|---|
| Shared primitives | Branded IDs, path validation, ISO timestamps | [ids.ts](file://packages/contracts/src/ids.ts), [schemas.ts](file://packages/contracts/src/schemas.ts) |
| Errors | Wire error envelope, parsing helper, typed error class | [errors.ts](file://packages/contracts/src/errors.ts) |
| Bridge protocol | Desktop-extension ↔ API wire frames | [bridge.ts](file://packages/contracts/src/bridge.ts) |
| Capabilities | Agent provider manifest, normalized state, adapter events | [capabilities.ts](file://packages/contracts/src/capabilities.ts) |
| Coordination | Claims, intents, checkpoints, lane state | [coordination.ts](file://packages/contracts/src/coordination.ts) |
| Events | Durable event log wire contract | [events.ts](file://packages/contracts/src/events.ts) |
| Memory | Records, entities, claims, anchors, scope policy | [memory.ts](file://packages/contracts/src/memory.ts), [memory-events.ts](file://packages/contracts/src/memory-events.ts), [memory-policy.ts](file://packages/contracts/src/memory-policy.ts) |
| Lane events | Adapter-to-lane delivery envelope | [lane-events.ts](file://packages/contracts/src/lane-events.ts) |
| Git | Commits, worktrees, snapshots, recovery journal | [git.ts](file://packages/contracts/src/git.ts) |
| Repository | Remote URL canonicalization | [repository.ts](file://packages/contracts/src/repository.ts) |
| Comments | Anchors and body validation | [comments.ts](file://packages/contracts/src/comments.ts) |
| Presence | Live lease model | [presence.ts](file://packages/contracts/src/presence.ts) |
| Logging | Redaction rules and logger interface | [logging.ts](file://packages/contracts/src/logging.ts) |
| Public surface | Re-exports for consumers | [index.ts](file://packages/contracts/src/index.ts) |

```mermaid
graph TB
  Index["Public index<br/>re-exports"] --> Ids["Branded IDs<br/>and paths"]
  Index --> Schemas["Shared schemas<br/>timestamps, snapshots"]
  Index --> Errors["Error envelope<br/>parseContract"]
  Index --> Bridge["Bridge protocol<br/>frames and commands"]
  Index --> Capabilities["Agent capabilities<br/>state and events"]
  Index --> Coordination["Coordination<br/>claims, intents, checkpoints"]
  Index --> Events["Durable events"]
  Index --> Memory["Memory records<br/>and events"]
  Index --> LaneEvents["Lane event envelope"]
  Index --> Git["Git shapes<br/>worktrees, snapshots"]
  Index --> Repository["Repository remote<br/>canonicalizer"]
  Index --> Comments["Comment anchors<br/>and body"]
  Index --> Presence["Presence lease"]
  Index --> Logging["Structured logger<br/>redaction"]

  Bridge --> Git
  Bridge --> Repository
  Bridge --> Schemas
  Bridge --> Ids
  Coordination --> Capabilities
  Coordination --> Schemas
  Coordination --> Ids
  Memory --> Capabilities
  Memory --> Schemas
  Memory --> Ids
  MemoryEvents["Memory events"] --> Memory
  MemoryEvents --> Schemas
  MemoryEvents --> Ids
  LaneEvents --> Capabilities
  LaneEvents --> Schemas
  LaneEvents --> Ids
  Git --> Schemas
  Git --> Ids
  Comments --> Repository
  Comments --> Ids
  Presence --> Schemas
  Presence --> Ids
```

**Diagram sources**
- [index.ts:1-200](file://packages/contracts/src/index.ts#L1-L200)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [git.ts:1-200](file://packages/contracts/src/git.ts#L1-L200)
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)
- [comments.ts:1-134](file://packages/contracts/src/comments.ts#L1-L134)
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)

**Section sources**
- [index.ts:1-200](file://packages/contracts/src/index.ts#L1-L200)
- [package.json:1-20](file://packages/contracts/package.json#L1-L20)

## Core Components
The contracts package builds its wire models from a small set of reusable primitives:

| Primitive | Purpose | Validation characteristics |
|---|---|---|
| Branded UUIDs | Identity fields with compile-time distinction between user, device, session, lane, snapshot, agent, and system actor IDs | Lowercase canonical UUID regex plus a TypeScript brand |
| Repository-relative paths | File references that cannot escape a checkout | Length bounds, no control characters, no backslashes, no absolute paths, no drive letters, no empty or traversal segments |
| Absolute local paths | Paths kept only inside local bridge results and recovery records | Must start with `/`, a Windows drive letter, or UNC-style prefix; no control characters |
| ISO timestamps | Stable UTC instants used across durable events and metadata | Regex plus calendar-realness check so invalid dates like February 30 are rejected |
| Error envelope | Generic failure response carrying code, message, optional correlation ID, and bounded details | Strict object plus key count and serialized byte limits |
| parseContract | Centralized validation helper | Converts Zod issues into `ContractValidationError` without echoing input values |

These primitives appear repeatedly across bridge frames, coordination events, memory records, lane events, Git operations, comments, and presence leases. Consumers import the schema and its inferred TypeScript type together, keeping runtime validation and static types synchronized.

**Section sources**
- [ids.ts:1-67](file://packages/contracts/src/ids.ts#L1-L67)
- [schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

## Architecture Overview
The contracts package does not own transport. Instead, it describes what may travel over transport:

- **HTTP / API boundary**: request/response payloads use Git, bridge, coordination, comment, memory, and event schemas.
- **IPC / bridge frame**: the bridge protocol defines commands, handshakes, workspace listings, process launch parameters, Git operations, agent lifecycle, and approval frames.
- **Event streams**: durable events, lane events, and memory events carry typed payloads with version literals, cursors, and idempotency keys.
- **Disk persistence**: recovery journals, presence leases, and memory records use the same schemas so the wire shape and stored shape stay aligned.
- **Domain policy**: memory policy is a type-only seam between `memory-core` and `collaboration-domain`, hosted in contracts because both sides already depend on it.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Bridge as "Bridge Protocol"
  participant Api as "API Server"
  participant Domain as "Domain Layer"
  participant Log as "Durable Event Log"

  Client->>Bridge: "handshake + workspace list"
  Bridge->>Api: "command frame"
  Api->>Api: "validate with Zod schema"
  Api->>Domain: "call domain operation"
  Domain-->>Api: "typed result"
  Api->>Log: "emit durable event"
  Log-->>Client: "streamed or replayed events"
```

**Diagram sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)

## Detailed Component Analysis

### Identity and Path Primitives
Identity and path schemas are the foundation of every other contract.

- `uuidSchema` enforces lowercase canonical UUID format.
- Branded variants include `userIdSchema`, `deviceIdSchema`, `workspaceIdSchema`, `sessionIdSchema`, `laneIdSchema`, `planStepIdSchema`, `eventIdSchema`, `snapshotIdSchema`, `agentIdSchema`, and `systemActorIdSchema`.
- `repoRelativePathSchema` rejects absolute paths, drive letters, backslashes, control characters, empty segments, `.`, and `..`.
- `workspaceIdentitySchema` ties a workspace ID to an absolute workspace root.

This design prevents agents, users, devices, and lanes from being confused at runtime while preserving lightweight string storage.

```mermaid
flowchart TD
  Start(["String Input"]) --> IsUUID{"Is lowercase UUID?"}
  IsUUID -->|No| Reject["Reject as invalid UUID"]
  IsUUID -->|Yes| Brand["Apply branded type"]
  Brand --> Output["Branded identity value"]

  Start2(["String Input"]) --> Relative{"Is repository-relative path?"}
  Relative -->|No| Reject2["Reject"]
  Relative -->|Yes| SafeSegments{"No control chars,<br/>no backslashes,<br/>no drive letter,<br/>no empty or traversal segment"}
  SafeSegments -->|No| Reject2
  SafeSegments -->|Yes| PathOutput["Valid repo-relative path"]
```

**Diagram sources**
- [ids.ts:1-67](file://packages/contracts/src/ids.ts#L1-L67)

**Section sources**
- [ids.ts:1-67](file://packages/contracts/src/ids.ts#L1-L67)

### Shared Schemas
The shared schemas module contributes reusable non-identity models:

- `workspaceRoleSchema`: owner, editor, commenter, viewer.
- `sessionLifecycleSchema`: draft, active, review, completed, archived.
- `isoTimestampSchema`: strict UTC ISO timestamp validated against real calendar instants.
- `indexHitSchema`: search hit with path, line range, content hash, reason, and excerpt.
- `contextManifestSchema`: bounded array of context entries with categories, hashes, and memory IDs.
- `snapshotMetadataSchema`: workspace/session/lane-bound snapshot metadata including commit refs, author/device, idempotency key, creation time, and state.

Tests verify role enums, lifecycle states, escaping behavior, hash formats, commit lengths, and timestamp validity.

**Section sources**
- [schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)
- [schemas.test.ts:1-139](file://packages/contracts/test/schemas.test.ts#L1-L139)

### Error Handling
Wire errors go through `errorEnvelopeSchema`:

- `code`: one of unauthorized, forbidden, not found, invalid_request, conflict, rate_limited, unsupported, internal.
- `message`: required non-empty string up to 500 characters.
- `correlationId`: optional branded UUID.
- `details`: optional record with bounded keys (≤32) and serialized size (≤4096 bytes).

`parseContract(schema, value)` runs `safeParse` and throws `ContractValidationError` when validation fails. The error contains only issue paths and messages—not the rejected payload—so repository source, prompts, credentials, and large structures do not leak into error responses.

```mermaid
flowchart TD
  Input["Unknown value"] --> Parse["schema.safeParse(value)"]
  Parse --> Success{"success?"}
  Success -->|Yes| Return["Return typed value"]
  Success -->|No| MapIssues["Map Zod issues to path and message"]
  MapIssues --> Throw["Throw ContractValidationError"]
```

**Diagram sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

**Section sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

### Bridge Protocol Types
The bridge protocol defines the frame contract between the desktop extension and the API server.

Key elements:

| Element | Meaning |
|---|---|
| `BRIDGE_PROTOCOL_VERSION` | Fixed protocol version agreed by both sides |
| `BRIDGE_MAX_MESSAGE_BYTES` | Maximum frame size |
| `BRIDGE_MAX_WORKSPACES` | Maximum workspaces per frame |
| `BRIDGE_MAX_WORKSPACE_ROOT_LENGTH` | Maximum workspace root length |
| `bridgeCommandSchema` | Closed set of supported commands |
| `handshakePayloadSchema` | Token, protocol version, client version |
| `handshakeResultSchema` | Negotiated protocol version, bridge version, workspace list |
| `launchEnvSchema` | Allowlisted environment variables with count and total length budgets |
| `bridgeApprovalSchema` | Approved command, arguments, working directory, approver |
| Git and agent frames | Payload/result pairs for status, identity, diff, worktrees, snapshots, apply, agent lifecycle |

Environment variable handling is intentionally strict: a name outside the allowlist makes the entire launch invalid rather than silently dropping it. Frame-level caps keep the largest legal payload below the bridge frame limit.

```mermaid
sequenceDiagram
  participant Extension as "Desktop Extension"
  participant Bridge as "Bridge Schema"
  participant Api as "API Server"

  Extension->>Bridge: "handshakePayloadSchema"
  Bridge-->>Extension: "validated handshake"
  Extension->>Bridge: "processLaunchPayloadSchema + launchEnvSchema"
  Bridge->>Bridge: "allowlist, count, length checks"
  Bridge-->>Api: "approved command frame"
  Api-->>Extension: "processLaunchResultSchema"
```

**Diagram sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

**Section sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

### Agent Capabilities and Normalized Activity
Agent providers expose capabilities through a manifest, and their run output is normalized into a smaller, stable event shape.

- `providerIdSchema`: opencode, codex, claude-code, generic.
- `agentCapabilitiesSchema`: boolean feature flags with defaults for backward compatibility.
- `agentCapabilityManifestSchema`: provider identity, version, capabilities, detection time.
- `agentStateSchema`: queued, running, waiting-approval, blocked, completed, failed, cancelled.
- `agentEventSchema`: normalized event with type, state, timestamp, short detail, and optional changed paths.

The `cancelled` state is additive: consumers that do not know it treat it as “not running.” The event detail is deliberately short so transcripts never travel through this channel.

**Section sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

### Durable Events
The durable event log uses a minimal, versioned envelope:

- `eventId`, `workspaceId`, optional `sessionId`, sequence number.
- `type`: lowercase dotted identifier.
- `schemaVersion`: literal version.
- `actorId`: user, agent, or system actor.
- `occurredAt`: ISO timestamp.
- `payload`: bounded record with maximum key count and serialized byte size.

Cyclic or unserializable payloads fail safely through a helper that returns infinity rather than throwing out of `safeParse`.

**Section sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)

### Memory Model
The memory contract separates persistent record shapes from event transport shapes.

Record-level concepts:

- Scope: agent_private, user_private, session_shared, workspace_shared, portable_user.
- Kind: fact, decision, constraint, preference, handoff, lesson, episode.
- Status: proposed, approved, possibly_stale, stale, refreshed, superseded, rejected, archived.
- Actor reference: combines actor ID, kind, and optional owner user.
- Claim, anchor, entity, relation, statement, source reference.
- Statement is the only free-text field and is bounded plus secret-screened.
- Secret pattern covers private keys, token prefixes, GitHub tokens, Slack tokens, AWS access keys, bearer tokens, and similar shapes.

Event-level concepts:

- Discriminated union over proposed/approved/rejected/edited/superseded/stale/refreshed/archived/conflict/open/resolved/acknowledged.
- Private scopes are rejected on shared event payloads.
- Only human or system actors may settle shared memories.
- Reason codes are bounded and secret-screened.

```mermaid
classDiagram
  class MemoryScope {
    <<enum>>
  }
  class MemoryKind {
    <<enum>>
  }
  class MemoryStatus {
    <<enum>>
  }
  class MemoryActorRef {
    +actorId
    +kind
    +ownerUserId
  }
  class MemoryStatement {
    +boundedText
    +noSecrets
  }
  class MemoryEvent {
    +envelope
    +discriminatedUnion
    +humanOrSystemForSettlement
  }

  MemoryEvent --> MemoryScope : "uses"
  MemoryEvent --> MemoryKind : "uses"
  MemoryEvent --> MemoryStatus : "uses"
  MemoryEvent --> MemoryActorRef : "uses"
  MemoryEvent --> MemoryStatement : "uses"
```

**Diagram sources**
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)

**Section sources**
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)

### Lane Events
Lane events wrap the normalized agent event in a durable delivery envelope.

- `runId`: producer-minted opaque UUID distinct from provider session IDs.
- `eventId`: immutable idempotency key for retries.
- `runSequence`: producer sequence starting at 1 per run.
- `laneSequence`: server-assigned durable cursor.
- `recordedAt`: server insertion timestamp.
- Conflict enum: event_id_reused, run_sequence_conflict, lane_left.

The envelope spreads `agentEventSchema.shape` rather than redefining it, so new adapter fields arrive automatically.

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

### Git and Worktree Contracts
Git schemas cover commits, managed branches, worktree labels, states, recovery journals, diffs, snapshots, and worktree CRUD.

Important constraints:

- Commits are lowercase SHA-1 strings.
- Managed branch names follow a `codehaven/org/repo` pattern.
- Recovery journal records are strict objects with conditional fields: `apply_merge` requires both snapshot commit and target lane ID.
- Diff results can compare against a published snapshot even when no worktree exists.
- Result codes distinguish dirty, detached, missing, unsafe, not found, git_failed, and recovery_required outcomes.

**Section sources**
- [git.ts:1-200](file://packages/contracts/src/git.ts#L1-L200)

### Repository Remote Canonicalization
The repository module normalizes remote URLs into a credential-safe canonical form.

Rules:

- Supported schemes are http, https, ssh, git, file.
- Credentials are stripped via URL userinfo removal.
- Default ports are removed so `https://host:443/path` equals `https://host/path`.
- SCP-like forms and `file:` paths are handled explicitly.
- `.git` suffixes and trailing slashes are normalized.
- Local filesystem paths preserve leading slash semantics.
- Invalid inputs return `undefined` rather than producing a false identity.

This is the single implementation used by both bridge proposals and API comparisons, preventing drift.

**Section sources**
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)

### Comments
Comments are anchored to immutable targets:

- `plan_step`: step ID plus version.
- `activity`: durable event ID.
- `path`: repository-relative path plus commit.

Anchor state is derived, not stored:

- `anchored`: target still matches recorded version.
- `outdated`: target moved forward.
- `orphaned`: target is gone.

Comment bodies are trimmed, bounded, newline/tab-aware, and free of control characters. The full comment DTO is intentionally assembled elsewhere so the wire contract remains a single source of truth.

**Section sources**
- [comments.ts:1-134](file://packages/contracts/src/comments.ts#L1-L134)

### Presence
Presence is modeled as a lease, not history:

- TTL defaults and ceilings are enforced by service policy.
- Lease includes user ID, optional session ID, optional path, seen time, and expiry.
- Heartbeat publish is bounded and clamped rather than rejected for excessive TTL.
- Presence is not appended to the durable activity log.

**Section sources**
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)

### Structured Logging
Logging is a separate concern but part of the contracts package because security-sensitive serialization touches the same redaction principles as wire validation.

- Keys are allowlisted exactly or by safe suffixes such as `Id`, `Count`, `Version`, `Ms`, `Bytes`.
- Unknown keys lose their whole value.
- Known values are recursively redacted for known secret patterns and home directories.
- Circular references become `[circular]`.
- Invalid dates become `[invalid-date]`.
- A `Logger` interface defines debug/info/warn/error.

**Section sources**
- [logging.ts:1-200](file://packages/contracts/src/logging.ts#L1-L200)

### Memory Policy Interface
`MemoryPolicy` is a type-only seam:

- `canRead(actor, item)`
- `canPropose(actor, scope)`
- `canApprove(actor, item)`
- `canArchive(actor, item)`

It lives in contracts because both `memory-core` and `collaboration-domain` need it, but neither should force the other to depend on the wrong side. Missing cases must fail closed.

**Section sources**
- [memory-policy.ts:1-27](file://packages/contracts/src/memory-policy.ts#L1-L27)

## Dependency Analysis
The contracts package has a shallow dependency graph rooted in Zod and its own primitives.

```mermaid
graph LR
  Zod["Zod v4.6.7"] --> Ids["ids.ts"]
  Ids --> Schemas["schemas.ts"]
  Ids --> Errors["errors.ts"]
  Ids --> Bridge["bridge.ts"]
  Ids --> Coordination["coordination.ts"]
  Ids --> Events["events.ts"]
  Ids --> Memory["memory.ts"]
  Ids --> LaneEvents["lane-events.ts"]
  Ids --> Git["git.ts"]
  Ids --> Comments["comments.ts"]
  Ids --> Presence["presence.ts"]

  Schemas --> Bridge
  Schemas --> Coordination
  Schemas --> Events
  Schemas --> Memory
  Schemas --> LaneEvents
  Schemas --> Git
  Schemas --> Presence

  Capabilities["capabilities.ts"] --> Bridge
  Capabilities --> Coordination
  Capabilities --> LaneEvents
  Capabilities --> Memory

  Repository["repository.ts"] --> Bridge
  Repository --> Comments

  Errors --> Bridge
  Errors --> Events

  MemoryEvents["memory-events.ts"] --> Memory
  MemoryEvents --> Schemas
  MemoryEvents --> Ids
```

**Diagram sources**
- [ids.ts:1-67](file://packages/contracts/src/ids.ts#L1-L67)
- [schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [git.ts:1-200](file://packages/contracts/src/git.ts#L1-L200)
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)
- [comments.ts:1-134](file://packages/contracts/src/comments.ts#L1-L134)
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)

Coupling observations:

- Low coupling: primitives (`ids.ts`, `schemas.ts`) have no reverse imports from higher-level modules.
- Medium coupling: bridge, coordination, memory, and lane events compose multiple primitives.
- High cohesion: each file owns one conceptual boundary—wire shape, event envelope, protocol frame, or policy interface.
- No circular dependencies among source files: imports flow from primitives upward.

**Section sources**
- [index.ts:1-200](file://packages/contracts/src/index.ts#L1-L200)

## Performance Considerations
The package prioritizes correctness and safety over raw throughput, but several design choices reduce overhead:

- **Strict objects** prevent accidental property leakage and make validation predictable.
- **Enums and branded strings** avoid expensive parsing where a simple regex suffices.
- **Bounded arrays and records** cap memory growth in IPC frames and event payloads.
- **Lazy measurement helpers** such as `payloadBytes` catch cyclic or unserializable data without letting exceptions escape `safeParse`.
- **Frame caps** in the bridge protocol ensure the largest legal payload fits the wire frame budget.
- **Defaults on capability fields** avoid schema changes breaking older clients.
- **Discriminated unions** route validation efficiently by event type.

When extending schemas:

- Prefer adding fields before removing them.
- Use `.default()` for optional features.
- Keep string enums additive.
- Avoid unconditional deep transforms on large payloads.
- Measure serialized size for payloads that can grow.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common validation failures and how to resolve them:

| Symptom | Likely cause | Resolution |
|---|---|---|
| `contract validation failed` thrown by `parseContract` | One or more Zod issues exist | Inspect the error’s `issues` array for failing paths and messages |
| Bridge handshake rejected | Invalid token length, non-positive protocol version, or missing client version | Validate handshake payload before sending |
| Launch rejected | Environment variable not on allowlist, too many variables, or total length exceeded | Restrict names to `LAUNCH_ENV_ALLOWLIST` and respect counts/length caps |
| Repo path rejected | Absolute path, drive letter, backslash, control character, empty segment, `.`, or `..` | Normalize to repository-relative POSIX-style path |
| Timestamp rejected | Non-UTC offset, invalid date, or malformed ISO string | Use a real UTC instant in the accepted format |
| Memory event rejected as private | Shared event carries a private scope | Use a shared scope for workspace-scoped logs |
| Memory settlement rejected | Actor kind is agent | Use a human or system actor for approvals |
| Git recovery record unreadable | Apply-merge record missing snapshot or target lane | Ensure apply-merge records include both fields |
| Comment body rejected | Empty after trimming, too long, or contains forbidden control characters | Trim, validate length, and allow only newline/tab |
| Error envelope rejected | Details exceed 32 keys or 4096 bytes | Reduce detail payload or move large diagnostics elsewhere |

Best practices for debugging:

- Call `safeParse` first when inspecting unknown wire data.
- Do not log the rejected value passed to `parseContract`.
- Use `errorEnvelopeSchema` for cross-process errors.
- Reproduce failures using the corresponding test fixtures where available.
- Check schema version literals when a consumer reports an unexpected field or missing field.

**Section sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [git.ts:1-200](file://packages/contracts/src/git.ts#L1-L200)
- [comments.ts:1-134](file://packages/contracts/src/comments.ts#L1-L134)

## Conclusion
The contracts package is the narrowest reliable boundary in the system. By centralizing Zod v4.6.7 validators, branded identifiers, bounded free text, secret screening, versioned events, and policy interfaces, it turns ambiguous JSON into typed, auditable, and evolvable contracts. Consumers gain compile-time types and runtime guarantees at the same time.

The most important rules are:

- Never duplicate wire shapes. Import from contracts.
- Fail closed on validation errors.
- Keep free text bounded and screened.
- Version protocols explicitly.
- Add fields before removing them.
- Treat events and leases as different kinds of data: history versus current state.
- Let tests assert both valid and invalid cases for every schema family.