# Shared Contracts

<cite>
**Referenced Files in This Document**
- [package.json](file://packages/contracts/package.json)
- [tsconfig.json](file://packages/contracts/tsconfig.json)
- [index.ts](file://packages/contracts/src/index.ts)
- [schemas.ts](file://packages/contracts/src/schemas.ts)
- [ids.ts](file://packages/contracts/src/ids.ts)
- [errors.ts](file://packages/contracts/src/errors.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [coordination.ts](file://packages/contracts/src/coordination.ts)
- [events.ts](file://packages/contracts/src/events.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [git.ts](file://packages/contracts/src/git.ts)
- [memory.ts](file://packages/contracts/src/memory.ts)
- [memory-events.ts](file://packages/contracts/src/memory-events.ts)
- [repository.ts](file://packages/contracts/src/repository.ts)
- [presence.ts](file://packages/contracts/src/presence.ts)
- [logging.ts](file://packages/contracts/src/logging.ts)
- [comments.ts](file://packages/contracts/src/comments.ts)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Schema Design Philosophy](#schema-design-philosophy)
4. [Wire Protocol and Message Formats](#wire-protocol-and-message-formats)
5. [Core Schema Domains](#core-schema-domains)
6. [Validation, Error Handling, and Security Boundaries](#validation-error-handling-and-security-boundaries)
7. [Versioning and Migration Strategy](#versioning-and-migration-strategy)
8. [Using the Contracts Package](#using-the-contracts-package)
9. [Testing Strategies for Contract Evolution](#testing-strategies-for-contract-evolution)
10. [Performance Characteristics](#performance-characteristics)
11. [Troubleshooting Guide](#troubleshooting-guide)
12. [Conclusion](#conclusion)

## Introduction
The shared contracts package is the single source of truth for cross-process communication schemas. It defines the types, Zod validation rules, constants, and wire formats used by the API server, the local agent bridge, extensions, lane event producers, memory fabric consumers, and other packages that must agree on message shapes. Its design goal is simple: a change to a contract should fail at compile time when it breaks TypeScript usage and at runtime when it breaks serialization or protocol expectations.

At build time, consumers import exported TypeScript types derived from `z.infer`. At runtime, the same Zod schemas validate incoming JSON, reject unknown fields, bound payloads, prevent secrets from leaking into durable logs, and enforce protocol-level invariants such as approval ownership, scope rules, canonical repository identities, and idempotency semantics.

**Section sources**
- [package.json:1-20](file://packages/contracts/package.json#L1-L20)
- [tsconfig.json:1-9](file://packages/contracts/tsconfig.json#L1-L9)
- [index.ts:1-374](file://packages/contracts/src/index.ts#L1-L374)

## Project Structure
The package is intentionally small and focused. It exports one barrel file and splits domain-specific schemas into modules under `src/`. The module layout follows semantic boundaries rather than transport layers:

| Area | Responsibility | Key files |
|---|---|---|
| Exposed surface | Re-exports all public types, schemas, constants, and helpers | [index.ts](file://packages/contracts/src/index.ts) |
| Base primitives | UUIDs, branded IDs, repo-relative paths, workspace identity | [ids.ts](file://packages/contracts/src/ids.ts) |
| Shared validators | ISO timestamps, workspace roles, session lifecycle, snapshot metadata, index hits | [schemas.ts](file://packages/contracts/src/schemas.ts) |
| Wire error model | Error codes, envelopes, byte/key budget checks, parsing helper | [errors.ts](file://packages/contracts/src/errors.ts) |
| Bridge protocol | Handshake, requests, responses, process/agent commands, workspace/Git operations | [bridge.ts](file://packages/contracts/src/bridge.ts) |
| Agent capabilities | Provider ID, capability manifest, normalized agent state and events | [capabilities.ts](file://packages/contracts/src/capabilities.ts) |
| Coordination | Intent, claim, checkpoint, handoff, resource keys, lane state | [coordination.ts](file://packages/contracts/src/coordination.ts) |
| Durable events | Event envelope, payload budgets, cursor | [events.ts](file://packages/contracts/src/events.ts) |
| Lane events | Transport envelope over agent events, replay pages, conflicts | [lane-events.ts](file://packages/contracts/src/lane-events.ts) |
| Git contracts | Commits, worktrees, snapshots, diffs, recovery journal | [git.ts](file://packages/contracts/src/git.ts) |
| Memory model | Statements, claims, anchors, entities, scopes, proposals | [memory.ts](file://packages/contracts/src/memory.ts) |
| Memory events | Proposed/approved/rejected/stale/archived transitions | [memory-events.ts](file://packages/contracts/src/memory-events.ts) |
| Repository identity | Remote URL canonicalization, branch/remote limits | [repository.ts](file://packages/contracts/src/repository.ts) |
| Presence leases | Live lease shape, publish heartbeat | [presence.ts](file://packages/contracts/src/presence.ts) |
| Logging redaction | Structured logger, allowed keys, secret value patterns | [logging.ts](file://packages/contracts/src/logging.ts) |
| Comments | Anchors, anchor state derivation, comment body validation | [comments.ts](file://packages/contracts/src/comments.ts) |

```mermaid
graph TB
  Index["Barrel export<br/>index.ts"] --> Schemas["Base schemas<br/>schemas.ts"]
  Index --> Ids["IDs and paths<br/>ids.ts"]
  Index --> Errors["Errors and parseContract<br/>errors.ts"]
  Index --> Bridge["Bridge wire protocol<br/>bridge.ts"]
  Index --> Capabilities["Agent capabilities<br/>capabilities.ts"]
  Index --> Coordination["Coordination model<br/>coordination.ts"]
  Index --> Events["Durable events<br/>events.ts"]
  Index --> LaneEvents["Lane event transport<br/>lane-events.ts"]
  Index --> Git["Git contracts<br/>git.ts"]
  Index --> Memory["Memory model<br/>memory.ts"]
  Index --> MemoryEvents["Memory events<br/>memory-events.ts"]
  Index --> Repository["Repository identity<br/>repository.ts"]
  Index --> Presence["Presence leases<br/>presence.ts"]
  Index --> Logging["Logging redaction<br/>logging.ts"]
  Index --> Comments["Comments and anchors<br/>comments.ts"]
```

**Diagram sources**
- [index.ts:1-374](file://packages/contracts/src/index.ts#L1-L374)
- [schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)
- [ids.ts:1-67](file://packages/contracts/src/ids.ts#L1-L67)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [bridge.ts:1-494](file://packages/contracts/src/bridge.ts#L1-L494)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [coordination.ts:1-764](file://packages/contracts/src/coordination.ts#L1-L764)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [git.ts:1-367](file://packages/contracts/src/git.ts#L1-L367)
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [repository.ts:1-401](file://packages/contracts/src/repository.ts#L1-L401)
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)
- [logging.ts:1-229](file://packages/contracts/src/logging.ts#L1-L229)
- [comments.ts:1-134](file://packages/contracts/src/comments.ts#L1-L134)

**Section sources**
- [index.ts:1-374](file://packages/contracts/src/index.ts#L1-L374)

## Schema Design Philosophy
The contracts package uses Zod as both a type generator and a runtime validator. Its philosophy can be summarized as “define once, use everywhere.”

### Single Definition Rule
Every meaningful shape has one declaration. For example, the bridge’s request union composes command names with their specific payload schemas; the lane event envelope spreads the agent event schema instead of duplicating its fields; memory events reuse memory model primitives rather than redefining statements, claims, anchors, and actors. This prevents two implementations of the same field from drifting.

### Stronger-than-Type Validation
TypeScript types describe what callers are allowed to construct, but Zod validates what actually arrives across process boundaries. The codebase favors `z.strictObject` so unknown properties fail validation. Discriminated unions enforce that a discriminator field selects exactly one shape. Branded UUIDs keep different identifiers apart at the type level while still being strings at runtime.

### Size and Serialization Safety
Many schemas do not only check structure; they also bound size. Examples include:
- Maximum number of keys in an error envelope or event payload.
- Maximum serialized byte length measured through `JSON.stringify` wrapped in `Buffer.byteLength`.
- Frame, workspace count, workspace root length, environment variable count, and environment total length for the bridge.
- Agent line length, changed path counts, insertions/deletions, and binary file counts for Git operations.
- Memory statement length, claim count, anchor count, and source reference count.

### Secret-Safe Fields
Free text is treated as dangerous until proven safe. The memory and logging modules screen for credential-shaped values using explicit regular expressions. Paths reject control characters, drive letters, backslashes, absolute paths where inappropriate, and path traversal segments. Canonical repository URLs drop schemes, credentials, default ports, and `.git` suffixes so the same remote always produces the same identity.

### Failure-Closed Defaults
When a value cannot be safely represented or serialized, the contract rejects it rather than silently dropping or truncating it. A launch environment outside the allowlist fails the whole launch. An oversized error details object is rejected. A malformed payload becomes a typed `ContractValidationError`, never an unhandled exception.

```mermaid
flowchart TD
  Start["Incoming value"] --> Parse["Run Zod schema"]
  Parse --> Valid{"Validation succeeded?"}
  Valid -->|Yes| Infer["Return inferred TypeScript type"]
  Valid -->|No| Issues["Collect issues without echoing the rejected value"]
  Issues --> Error["Throw ContractValidationError"]
  Error --> End(["Fail closed"])
  Infer --> End
```

**Diagram sources**
- [errors.ts:59-95](file://packages/contracts/src/errors.ts#L59-L95)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

**Section sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [ids.ts:1-67](file://packages/contracts/src/ids.ts#L1-L67)
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [logging.ts:1-229](file://packages/contracts/src/logging.ts#L1-L229)
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)

## Wire Protocol and Message Formats

### Bridge Protocol
The bridge is the boundary between the desktop extension and the local agent host. It uses a frame-based request/response model plus a few push notifications.

Key elements:
- A constant `BRIDGE_PROTOCOL_VERSION` identifies the supported protocol version.
- Each request carries a unique request ID and a discriminated command.
- Responses pair with requests by request ID.
- Agent output and exit frames are bridge-initiated notifications without a request ID.
- Launch approvals carry the exact executable, arguments, and working directory, preventing mismatch between what a person approves and what runs.
- Environment variables are explicitly allowlisted and bounded.

```mermaid
sequenceDiagram
    participant Client as "Desktop extension"
    participant Bridge as "Bridge protocol"
    participant Host as "Local agent host"

    Client->>Bridge: "handshake"
    Bridge-->>Client: "protocolVersion + workspaces"
    Client->>Bridge: "process.launch with approved command"
    Bridge->>Host: "validate approval and environment"
    Host-->>Bridge: "processLaunchResult"
    Bridge-->>Client: "response with pid"
    Bridge-->>Client: "agent.stdout notification"
    Bridge-->>Client: "agent.exit notification"
```

**Diagram sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [bridge.ts:200-399](file://packages/contracts/src/bridge.ts#L200-L399)

**Section sources**
- [bridge.ts:1-494](file://packages/contracts/src/bridge.ts#L1-L494)

### Lane Event Transport
Lane events wrap normalized agent events in a durable, retryable transport envelope. The envelope adds an idempotency key, producer run identity, producer sequence number, lane assignment, and server-side record metadata. It deliberately does not redefine the agent event shape; it spreads it.

Important guarantees:
- `eventId` is immutable and idempotent.
- `runSequence` is per-run and monotonic.
- `laneSequence` is assigned by the server and never reused.
- Replay pages report `nextCursor`, `latest`, and `caughtUp` so clients can detect lag.
- Conflicts distinguish reused event IDs, non-monotonic sequences, and events sent after a lane left.

```mermaid
flowchart TD
  Producer["Producer creates agent event"] --> Envelope["Wrap in laneEventEnvelopeSchema"]
  Envelope --> Send["Send to lane service"]
  Send --> Store["Server stores laneEventRecordSchema"]
  Store --> Replay["Replay page includes laneSequence and recordedAt"]
  Replay --> Consumer["Consumer reconciles with lane cursor"]
```

**Diagram sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

### Durable Event Payload Budget
General durable events define a generic payload contract with strict size limits. The payload is a string-keyed map whose keys and serialized byte size are validated. Cyclic objects and BigInt values that break `JSON.stringify` are handled inside the helper so they become validation failures rather than raw errors escaping `safeParse`.

**Section sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)

### Memory Event Transitions
Memory events cover proposed content, approvals, rejections, edits, staleness, refreshes, archival, conflict lifecycle, and cursor acknowledgements. They reuse the memory model and add transition-specific payloads. Private scopes are rejected because the event log is workspace-scoped and replayed by every client. Only human or system actors may settle shared memories.

**Section sources**
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)

## Core Schema Domains

### Identifiers and Paths
The identifier layer builds a hierarchy of safe, branded UUIDs and repository-safe paths. Branded types like `UserId`, `WorkspaceId`, `LaneId`, `SnapshotId`, `AgentId`, and `SystemActorId` share the same wire representation but are distinct at compile time. Path validation rejects control characters, backslashes, absolute paths where inappropriate, drive-letter misuse, empty segments, and `.` / `..` traversal.

**Section sources**
- [ids.ts:1-67](file://packages/contracts/src/ids.ts#L1-L67)

### Common Schemas
Shared schemas include workspace role, session lifecycle, ISO timestamps validated as real instants, index hit records, context manifests, and snapshot metadata. Snapshot metadata ties a snapshot to workspace, session, lane, author, device, commit graph objects, and idempotency key.

**Section sources**
- [schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)

### Git and Worktree Contracts
Git contracts define commits, managed branches, worktree labels and states, result codes, recovery journal records, diffs, worktree create/list/remove operations, and snapshot-related payloads. Recovery journal records are persisted outside the bridge and therefore have extra validation about which optional fields belong to which stage.

**Section sources**
- [git.ts:1-367](file://packages/contracts/src/git.ts#L1-L367)

### Repository Identity
Repository identity is canonicalized locally before crossing the bridge/API boundary. Canonicalization supports HTTP(S), SSH, git, file, and scp-like remotes. It strips credentials, normalizes hosts, removes default ports, drops `.git`, and refuses relative or invalid paths. Both the bridge and API share this implementation to avoid drift.

**Section sources**
- [repository.ts:1-401](file://packages/contracts/src/repository.ts#L1-L401)

### Coordination Model
Coordination describes resources, operations, claims, checkpoints, handoffs, lanes, and intents. Resource keys are either repository-relative paths or opaque identifiers, never free text. The canonical key format uses a kind prefix, enabling parsing and formatting around a single invariant.

**Section sources**
- [coordination.ts:1-764](file://packages/contracts/src/coordination.ts#L1-L764)

### Memory Model
The memory model is the richest domain in the package. It includes:
- Statement text bounded and screened for secrets.
- Claims as subject-predicate-object triples with confidence and temporal validity.
- Anchors pointing to files, symbols, commits, tests, or sessions.
- Entities referenced by code and optional entity ID.
- Actors that distinguish users, agents, agent instances, and system.
- Scope rules enforcing workspace/session/private boundaries.
- Source references that point to evidence without embedding transcripts.

**Section sources**
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)

### Presence Leases
Presence is modeled as a lease, not a durable fact. A presence row expires based on predicate filtering rather than relying on a sweeper. The schema carries identifiers and timestamps but deliberately omits free text. Publish heartbeats accept optional TTL, which the service clamps rather than rejecting outright.

**Section sources**
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)

### Comments
Comments are anchored to plan steps, activity events, or repository paths. The anchor is a record of what was commented on at a particular version or commit, not a live pointer. Anchor state (`anchored`, `outdated`, `orphaned`) is derived at read time. Comment bodies are trimmed, bounded, and restricted to safe whitespace.

**Section sources**
- [comments.ts:1-134](file://packages/contracts/src/comments.ts#L1-L134)

### Logging Redaction
The logging module enforces structured logging policy. Keys are filtered through an allow list and suffix rules; values are redacted against known secret patterns. Home directories are masked cautiously to avoid false positives. Circular references and invalid dates are handled safely.

**Section sources**
- [logging.ts:1-229](file://packages/contracts/src/logging.ts#L1-L229)

## Validation, Error Handling, and Security Boundaries

### Parsing Helper
The package exposes `parseContract(schema, value)`, which runs `safeParse` and throws `ContractValidationError` on failure. The thrown error contains only failing paths and messages, never the rejected value. This is critical because payloads can contain prompts, repository source, transcripts, and secrets.

### Error Envelope
Error envelopes have a fixed set of error codes, a bounded message, an optional correlation ID, and a bounded details map. Details are checked for both maximum key count and maximum serialized byte length. If serialization fails, the envelope is rejected.

```mermaid
classDiagram
    class ContractValidationError {
        +issues : array
        +constructor(issues)
    }

    class ErrorEnvelope {
        +code
        +message
        +correlationId
        +details
    }

    class ErrorCode
    class GitErrorCode

    ContractValidationError <|-- ErrorEnvelope : "used by consumers"
    ErrorEnvelope --> ErrorCode : "uses"
    ErrorEnvelope --> GitErrorCode : "local-to-wire mapping"
```

**Diagram sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

**Section sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

### Security Boundaries
Security-sensitive contracts share several defenses:
- **Closed vocabularies**: enums and literal unions replace ad-hoc strings.
- **Branded IDs**: different logical identifiers cannot be swapped accidentally.
- **Path validation**: no control characters, no traversal, no unsafe separators.
- **Secret screening**: memory statements, reasons, refs, and logging values are checked against credential patterns.
- **Canonicalization**: repository remote URLs drop credentials and normalize identity.
- **Approval integrity**: the bridge approval carries the exact executable, args, and working directory.
- **Scope enforcement**: private memory scopes cannot travel on workspace-scoped events.
- **Strict objects**: unknown fields are rejected so new caller bugs do not silently become ignored data.

**Section sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)
- [logging.ts:1-229](file://packages/contracts/src/logging.ts#L1-L229)

## Versioning and Migration Strategy

### Explicit Schema Versions
Several domains carry explicit schema versions:
- Bridge protocol version: `BRIDGE_PROTOCOL_VERSION`.
- Coordination schema version: `COORDINATION_SCHEMA_VERSION`.
- Durable event schema version: `eventSchemaVersionSchema`.
- Memory schema version: `MEMORY_SCHEMA_VERSION`.
- Memory event schema version: `MEMORY_EVENT_SCHEMA_VERSION`.

These are literals, not floating assumptions. A future incompatible version requires an explicit bump and a migration strategy.

### Compatibility Patterns Used in the Codebase
1. **Additive enum changes**: New enum values can be accepted by consumers that ignore unknown values, provided the schema itself remains compatible. Some enums are intentionally closed, so adding a value is a protocol change.
2. **Optional fields**: Optional fields let older senders omit new data. Consumers must handle absence.
3. **Defaults**: Capability fields like `memoryContext` and `structuredMemoryProposals` default to `false` so older manifests still parse.
4. **Discriminated unions**: Adding a new member to a discriminated union is additive for receivers that ignore unknown discriminators, but producers must only emit recognized members.
5. **Version fields**: Messages carry an explicit version so consumers can choose how to interpret them.
6. **Backward-compatible persistence**: Recovery journal records make some fields optional so older stored records remain readable while refinements preserve correctness.

### Breaking Change Guidelines
A breaking change should:
- Bump the relevant schema version or protocol constant.
- Add a new discriminator branch or payload shape rather than mutate an existing one.
- Keep old parsers able to reject unknown discriminators safely.
- Avoid making previously valid payloads invalid unless the old payload was already unsafe.
- Preserve storage compatibility when possible; prefer server-side migration or dual-read logic.
- Update tests to assert both forward compatibility (old producer → new consumer) and backward compatibility where applicable.

```mermaid
flowchart TD
  Change["New schema change"] --> Type{"Is the change additive?"}
  Type -->|Yes| OptionalField["Make field optional or add union branch"]
  Type -->|No| NewVersion["Bump schema version or protocol version"]
  OptionalField --> OldCompatible["Old producer stays compatible"]
  NewVersion --> Migration["Add migration path"]
  Migration --> Test["Test old/new combinations"]
  OptionalField --> Test
```

[No diagram sources needed since this diagram shows conceptual migration guidance]

**Section sources**
- [bridge.ts:1-60](file://packages/contracts/src/bridge.ts#L1-L60)
- [coordination.ts:1-40](file://packages/contracts/src/coordination.ts#L1-L40)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [git.ts:100-180](file://packages/contracts/src/git.ts#L100-L180)
- [memory.ts:1-40](file://packages/contracts/src/memory.ts#L1-L40)
- [memory-events.ts:1-40](file://packages/contracts/src/memory-events.ts#L1-L40)

## Using the Contracts Package

### Defining a New Schema
When introducing a new cross-process shape:
1. Decide whether it is a type-only concept, a wire payload, or both.
2. Put the Zod schema in the most specific domain file.
3. Derive the TypeScript type using `z.infer<typeof schema>`.
4. Use `z.strictObject` unless defaults or transforms are required.
5. Add length, key count, byte-size, or serialization constraints when the shape crosses a process boundary.
6. Re-export the schema and type from the barrel file if external packages need it.
7. Add tests covering valid payloads, edge cases, oversized payloads, secrets, and unknown fields.

### Implementing Validators
Use the following patterns:
- `z.enum` or `z.literal` for closed vocabulary.
- `z.discriminatedUnion` for mutually exclusive message shapes.
- `z.string().regex(...)` for stable wire representations such as UUIDs, SHA-1 commits, and ISO timestamps.
- `z.strictObject.refine(...)` for multi-field invariants.
- `z.record(...).superRefine(...)` for budgeted maps.
- `parseContract(schema, value)` at protocol boundaries to throw typed validation errors.

### Using Shared Types Across Packages
Consumers should:
- Import types from the barrel export for IDE support and static checks.
- Import schemas from the barrel export for runtime validation.
- Never copy schema definitions into app packages.
- Use branded IDs to avoid swapping `userId` for `sessionId`.
- Treat optional fields as potentially absent even if TypeScript allows constructing them.
- Validate untrusted input from bridges, extensions, event producers, and external inputs.

**Section sources**
- [index.ts:1-374](file://packages/contracts/src/index.ts#L1-L374)
- [errors.ts:59-95](file://packages/contracts/src/errors.ts#L59-L95)
- [ids.ts:1-67](file://packages/contracts/src/ids.ts#L1-L67)
- [schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)

## Testing Strategies for Contract Evolution

### Unit Tests per Domain
Each schema domain has corresponding test files. These should verify:
- Valid payloads pass validation.
- Invalid payloads produce expected failures.
- Unknown fields are rejected for strict objects.
- Enums accept only declared values.
- Branded IDs remain strings at runtime but are distinct at compile time.
- Regex constraints match intended wire formats.
- Refinement logic catches cross-field inconsistencies.

### Backwards Compatibility Tests
For evolving contracts:
- Test that older payloads still parse when the change is additive.
- Test that newer payloads are rejected by older consumers where appropriate.
- Test default behavior for omitted fields.
- Test migration helpers and canonicalization functions.
- Test that serialized payloads stay within frame and payload budgets.

### Integration and Smoke Tests
Integration tests should exercise end-to-end flows:
- Bridge handshake and command dispatch.
- Lane event production, replay, and conflict handling.
- Memory proposal and approval transitions.
- Repository identity canonicalization across HTTP, SSH, and file remotes.
- Presence lease expiration and publish clamping.
- Logging redaction for allowed and disallowed keys.

### Property-Based and Fuzz Testing
Where practical, generate random payloads that satisfy base constraints and assert:
- No crashes during serialization.
- No secrets reach logs or error messages.
- No path traversal or control characters survive validation.
- Byte sizes and key counts stay within bounds.

**Section sources**
- [bridge.test.ts](file://packages/contracts/test/bridge.test.ts)
- [events.test.ts](file://packages/contracts/test/events.test.ts)
- [memory.test.ts](file://packages/contracts/test/memory.test.ts)
- [memory-events.test.ts](file://packages/contracts/test/memory-events.test.ts)
- [coordination.test.ts](file://packages/contracts/test/coordination.test.ts)
- [git.test.ts](file://packages/contracts/test/git.test.ts)
- [presence.test.ts](file://packages/contracts/test/presence.test.ts)
- [comments.test.ts](file://packages/contracts/test/comments.test.ts)
- [errors.test.ts](file://packages/contracts/test/errors.test.ts)
- [schemas.test.ts](file://packages/contracts/test/schemas.test.ts)
- [smoke.test.ts](file://packages/contracts/test/smoke.test.ts)
- [strict.test.ts](file://packages/contracts/test/strict.test.ts)
- [index.test.ts](file://packages/contracts/test/index.test.ts)
- [ids.test.ts](file://packages/contracts/test/ids.test.ts)
- [capabilities.test.ts](file://packages/contracts/test/capabilities.test.ts)
- [repository.test.ts](file://packages/contracts/test/repository.test.ts)
- [lane-events.test.ts](file://packages/contracts/test/lane-events.test.ts)

## Performance Characteristics
The contracts package is designed to be cheap enough to run on every protocol boundary:
- Most validations are O(n) over payload size or key count.
- Regex checks are applied to small, bounded strings.
- Secret screening uses precompiled global patterns.
- Byte-length checks avoid throwing by catching serialization failures.
- Strict object validation avoids spreading unknown fields into downstream structures.
- Presence and lane replay limits prevent unbounded reads.
- Bridge frame limits prevent a single message from consuming excessive memory.

The trade-off is intentional: slower startup-time schema compilation is acceptable compared to the cost of a misrouted or oversized message at runtime.

**Section sources**
- [bridge.ts:1-60](file://packages/contracts/src/bridge.ts#L1-L60)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [logging.ts:1-229](file://packages/contracts/src/logging.ts#L1-L229)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)

## Troubleshooting Guide

### Validation Fails Unexpectedly
Check these common causes:
- Unknown fields: strict objects reject extra keys.
- Enum mismatches: values must match declared literals.
- Missing required fields: optional fields must be present when the business rule requires them.
- Oversized payloads: check key count, string length, array length, and serialized byte size.
- Control characters: paths and many identifiers reject characters below `0x20`.
- Secret patterns: memory statements, reasons, and logs reject credential-shaped values.
- Timestamp shape: ISO timestamps must match the expected pattern and represent a real instant.

### Bridge Commands Fail
- Confirm the command name matches `bridgeCommandSchema`.
- Ensure the request ID is present and bounded.
- Verify the approval payload contains the same executable, args, and cwd as the launched process.
- Check environment variables are on the allowlist and within the variable count and total length limits.
- Confirm workspace roots and workspace arrays respect frame budget constants.

### Lane or Memory Events Are Rejected
- Verify the discriminator field matches the payload shape.
- For lane events, ensure `runSequence` is monotonic per run.
- For memory events, ensure private scopes do not appear on workspace-scoped events.
- Ensure human or system actors settle shared memories.
- Check that canonical resource keys use a recognized kind and a valid key.

### Repository Identity Does Not Match
- Ensure the remote URL is passed through `canonicalizeRemoteUrl`.
- Remember that scheme, userinfo, default port, and `.git` are removed.
- Verify the URL resolves to a supported scheme and a non-empty path.
- Compare canonical forms, not raw remote strings.

### Logging Contains Secrets
- Check that the key is on the allowed key list or has an allowed suffix.
- Inspect value-level secret patterns.
- Remember that home directories are masked only when they look like user paths.
- Use `redactValue` for complex objects and `redactText` for strings.

**Section sources**
- [bridge.ts:1-399](file://packages/contracts/src/bridge.ts#L1-L399)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [repository.ts:1-401](file://packages/contracts/src/repository.ts#L1-L401)
- [logging.ts:1-229](file://packages/contracts/src/logging.ts#L1-L229)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

## Conclusion
The shared contracts package is the architectural contract for this system. By combining TypeScript types with Zod schemas, it provides compile-time safety for callers and runtime safety for wire protocols. Its emphasis on strict objects, closed vocabularies, size budgets, secret screening, canonicalization, and explicit versioning makes it suitable for a multi-process architecture involving APIs, bridges, extensions, and durable event consumers.

When evolving the system, treat the contract package as the authoritative boundary: change the schema there first, propagate the type, validate the wire format, update migrations, and test backwards compatibility. That discipline is what keeps cross-process communication reliable as the codebase grows.