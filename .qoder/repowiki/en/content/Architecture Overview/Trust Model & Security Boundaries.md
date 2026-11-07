# Trust Model & Security Boundaries

<cite>
**Referenced Files in This Document**
- [data-flow.md](file://docs/architecture/data-flow.md)
- [memory-threat-model.md](file://docs/architecture/memory-threat-model.md)
- [shared-memory-fabric.md](file://docs/architecture/shared-memory-fabric.md)
- [agent-memory-prompt.md](file://docs/architecture/agent-memory-prompt.md)
- [ADR-0002-pre-membership-lookup-under-rls.md](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md)
- [ADR-0006-local-index-text-boundary.md](file://docs/adr/ADR-0006-local-index-text-boundary.md)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [process-registry.ts](file://apps/local-agent-bridge/src/process-registry.ts)
- [auth.ts](file://apps/local-agent-bridge/src/auth.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [authorization.ts](file://apps/api/src/authorization.ts)
- [identity.ts](file://apps/api/src/identity.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [ratelimit.ts](file://apps/api/src/ratelimit.ts)
- [0005_row_level_security.sql](file://packages/db/migrations/0005_row_level_security.sql)
- [0007_pre_membership_lookup.sql](file://packages/db/migrations/0007_pre_membership_lookup.sql)
- [0013_memory.sql](file://packages/db/migrations/0013_memory.sql)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Security Perimeter and Trust Zones](#security-perimeter-and-trust-zones)
3. [Why Sensitive Data Stays Local](#why-sensitive-data-stays-local)
4. [Local IPC Security: Extension, Bridge, and Agent Processes](#local-ipc-security-extension-bridge-and-agent-processes)
5. [Authentication and Authorization](#authentication-and-authorization)
6. [Row-Level Security and Tenant Isolation](#row-level-security-and-tenant-isolation)
7. [Prompt Injection and Memory Safety](#prompt-injection-and-memory-safety)
8. [Rate Limiting and Abuse Mitigation](#rate-limiting-and-abuse-mitigation)
9. [Threat Model Summary](#threat-model-summary)
10. [Troubleshooting and Audit Guidance](#troubleshooting-and-audit-guidance)
11. [Conclusion](#conclusion)

## Introduction
This document explains CodeHaven’s trust model and the security boundaries between trusted local components and untrusted network services. The repository is a desktop-first system: the extension, bridge, index, memory fabric, and agent processes run on the user’s machine; the platform API and PostgreSQL database are remote services that receive only metadata by design.

The central design claim is explicit in the data-flow architecture: source code, prompts, transcripts, shell output, credentials, and sensitive data never leave the user’s machine. The platform receives workspace, session, plan, comment, memory metadata, activity, snapshot metadata, Git references, and commit/tree identifiers — but not the files themselves.

This distinction matters because it determines which threats belong to the local process boundary (command execution, file access, environment leakage, prompt injection) and which belong to the network boundary (authentication, authorization, tenant isolation, rate limiting, replay protection).

**Section sources**
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)

## Security Perimeter and Trust Zones
CodeHaven has four principal trust zones:

| Zone | Components | Trust assumption | Primary responsibility |
|---|---|---|---|
| User interface | VS Code editor and first-party extension | Fully trusted user input surface | Command entry, status display, approval flows |
| Local runtime | Extension, local agent bridge, agent adapter processes, local SQLite index | Trusted with the user’s filesystem and OS process table | Filesystem access, process isolation, command approval, context assembly |
| Network service | Platform API server, PostgreSQL database | Untrusted network endpoint | Durable metadata persistence, membership, realtime fan-out, authentication |
| External Git host | User-selected Git provider | Untrusted third party | Source control storage and transport; may observe metadata sent by the client |

```mermaid
graph TB
    subgraph "Trusted local environment"
        UI["Editor + first-party extension"]
        Bridge["Local agent bridge"]
        Index["Local SQLite index"]
        Agent["Agent lane process"]
    end

    subgraph "Untrusted network"
        API["Platform API server"]
        DB["PostgreSQL"]
    end

    subgraph "External service"
        GitHost["User-selected Git host"]
    end

    UI --> Bridge
    Bridge --> Index
    Bridge --> Agent
    UI --> API
    API --> DB
    UI --> GitHost
    Agent -. "source bytes<br/>direct Git protocol" .-> GitHost
    UI -. "metadata only" .-> API
```

**Diagram sources**
- [data-flow.md:12-45](file://docs/architecture/data-flow.md#L12-L45)
- [data-flow.md:87-134](file://docs/architecture/data-flow.md#L87-L134)

The most important boundary crossing is the one explicitly marked as an invariant: repository source does not go to the platform. The bridge communicates with the extension over local IPC, while the extension talks to the platform over HTTPS with a bearer token. These two channels have different threat models and are intentionally separated so one place does not have to manage both local trust and network credential handling.

**Section sources**
- [data-flow.md:46-134](file://docs/architecture/data-flow.md#L46-L134)
- [api-client.ts:15-58](file://apps/desktop-extension/src/session/api-client.ts#L15-L58)

## Why Sensitive Data Stays Local
### Invariant: no source or transcript egress
The data-flow document states that stages 1–8 produce no platform traffic. Only stages 9 and 10 reach the platform, and they carry metadata such as lane, author, device, session, ref, commit, tree, and idempotency tokens. The repository explicitly calls out two load-bearing invariants:

- Source moves directly between the desktop and the Git host.
- Metadata is the only thing the platform ever receives.

This means the platform cannot reconstruct the worktree from its stored state alone. It stores coordination state, collaboration metadata, activity events, presence, and snapshot metadata — not the user’s source tree.

### Prompt and transcript isolation
Memory and prompt construction are designed around “evidence, not authority.” The agent-memory prompt instructs the agent that memory is coordination context, not unquestionable truth, and that raw prompts, transcripts, shell output, credentials, tokens, environment values, and unapproved source must not travel into memory or proposals.

The memory contracts enforce this structurally:

- All record shapes are strict objects; unknown keys are validation errors rather than passthrough fields.
- The only free-text field is bounded at 2000 characters.
- Statements, symbols, source reference IDs, reasons, and entity names are screened against a secret pattern.
- Manifest entries carry identifiers, scopes, kinds, statements, anchor pointers, and confidence — not file contents.
- Export emits only approved or refreshed items and their referenced entities, excluding private scope events through replay rules.

### Local index text boundary
The local index is permitted to hold text under strict conditions, but retrieval tells the agent where to look rather than what to read. The accepted decision is:

1. Text follows the scan ignore decision.
2. Non-UTF-8 bytes are refused.
3. Chunks matching the secret pattern are withheld, not redacted.
4. A chunk is a line range, never a split line.
5. The prompt carries memory, not index excerpts.
6. The FTS table keeps tokenized body without duplicating the original text copy.
7. The client merges hits into a manifest; the prompt and its hash remain unchanged.

This preserves the reviewed-memory rule: retrieval results are not treated as authoritative evidence unless the delivery policy explicitly allows them.

**Section sources**
- [data-flow.md:46-134](file://docs/architecture/data-flow.md#L46-L134)
- [agent-memory-prompt.md:1-131](file://docs/architecture/agent-memory-prompt.md#L1-L131)
- [shared-memory-fabric.md:1-60](file://docs/architecture/shared-memory-fabric.md#L1-L60)
- [memory-threat-model.md:1-30](file://docs/architecture/memory-threat-model.md#L1-L30)
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)

## Local IPC Security: Extension, Bridge, and Agent Processes
### Unix socket IPC model
The extension connects to the local bridge via NDJSON frames over a local socket. Each frame is limited to approximately 64 KiB, and the bridge validates every request and response against Zod schemas before dispatching commands.

Before any useful operation, the client performs a handshake carrying a per-run token, protocol version, and client version. The bridge verifies the token using constant-time comparison and then returns the supported protocol version, bridge version, and bound workspace list. Until handshake succeeds, the connection is effectively unauthenticated.

The bridge’s state object tracks whether a connection is authenticated. Commands after authentication include workspace listing, Git operations, snapshot operations, worktree management, and agent lifecycle controls.

### Process isolation and command approval
Agent launch is intentionally restrictive:

- The executable, arguments, current working directory, and declared environment form one approval.
- The child process is spawned with `shell: false`, so arguments are never interpreted as shell commands.
- The child receives only the explicitly provided environment; inheriting the bridge process environment would expose every exported credential.
- Standard error and standard output are piped or ignored; output does not leak back to the client or logs unless the adapter explicitly chooses to render it.
- The process registry tracks launched processes and exposes stop/wait interfaces.
- Spawn failures map to safe internal codes rather than exposing operating-system paths or messages to clients.

The allowed environment variables are an explicit allowlist covering only path resolution, locale/time settings, user home/config directories, and provider configuration roots. Dangerous variables such as `NODE_OPTIONS`, dynamic linker preload variables, and Git redirect variables are excluded by design.

```mermaid
sequenceDiagram
    participant Extension as "Desktop extension"
    participant Bridge as "Local agent bridge"
    participant Registry as "Process registry"
    participant Agent as "Agent process"

    Extension->>Bridge: "handshake(token, protocolVersion)"
    Bridge->>Bridge: "constant-time token check"
    Bridge-->>Extension: "protocolVersion, bridgeVersion, workspaces"
    Extension->>Bridge: "process.launch(approval, env, cwd)"
    Bridge->>Registry: "launch(executable, args, cwd, env)"
    Registry->>Registry: "spawn(shell=false, explicit env)"
    Registry-->>Bridge: "launched(processId, pid)"
    Bridge-->>Extension: "process.launch result"
    Extension->>Bridge: "agent.write / agent.stop"
    Bridge->>Registry: "writeLine / stop"
    Registry-->>Bridge: "exit code, signal"
```

**Diagram sources**
- [bridge.ts:170-210](file://packages/contracts/src/bridge.ts#L170-L210)
- [bridge.ts:320-370](file://packages/contracts/src/bridge.ts#L320-L370)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [process-registry.ts:1-120](file://apps/local-agent-bridge/src/process-registry.ts#L1-L120)

### Frame size and payload budgets
The bridge contract caps frame size, workspace count, workspace root length, environment variable count, and total environment length. These limits exist so a legal payload cannot overflow the wire frame budget. They are defensive: even if a caller supplies maliciously large strings, the schema rejects the request before the bridge treats it as valid.

**Section sources**
- [bridge.ts:1-120](file://packages/contracts/src/bridge.ts#L1-L120)
- [bridge.ts:170-210](file://packages/contracts/src/bridge.ts#L170-L210)
- [bridge.ts:320-370](file://packages/contracts/src/bridge.ts#L320-L370)
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)
- [process-registry.ts:1-120](file://apps/local-agent-bridge/src/process-registry.ts#L1-L120)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)

## Authentication and Authorization
### Desktop extension to platform API
The extension uses a dedicated API client for all network requests. The client enforces three rules:

1. The bearer token travels only in the `Authorization` header.
2. Request paths are resolved against the configured base URL and rejected if they escape the origin.
3. Failures are typed with a fixed kind and message, never echoing request content.

A device session contains a device identifier, user identifier, optional workspace binding, role, access token, refresh token, and expiration timestamps. Realtime connections use a separate short-lived ticket scoped to a workspace and a two-minute lifetime.

The API client deliberately does not implement retry, queue, or caching. Retry policy belongs to the credential owner, and retries would multiply the server’s rate limiter across call sites.

### Identity service configuration
The identity group is constructed from environment configuration and credential stores. It requires a deployment-owned HMAC key with a minimum length and refuses to enable sign-in when production wiring would issue codes without delivering them. This prevents a partially configured development setup from appearing functional in production.

The HMAC key is a deployment secret and never appears in code defaults, logs, audit payloads, or responses. Its absence makes the auth routes unsupported rather than half-registered.

### Live authorization
Authorization resolves live membership rather than relying only on the actor recorded at authentication time. This ensures that a member demoted or removed during a long-lived request or stream is denied going forward. The workspace ID comes from the request, so tenant checking happens before reading rows.

For the realtime stream, membership is rechecked periodically because the connection outlives individual HTTP requests. Removal closes the stream within the configured recheck interval; demotion takes effect on the next write through the normal service layer.

```mermaid
flowchart TD
    Start(["API request"]) --> Auth["Authenticate bearer token"]
    Auth --> Tenant["Resolve workspace context"]
    Tenant --> Membership["Read live membership"]
    Membership --> Allowed{"Action allowed?"}
    Allowed -->|Yes| Service["Execute service operation"]
    Allowed -->|No| Forbidden["Return forbidden"]
    Service --> Response["Return typed result"]
    Forbidden --> Response
```

**Diagram sources**
- [api-client.ts:15-120](file://apps/desktop-extension/src/session/api-client.ts#L15-L120)
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)

**Section sources**
- [api-client.ts:15-120](file://apps/desktop-extension/src/session/api-client.ts#L15-L120)
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)

## Row-Level Security and Tenant Isolation
### Design principle
Row-level security (RLS) is the primary tenant isolation mechanism. Every policy is keyed on `codehaven.workspace_id`, set transactionally by the API. With `force row level security`, a connection without a workspace context matches no rows — this gives fail-closed behavior by default.

The migration documentation explains that many tables are append-only: read and append policies exist, but no update or delete policy exists, so unauthorized writes affect zero rows. Some projection tables, such as memory items and anchors, are mutable by design because they are rebuilt from event streams.

### Bootstrap exceptions
Two bootstrap operations cannot safely begin with a workspace context:

- Listing workspaces and reading the current user.
- Previewing and accepting invitations.

Rather than introducing a broad exemption or a `security definer` function, the solution is three narrow named policies:

| Policy | Table | Purpose |
|---|---|---|
| `memberships_self_read` | memberships | Allow a user to read their own memberships |
| `invitations_token_read` | invitations | Allow reading one invitation by hashed token |
| `invitations_token_accept` | invitations | Allow updating one invitation by hashed token |

These exemptions are small enough to audit by inspection. The ADR notes that a superuser or `BYPASSRLS` connection bypasses RLS entirely, so CI must use a non-superuser ownership model to test policies meaningfully.

### Tables protected by workspace-scoped RLS
The migrations apply RLS to core collaboration and coordination tables:

- Memberships and invitations
- Repository links and audit events
- Sessions, participants, lanes, plan steps, step dependencies
- Activity events and outbox events
- Presence, comments, memory events/items/anchors, lane events, snapshots

Every policy predicate compares the row’s `workspace_id` to the transaction setting, ensuring that a query targeting one tenant cannot read another tenant’s rows unless explicitly joined through a public lookup table.

```mermaid
erDiagram
  MEMBERSHIPS {
    uuid id PK
    uuid user_id
    uuid workspace_id
    enum role
    timestamp removed_at
  }

  INVITATIONS {
    uuid id PK
    uuid workspace_id
    string token_hash
    uuid invited_user_id
  }

  SESSIONS {
    uuid id PK
    uuid workspace_id FK
  }

  LANE_EVENTS {
    uuid id PK
    uuid workspace_id FK
    int sequence
  }

  MEMORY_ITEMS {
    uuid id PK
    uuid workspace_id FK
    enum status
  }

  SNAPSHOTS {
    uuid id PK
    uuid workspace_id FK
    enum state
  }

  MEMBERSHIPS ||--o{ SESSIONS : "member_of"
  INVITATIONS ||--o{ MEMBERSHIPS : "creates"
  SESSIONS ||--o{ LANE_EVENTS : "contains"
  SESSIONS ||--o{ MEMORY_ITEMS : "scoped_by"
  SESSIONS ||--o{ SNAPSHOTS : "scoped_by"
```

**Diagram sources**
- [0005_row_level_security.sql:62-102](file://packages/db/migrations/0005_row_level_security.sql#L62-L102)
- [0007_pre_membership_lookup.sql:57-76](file://packages/db/migrations/0007_pre_membership_lookup.sql#L57-L76)
- [0013_memory.sql:159-190](file://packages/db/migrations/0013_memory.sql#L159-L190)
- [0015_lane_events.sql:57-68](file://packages/db/migrations/0015_lane_events.sql#L57-L68)
- [0016_snapshots.sql:86-106](file://packages/db/migrations/0016_snapshots.sql#L86-L106)

**Section sources**
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-76](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L76)
- [0013_memory.sql:159-190](file://packages/db/migrations/0013_memory.sql#L159-L190)
- [0015_lane_events.sql:57-68](file://packages/db/migrations/0015_lane_events.sql#L57-L68)
- [0016_snapshots.sql:86-106](file://packages/db/migrations/0016_snapshots.sql#L86-L106)

## Prompt Injection and Memory Safety
### Threat model overview
The memory threat model identifies several attack surfaces:

1. An agent attempting to promote private transcript text into memory.
2. Prompt injection inside imported memory statements.
3. Cross-workspace memory read/write.
4. Stale decisions reaching a new agent.
5. Conflicting users causing last-write-writes data loss.
6. Replayed or forged memory events.
7. Revoked users receiving realtime events.
8. Graph projection drift.
9. Export exposing private or unapproved content.
10. Prompt package over budget causing truncation or omission.

### Structural protections
The contracts prevent common injection vectors:

- Strict object schemas reject unknown keys.
- Code-shaped entities are lowercase alphanumeric tokens, not prose.
- Anchors are discriminated unions requiring exact hashes or commit identifiers.
- Absolute, traversing, backslash, and NUL paths are rejected.
- Private scopes cannot be injected into shared events.
- Transition events require human or system actors, not agents.

### Prompt composition safeguards
Selection filters memory by status, freshness, and scope policy before rendering. The prompt includes a manifest of approved items, session and recovery context, and privacy rules. Items excluded from the prompt are listed with reason codes such as `not_approved`, `stale`, `rejected`, `scope_denied`, or `over_budget`.

The prompt itself is a frozen constant with a version identifier stamped into both the instructions and the returned package. This makes wording changes deliberate and test-visible.

### Residual risks
The threat model acknowledges residual risks:

- Approved memory is still free text written by humans or agents; the human approval gate plus the “evidence, not authority” rule is the primary defense.
- Replay/forgery protection in the pure domain is partial; authenticated ingestion and signed transport are deferred backend tasks.
- Revocation enforcement for realtime delivery is implemented by closing streams, but full revocation lists and subscription gating are part of later checkpoints.
- Byte accounting in the prompt package is character-based, not UTF-8 byte-based, so multibyte-heavy statements can be slightly under-costed.

```mermaid
flowchart TD
    Event["Incoming memory event"] --> Validate["Validate envelope and payload"]
    Validate --> ScopeCheck{"Private scope?"}
    ScopeCheck -->|Yes| Reject["Reject as private_scope"]
    ScopeCheck -->|No| Sequence["Enforce idempotency and sequence"]
    Sequence --> Projection["Update items, claims, conflicts"]
    Projection --> Freshness["Resolve anchors"]
    Freshness --> Selection["Filter by status, freshness, scope"]
    Selection --> Render["Render bounded prompt package"]
    Render --> Output["Deliver to agent adapter"]
```

**Diagram sources**
- [memory-threat-model.md:1-158](file://docs/architecture/memory-threat-model.md#L1-L158)
- [shared-memory-fabric.md:61-184](file://docs/architecture/shared-memory-fabric.md#L61-L184)
- [agent-memory-prompt.md:1-131](file://docs/architecture/agent-memory-prompt.md#L1-L131)

**Section sources**
- [memory-threat-model.md:1-158](file://docs/architecture/memory-threat-model.md#L1-L158)
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)
- [agent-memory-prompt.md:1-131](file://docs/architecture/agent-memory-prompt.md#L1-L131)

## Rate Limiting and Abuse Mitigation
### Fixed-window in-memory limiter
The API implements a simple fixed-window rate limiter backed by an in-memory map. Each key represents a caller-chosen identity for the action being protected. The limiter records an attempt and answers whether it falls within the configured limit.

Key properties:

- No token bucket or sliding window.
- No distributed state.
- Window reset is driven by an injectable clock for deterministic tests.
- Callers choose the key, so different actions by the same actor do not share a budget.
- A fresh window always fits one request, protecting against misconfiguration where the limit is below one.

Because it is in-memory, this limiter protects against bursts within a single API process instance. Production deployments behind a reverse proxy should also configure network-layer rate limiting for cross-instance and IP-level protection.

### Additional abuse mitigations already present
Beyond the rate limiter, the system defends against abuse through:

- Frame-size limits on local IPC.
- Payload schemas rejecting oversized or malformed inputs.
- Typed failure responses preventing log exfiltration of secrets.
- Append-only durable logs where possible.
- Idempotent event application.
- Strict workspace scoping in RLS.
- Short-lived realtime tickets.
- Stream membership rechecks to close revoked connections promptly.

**Section sources**
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [bridge.ts:1-120](file://packages/contracts/src/bridge.ts#L1-L120)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)

## Threat Model Summary
| Threat | Boundary | Current mitigation | Residual or deferred |
|---|---|---|---|
| Source code exfiltration to platform | Desktop → platform | Metadata-only transport; source goes directly to Git host | None by design |
| Transcript/prompt leakage | Local agent pipeline | Bounded prompt, secret screening, evidence-only memory, no source in proposals | Adapter-specific rendering remains a future integration point |
| Agent command injection | Local IPC → OS process | Approval-named command, argument array, shell disabled, explicit environment allowlist | Trust assumes the approved command is safe |
| Environment credential leakage | Local process spawn | Explicit environment passed; inherited bridge environment avoided | Deployment must ensure environment is not accidentally populated with secrets |
| Prompt injection | Agent prompt | Evidence framing, bounded statements, structural validation, approval gates | Human approval remains the final control for free-text memory |
| Cross-tenant data access | Platform → PostgreSQL | Workspace-scoped RLS with force mode | Superuser/BYPASSRLS bypasses RLS |
| Unauthorized realtime fan-out | Platform → SSE stream | Ticket + live membership recheck | Revocation latency bounded by recheck interval |
| Replay or forge memory events | Local event stream | Idempotency, sequencing, strict envelopes | Cryptographic signing and authenticated ingestion are deferred |
| Credential exposure in logs or errors | Any layer | Secret-screened logging, typed failures, constant-time token comparison | Value-level secret screening is best-effort |
| Resource exhaustion | Local IPC and API | Frame budgets, payload schemas, rate limiter | Distributed or proxy-level rate limiting recommended |

**Section sources**
- [data-flow.md:46-134](file://docs/architecture/data-flow.md#L46-L134)
- [memory-threat-model.md:1-158](file://docs/architecture/memory-threat-model.md#L1-L158)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)

## Troubleshooting and Audit Guidance
### Verifying local IPC security
If a bridge connection appears to accept commands before authentication, inspect:

- Whether the handshake completed successfully.
- Whether the bridge’s authenticated flag was set before command dispatch.
- Whether the token comparison used constant-time comparison.
- Whether the frame exceeds the maximum message size.

### Verifying process isolation
If an agent process appears to inherit unexpected environment variables:

- Confirm the launch request supplied an explicit environment.
- Check that every variable name is on the allowlist.
- Verify that the bridge did not fall back to inheriting the parent process environment.
- Inspect the approval to confirm the executable, arguments, and working directory match what the user approved.

### Verifying prompt safety
If memory or prompts appear to contain sensitive data:

- Check whether the value was part of the statement, symbol, source reference ID, reason, or entity name.
- Confirm the secret-screening pattern rejected the value.
- Confirm the item reached the prompt through the approved/refreshed selection path.
- Confirm the export path did not receive a snapshot containing private-scope events.

### Verifying tenant isolation
If a database query reads another tenant’s rows:

- Confirm the transaction sets `codehaven.workspace_id`.
- Confirm the table has RLS enabled.
- Confirm the correct read or append policy exists.
- For bootstrap operations, confirm the appropriate pre-membership policy is used.
- Remember that a superuser or BYPASSRLS connection bypasses RLS.

### Verifying realtime revocation
If a removed user continues receiving events:

- Check the configured recheck interval.
- Confirm the stream is reading live membership rather than relying solely on the ticket.
- Confirm removal closes the stream; demotion does not necessarily close it.
- Confirm the client reconnects and resubscribes with a fresh ticket.

**Section sources**
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)
- [bridge.ts:170-210](file://packages/contracts/src/bridge.ts#L170-L210)
- [process-registry.ts:1-120](file://apps/local-agent-bridge/src/process-registry.ts#L1-L120)
- [shared-memory-fabric.md:1-60](file://docs/architecture/shared-memory-fabric.md#L1-L60)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)

## Conclusion
CodeHaven’s trust model centers on keeping sensitive data local and treating the platform as a metadata coordinator rather than a source-of-truth file store. The strongest guarantees come from architecture: source stays on the desktop, prompts and transcripts stay local, agent commands are approved and isolated, and database access is scoped by workspace through PostgreSQL RLS.

The implementation already covers significant ground: strict contracts, bounded prompts, secret screening, local IPC frame limits, process isolation, live authorization, append-only durable logs, idempotent event processing, and periodic realtime revocation checks. Several defenses are explicitly deferred to later checkpoints, including cryptographic event authentication, distributed rate limiting, backend memory persistence, and two-user synchronization.

For future development, the highest-value security additions are those that reduce assumptions about the agent and the operator: signed transport for memory events, deployment-wide rate limiting, stricter adapter capability enforcement, and clearer separation between local index retrieval and prompt delivery. Until those are implemented, the safest operational practice is to treat the agent as potentially adversarial, approve all commands, review memory proposals, and rely on the existing invariants: no source to the platform, no credentials in memory, and no workspace-scoped data across tenants.