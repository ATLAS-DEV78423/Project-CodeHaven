# API Client

<cite>
**Referenced Files in This Document**
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [api-client.test.ts](file://apps/desktop-extension/test/api-client.test.ts)
- [control-plane.ts](file://apps/desktop-extension/src/session/control-plane.ts)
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
This document describes the RESTful API client used by the desktop extension to communicate with the backend service. It covers HTTP methods, URL patterns, request and response schemas, authentication, configuration, error handling, serialization, validation, connection behavior, retry policy, and testing guidance. The client is intentionally thin: it makes network requests, validates responses, and returns a typed success or failure result so callers can decide what to show or retry.

The implementation lives in `apps/desktop-extension/src/session/api-client.ts`. Its tests in `apps/desktop-extension/test/api-client.test.ts` validate the wire format, token placement, path safety, timeouts, malformed responses, lane idempotency, and stream opening. The control plane reader in `apps/desktop-extension/src/session/control-plane.ts` composes multiple client calls into a higher-level surface but does not change the client’s networking behavior.

## Project Structure
The relevant code for this documentation is concentrated under the desktop extension package:

```mermaid
graph TB
  subgraph "Desktop Extension"
    AC["session/api-client.ts"]
    CP["session/control-plane.ts"]
    AT["test/api-client.test.ts"]
  end

  BE["Backend REST Service"]

  CP --> AC
  AT --> AC
  AC --> BE
```

**Diagram sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [api-client.test.ts:1-200](file://apps/desktop-extension/test/api-client.test.ts#L1-L200)
- [control-plane.ts:1-60](file://apps/desktop-extension/src/session/control-plane.ts#L1-L60)

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [api-client.test.ts:1-200](file://apps/desktop-extension/test/api-client.test.ts#L1-L200)
- [control-plane.ts:1-60](file://apps/desktop-extension/src/session/control-plane.ts#L1-L60)

## Core Components
The client exposes a single factory and a stable interface:

| Export | Purpose |
|---|---|
| `createApiClient(options)` | Creates an API client bound to one server base URL. |
| `ApiClient` | Typed interface describing every supported operation. |
| `ApiResult<T>` | Discriminated union `{ ok: true, value } \| { ok: false, failure }`. |
| `ApiFailure` | Failure with a fixed `kind` and user-visible `message`. |
| `ApiFailureKind` | One of `unauthorized`, `forbidden`, `not_found`, `rate_limited`, `invalid`, `unavailable`, `malformed`, `unsupported`. |
| `ApiClientOptions` | Configuration for base URL, fetch override, and timeout. |

Key data shapes include:

| Shape | Meaning |
|---|---|
| `ApiSession` | Device session returned after sign-in or refresh. |
| `ApiMe` | Current identity and workspace list. |
| `ApiWorkspace` | Workspace entry returned by `/v1/me`. |
| `AgentStartRequest` | Request sent when starting an agent. |
| `JoinLaneRequest` | Capability-only request to join a lane. |
| `ApiLaneWorktree` | Safe lane metadata returned after attaching worktree info. |
| `ApiLane` | Safe lane identity and state after joining. |
| `ApiLaneEventAck` | Acknowledgement containing the server-assigned sequence and timestamp. |
| `ApiRealtimeTicket` | Short-lived credential for the realtime event stream. |

The client deliberately avoids retries, queues, caching, and generic JSON parsing. Each endpoint has a dedicated parser that rejects unknown or unsafe fields as `malformed`.

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [api-client.ts:201-637](file://apps/desktop-extension/src/session/api-client.ts#L201-L637)

## Architecture Overview
At a high level, the desktop extension owns credentials and calls the backend over HTTPS. The client never leaks tokens through URLs, query strings, or error messages. Network errors are collapsed into `unavailable`; protocol or shape errors become `invalid` or `malformed`; business errors such as missing resources or forbidden access are represented by their own kinds.

```mermaid
sequenceDiagram
  participant Caller as "Extension caller"
  participant Client as "ApiClient"
  participant Fetch as "globalThis.fetch"
  participant Backend as "Backend REST service"

  Caller->>Client: "signIn(credentials)"
  Client->>Client: "validate baseUrl"
  Client->>Fetch: "POST /v1/auth/sign-in"
  Fetch-->>Client: "Response"
  Client->>Client: "parse Session"
  Client-->>Caller: "{ ok, value | failure }"
```

**Diagram sources**
- [api-client.ts:638-852](file://apps/desktop-extension/src/session/api-client.ts#L638-L852)
- [api-client.test.ts:201-300](file://apps/desktop-extension/test/api-client.test.ts#L201-L300)

## Detailed Component Analysis

### Configuration and Construction
`createApiClient` accepts:

| Option | Type | Default | Behavior |
|---|---|---|---|
| `baseUrl` | string | Required | Must be an absolute `http:` or `https:` URL. Invalid values throw at construction. |
| `fetch` | function | `globalThis.fetch` | Allows tests to record real HTTP traffic without stubbing internals. |
| `timeoutMs` | number | `10000` | Uses `AbortSignal.timeout` to prevent hung commands from blocking indefinitely. |

Construction parses the base URL once and rejects non-HTTP schemes. The default timeout is 10 seconds; callers may configure shorter timeouts for interactive operations.

**Section sources**
- [api-client.ts:580-637](file://apps/desktop-extension/src/session/api-client.ts#L580-L637)

### Authentication Model
Authentication uses bearer tokens:

| Operation | Authentication | Notes |
|---|---|---|
| `signIn` | None | Returns a device session containing access and refresh tokens. |
| `me` | Authorization header | Requires a valid access token. |
| `selectWorkspace` | Authorization header | Binds the device to a workspace; the same access token then carries the binding. |
| `refresh` | Body only | Sends `refreshToken` in the request body; no Authorization header. |
| `signOut` | Authorization header | Requires the server to return a specific shape confirming signed-out status. |
| Lane and memory endpoints | Authorization header | Access token travels only in the `Authorization` header. |
| Realtime ticket minting | Authorization header | The short-lived ticket is separate from the device token. |
| Event stream | Authorization header | The ticket travels in the `Authorization` header, not the URL. |

Tokens are never placed in URLs, query parameters, bodies (except refresh), or error messages. Error responses are parsed only when necessary; for known HTTP error statuses, the response body is discarded to avoid leaking request content.

**Section sources**
- [api-client.ts:201-260](file://apps/desktop-extension/src/session/api-client.ts#L201-L260)
- [api-client.ts:638-730](file://apps/desktop-extension/src/session/api-client.ts#L638-L730)
- [api-client.test.ts:201-360](file://apps/desktop-extension/test/api-client.test.ts#L201-L360)

### HTTP Methods and URL Patterns
The client implements these backend routes:

| Method | URL Pattern | Request Body | Response Shape | Purpose |
|---|---|---|---|---|
| `POST` | `/v1/auth/sign-in` | `{ email, password }` | `ApiSession` | Authenticate and issue device session. |
| `GET` | `/v1/me` | None | `ApiMe` | Read current identity and workspace membership. |
| `POST` | `/v1/workspaces/{workspaceId}/select` | None | `{ workspaceId, role }` | Bind the device to a workspace. |
| `POST` | `/v1/auth/refresh` | `{ refreshToken }` | `ApiSession` | Refresh the device session. |
| `POST` | `/v1/auth/sign-out` | None | `{ signedOut: true }` | Sign out. |
| `GET` | `/v1/me` and other safe paths | None | Parsed by caller | Generic authenticated GET restricted to configured origin. |
| `POST` | `/v1/workspaces/{workspaceId}/memory/agent-start` | `AgentStartRequest` | Agent start memory package | Prepare prompt and memory context for a new agent. |
| `POST` | `/v1/workspaces/{workspaceId}/sessions/{sessionId}/lanes/{laneId}/worktree` | Safe worktree metadata | `ApiLaneWorktree` | Attach bridge-verified worktree information. |
| `POST` | `/v1/workspaces/{workspaceId}/sessions/{sessionId}/lanes` | `JoinLaneRequest` | `ApiLane` | Join a lane with capability set. |
| `POST` | `/v1/workspaces/{workspaceId}/sessions/{sessionId}/lanes/{laneId}/events` | `LaneEventEnvelope` | `ApiLaneEventAck` | Append a durable lane event. |
| `GET` | `/v1/workspaces/{workspaceId}/sessions/{sessionId}/lanes/{laneId}/events?after={cursor}` | None | `LaneEventReplay` | Read events after an exclusive cursor. |
| `POST` | `/v1/realtime/ticket` | None | `ApiRealtimeTicket` | Mint a short-lived realtime credential. |
| `GET` | `/v1/workspaces/{workspaceId}/events` | None | `Response` stream | Open a Server-Sent Events stream. |

All workspace, session, and lane identifiers are encoded before being placed in URLs. The generic `get` method resolves its path against the base URL and refuses any destination whose origin differs.

```mermaid
flowchart TD
  Start["API call"] --> Resolve["Resolve path against base URL"]
  Resolve --> OriginOK{"Origin matches base?"}
  OriginOK -->|No| Invalid["Return invalid failure"]
  OriginOK -->|Yes| Auth{"Access token provided?"}
  Auth -->|Yes| Headers["Attach Authorization header"]
  Auth -->|No| NoAuth["Send without Authorization"]
  Headers --> Fetch["Call fetch"]
  NoAuth --> Fetch
  Fetch --> Status{"Status mapped?"}
  Status -->|Yes| Kind["Map to ApiFailureKind"]
  Status -->|No| OkCheck{"response.ok?"}
  OkCheck -->|No| Malformed["Return malformed failure"]
  OkCheck -->|Yes| Json["Parse JSON body"]
  Json --> Parse{"Parser succeeds?"}
  Parse -->|No| Malformed
  Parse -->|Yes| Success["Return ok value"]
  Kind --> Cancel["Cancel response body"]
  Cancel --> ReturnFailure["Return failure"]
```

**Diagram sources**
- [api-client.ts:638-730](file://apps/desktop-extension/src/session/api-client.ts#L638-L730)

**Section sources**
- [api-client.ts:638-852](file://apps/desktop-extension/src/session/api-client.ts#L638-L852)

### Request and Response Transformation
Every endpoint uses a dedicated parser rather than blindly passing JSON through:

| Endpoint | Parser | Validation Rules |
|---|---|---|
| `signIn` / `refresh` | `parseSession` | Validates device identity, tokens, expiry times, nullable workspace/role, and allowed roles. |
| `me` | `parseMe` | Validates user ID, nullable workspace ID, workspace array, and per-workspace role. |
| `agentStart` | `parseAgentStart` | Checks prompt version, instructions, hash, and validates approved memory, context manifest, and excluded entries using contract schemas. |
| `attachLaneWorktree` | `parseLaneWorktree` | Verifies expected session and lane IDs and validates worktree metadata schema. |
| `joinLane` | `parseJoinedLane` | Verifies expected session/lane, provider, agent status, and coordination state. |
| `appendLaneEvent` | `parseLaneEventAck` | Validates the stored event record and compares the echoed event ID with the sent envelope. |
| `readLaneEvents` | `laneEventReplaySchema.safeParse` | Treats the entire replay page as the validated shape. |
| `mintRealtimeTicket` | `parseMintedTicket` | Validates ticket string and date-like expiration. |

Unknown or unexpected fields do not fall back to partial objects. A partially readable body becomes `malformed`, which prevents the UI from presenting inconsistent state.

**Section sources**
- [api-client.ts:260-580](file://apps/desktop-extension/src/session/api-client.ts#L260-L580)

### Error Handling Strategy
Errors are classified by kind:

| Kind | Typical Cause | Caller Guidance |
|---|---|---|
| `unauthorized` | 401 | Credential was refused; typically sign out and reauthenticate. |
| `forbidden` | 403 | Account lacks required access. |
| `not_found` | 404 | Resource does not exist. |
| `rate_limited` | 429 | Too many attempts; wait before retrying. |
| `invalid` | Bad base URL, escape-origin path, malformed URL | Fix client configuration or input; do not retry automatically. |
| `unavailable` | Connection failure, DNS failure, timeout, non-OK status without mapped kind | Network recovery; retry with backoff if appropriate. |
| `malformed` | Unknown or unsafe response shape | Inspect server contract changes; do not present half-parsed data. |
| `unsupported` | 501 | Feature is unavailable on this deployment; caller should degrade gracefully. |

Network failures, DNS failures, and timeouts all map to `unavailable`. Known HTTP status codes are mapped directly. Non-OK responses without a mapped kind are treated as malformed only after attempting JSON parsing. For error responses, the body is canceled to avoid echoing request content into failures.

**Section sources**
- [api-client.ts:201-260](file://apps/desktop-extension/src/session/api-client.ts#L201-L260)
- [api-client.ts:580-730](file://apps/desktop-extension/src/session/api-client.ts#L580-L730)
- [api-client.test.ts:300-520](file://apps/desktop-extension/test/api-client.test.ts#L300-L520)

### Retry Policy
The client itself implements **no retry**. Its comments explicitly state that retry logic belongs to callers that own the credential lifecycle. This design avoids multiplying rate limits across call sites and keeps the client testable against a real HTTP server.

For example, `appendLaneEvent` documents that the route is idempotent by `eventId`: a successful retry receives `201` again with the same `laneSequence`, so callers can safely retry without creating duplicates. Other endpoints should use application-specific retry policies based on `ApiFailureKind`.

**Section sources**
- [api-client.ts:201-260](file://apps/desktop-extension/src/session/api-client.ts#L201-L260)
- [api-client.ts:730-852](file://apps/desktop-extension/src/session/api-client.ts#L730-L852)
- [api-client.test.ts:520-627](file://apps/desktop-extension/test/api-client.test.ts#L520-L627)

### Serialization and Validation Formats
- Requests use `application/json` when a body is present.
- Responses are parsed as JSON unless the endpoint is the event stream.
- The event stream uses `text/event-stream` and returns the raw `Response` object for the caller to consume incrementally.
- Contract schemas from `@codehaven/contracts` are used for lane events, lane event replays, provider IDs, and agent-start memory structures where available.
- Fields not covered by external schemas are validated locally with strict type guards.

**Section sources**
- [api-client.ts:1-60](file://apps/desktop-extension/src/session/api-client.ts#L1-L60)
- [api-client.ts:580-852](file://apps/desktop-extension/src/session/api-client.ts#L580-L852)

### Connection Pooling and Timeouts
- Connection pooling is delegated to the underlying `fetch` implementation; the client does not manage connections explicitly.
- The default timeout is 10 seconds via `AbortSignal.timeout`.
- The event stream endpoint intentionally does not use a fixed timeout because it is designed to stay open until the caller’s `AbortSignal` ends it.
- Tests cover unreachable servers and hung requests, both returning `unavailable`.

**Section sources**
- [api-client.ts:580-637](file://apps/desktop-extension/src/session/api-client.ts#L580-L637)
- [api-client.ts:730-852](file://apps/desktop-extension/src/session/api-client.ts#L730-L852)
- [api-client.test.ts:360-460](file://apps/desktop-extension/test/api-client.test.ts#L360-L460)

### Concrete Usage Examples

#### Session Operations
1. **Sign in**: Call `signIn` with email and password. On success, store the resulting `ApiSession`, including access and refresh tokens.
2. **Read current identity**: Call `me` with the access token. Use `workspaceId` and `workspaces` to determine whether a workspace is selected.
3. **Select a workspace**: Call `selectWorkspace` with the access token and chosen workspace ID. The returned role can be used for authorization decisions.
4. **Refresh**: Call `refresh` with the refresh token when the access token expires.
5. **Sign out**: Call `signOut` with the access token. Only treat the operation as successful when the server returns the exact confirmed shape.

**Section sources**
- [api-client.ts:638-730](file://apps/desktop-extension/src/session/api-client.ts#L638-L730)
- [api-client.test.ts:201-360](file://apps/desktop-extension/test/api-client.test.ts#L201-L360)

#### Workspace Management
The workspace surface is assembled by reading the workspace and its sessions:

1. List sessions under `/v1/workspaces/{workspaceId}/sessions`.
2. Choose the most recently created open session.
3. Read the selected session view.
4. Fetch related lanes and replays if needed.
5. Treat absent sessions or sections as empty surfaces rather than hard errors.

The control plane reader demonstrates how `not_found` on a session read means “no session,” while other failures mark the surface as unreachable.

**Section sources**
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)

#### Lane Orchestration
Lane operations follow a clear lifecycle:

1. **Attach worktree metadata**: Send bridge-verified label, branch, base commit, and state. The response strips unsafe fields such as local paths.
2. **Join a lane**: Send lane identity and capabilities. The response contains only the safe lane identity and state.
3. **Append events**: Send the full `LaneEventEnvelope`. The route is idempotent by `eventId`; retries return the same stored row.
4. **Read events**: Paginate with `after`, using the exclusive cursor from the previous page.
5. **Realtime streaming**: Mint a ticket, then open `/v1/workspaces/{workspaceId}/events` with the ticket in the Authorization header.

```mermaid
sequenceDiagram
  participant Producer as "Lane event producer"
  participant Client as "ApiClient"
  participant Backend as "Backend"

  Producer->>Client: "appendLaneEvent(envelope)"
  Client->>Backend: "POST /{workspace}/{session}/lanes/{lane}/events"
  Backend-->>Client: "201 + laneSequence"
  Client-->>Producer: "ok { laneSequence, recordedAt }"
  Note over Producer,Backend: "Retries with the same eventId are idempotent"
```

**Diagram sources**
- [api-client.ts:730-852](file://apps/desktop-extension/src/session/api-client.ts#L730-L852)
- [api-client.test.ts:520-627](file://apps/desktop-extension/test/api-client.test.ts#L520-L627)

**Section sources**
- [api-client.ts:201-260](file://apps/desktop-extension/src/session/api-client.ts#L201-L260)
- [api-client.ts:730-852](file://apps/desktop-extension/src/session/api-client.ts#L730-L852)
- [api-client.test.ts:520-787](file://apps/desktop-extension/test/api-client.test.ts#L520-L787)

### Testing and Mocking API Interactions
The test file creates a real Node HTTP server and asserts the complete wire format:

- Confirms HTTP method, URL, headers, and JSON body.
- Verifies that tokens appear only in the Authorization header.
- Confirms that escaped origins do not send requests.
- Validates error mapping for unauthorized, forbidden, rate-limited, and unavailable responses.
- Ensures malformed responses are rejected.
- Checks that refresh sends the refresh token in the body and not in the URL.
- Validates lane attachment, lane joining, idempotent event storage, and event replay.
- Exercises timeout behavior with a hung server.

To mock responses:

1. Create a test server that records incoming requests.
2. Configure the client with the test server’s base URL.
3. Provide a custom `fetch` when you need finer control.
4. Assert the recorded method, URL, headers, and body.
5. Assert the returned `ApiResult`.

This approach proves more than internal function calls: it proves what is actually sent over the wire.

**Section sources**
- [api-client.test.ts:1-200](file://apps/desktop-extension/test/api-client.test.ts#L1-L200)
- [api-client.test.ts:201-787](file://apps/desktop-extension/test/api-client.test.ts#L201-L787)

## Dependency Analysis
The client depends on:

- `@codehaven/context-core` for memory prompt version constants.
- `@codehaven/contracts` for shared lane, workspace, provider, and memory types and schemas.
- `globalThis.fetch` for HTTP transport.

Higher-level modules depend on the client but do not alter its low-level behavior:

- `control-plane.ts` composes several `ApiClient.get` calls to build a Mission Control snapshot.
- Tests import the client and its public types to assert wire behavior.

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Client["api-client.ts"]
  Context["@codehaven/context-core"] --> Client
  Client --> ControlPlane["control-plane.ts"]
  Test["api-client.test.ts"] --> Client
```

**Diagram sources**
- [api-client.ts:1-60](file://apps/desktop-extension/src/session/api-client.ts#L1-L60)
- [control-plane.ts:1-40](file://apps/desktop-extension/src/session/control-plane.ts#L1-L40)
- [api-client.test.ts:1-40](file://apps/desktop-extension/test/api-client.test.ts#L1-L40)

**Section sources**
- [api-client.ts:1-60](file://apps/desktop-extension/src/session/api-client.ts#L1-L60)
- [control-plane.ts:1-60](file://apps/desktop-extension/src/session/control-plane.ts#L1-L60)

## Performance Considerations
- The client performs one request per operation and does not cache responses.
- There is no automatic retry, so expensive operations should not be retried blindly.
- JSON parsing occurs only for successful responses; error responses are handled without reading bodies when possible.
- The event stream avoids a fixed timeout because it represents a long-lived connection managed by the caller’s abort signal.
- Large payloads such as agent-start packages are validated field by field, which adds CPU cost but prevents partial or unsafe state from reaching the UI.

## Troubleshooting Guide
Common problems and their likely causes:

| Symptom | Likely Cause | Recommended Action |
|---|---|---|
| All requests fail with `unavailable` | DNS failure, connection refusal, or timeout | Check network connectivity, proxy settings, and `timeoutMs`. |
| Sign-in fails with `unauthorized` | Wrong email/password or expired credential | Re-authenticate; do not log the token. |
| Workspace operations fail with `forbidden` | Token lacks permission | Ask a workspace owner to adjust permissions. |
| Session reads return `not_found` | Session no longer exists | Treat as no active session. |
| Responses are `malformed` | Server changed its response shape | Compare with contract schemas and update parsers. |
| Rate limiting occurs | Too many rapid requests | Back off and retry according to application policy. |
| Path argument escapes the base URL | Caller passed a malicious or relative path | Validate caller input; the client already refuses cross-origin paths. |
| Event stream hangs forever | Caller did not provide an abort signal | Ensure the caller cancels the stream when appropriate. |

**Section sources**
- [api-client.ts:201-260](file://apps/desktop-extension/src/session/api-client.ts#L201-L260)
- [api-client.ts:580-852](file://apps/desktop-extension/src/session/api-client.ts#L580-L852)
- [api-client.test.ts:300-520](file://apps/desktop-extension/test/api-client.test.ts#L300-L520)

## Conclusion
The API client is a secure, minimal HTTP layer focused on three guarantees: tokens travel only in the Authorization header, paths cannot escape the configured origin, and failures are typed so callers can choose the correct recovery strategy. It delegates connection pooling to `fetch`, enforces timeouts by default, validates every response strictly, and leaves retry policy to the caller. The accompanying tests verify the actual wire format, making them valuable regression checks whenever authentication, lane, or memory endpoints evolve.