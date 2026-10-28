## Overview

CodeHaven uses a layered error-handling strategy across its TypeScript packages and apps, centered on a shared `@codehaven/contracts` package that defines wire-level error envelopes and validation errors. Domain code throws typed domain errors; the API layer maps them to HTTP status codes using standardized error codes.

## Core Error Types

**Contracts envelope (`packages/contracts/src/errors.ts`)**
- `ErrorCode` is a Zod enum: `unauthorized | forbidden | not_found | invalid_request | conflict | rate_limited | unsupported | internal`.
- `gitErrorCodeSchema` provides bridge-local git failure codes: `git_dirty | git_missing | git_stale | git_unsafe | git_recovery_required`.
- `errorEnvelopeSchema` (Zod strict object) defines the wire format: `{ code, message, correlationId?, details? }` with caps — `details` limited to 32 keys and 4 KiB serialized size.
- `ContractValidationError` extends `Error`, carries an `issues: ReadonlyArray<{ path, message }>` list. Its constructor deliberately omits the rejected value from the message so repository source, prompts, and secrets cannot leak through validation failures.
- `parseContract(schema, value)` wraps Zod `safeParse`; on failure it throws `ContractValidationError` with flattened issue paths.

**Bridge client error (`apps/desktop-extension/src/bridge-client/errors.ts`)**
- `BridgeError extends Error` exposes `code: ErrorCode`, optional `correlationId`, optional `details`. The comment states the message never carries tokens, paths, or values the bridge refused to log.

**Domain mutation error (`packages/collaboration-domain/src/engine.ts`)**
- Private `CoordinationMutationError extends Error` with fields `status: "rejected" | "conflict"` and `code: string`. All domain mutations throw this with a two-part code such as `event-id-already-used`, `replay-claim-transition-invalid`, etc., rather than free-form messages.

**Bridge-side local errors (`apps/local-agent-bridge/src/process-registry.ts`, `apps/local-agent-bridge/src/commands/worktree.ts`)**
- `ProcessSpawnError extends Error` with a fixed message and a narrow `code` union (`not_found | internal`). Comment says the code is the bridge's own error code and never the OS message, because a path must not reach a log line or response.
- `GitWorktreeError extends Error` with `code: GitFailureCode` (union including `git_failed | recovery_required`, etc.).

## API Layer Mapping (`apps/api/src/errors.ts`)

- `ApiError = { status: number; body: ErrorEnvelope }` — the HTTP representation of a contracts error.
- `STATUS_BY_CODE` maps each `ErrorCode` to an HTTP status: unauthorized→401, forbidden→403, not_found→404, invalid_request→400, conflict→409, rate_limited→429, unsupported→501, internal→500.
- `apiError(code, message, details?)` builds an `ApiError`. The comment notes that two failures with the same code and no `details` are byte-identical so a caller cannot distinguish unknown workspace from non-member workspace.
- `httpStatusFor(code)` is the public accessor for tests.
- `unauthorized()` is a convenience builder for the single auth-failure message.

The server (`apps/api/src/server.ts`) imports these helpers and returns `apiError(...)` from route handlers instead of throwing, while top-level request parsing uses `try/catch` around JSON.parse and routes catch attach failures where headers may already be sent.

## Conventions Observed

1. **Wire errors are schema-defined.** Every cross-process error goes through `ErrorEnvelope` validated by `errorEnvelopeSchema` before serialization. `details` is capped at 32 keys and 4 KiB; oversized payloads fail closed.
2. **Error codes are enums, not strings.** Route handlers use the `ErrorCode` enum; domain code uses narrow string unions (e.g. `"rejected" | "conflict"` plus a semantic sub-code). This lets callers branch on codes without parsing messages.
3. **Messages are user-safe, codes are machine-readable.** Comments in both `ContractValidationError` and `BridgeError` explicitly state that messages omit secrets, paths, and raw values; only the code + bounded `details` carry structured context.
4. **Validation failures become typed exceptions.** `parseContract` centralizes Zod error conversion into `ContractValidationError`, so callers don't need to inspect `z.ZodError` directly.
5. **Domain errors are thrown; transport errors are returned.** Collaboration engine methods throw `CoordinationMutationError`; API route handlers return `ApiError` objects via `apiError()`, keeping HTTP concerns out of pure domain logic.
6. **No `panic` / `recover`** — the repo is TypeScript/Node.js; there is no equivalent construct.
7. **No global middleware framework** — error handling is localized per layer: domain throws, API returns typed objects, the bridge client wraps results in `BridgeError`.
8. **Correlation IDs are optional but present on wire errors**, enabling tracing across process boundaries.