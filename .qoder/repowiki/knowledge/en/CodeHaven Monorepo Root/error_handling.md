# Error Handling in the Codehaven Monorepo

## Approach

The monorepo uses a **typed error envelope** model rather than ad-hoc exceptions for cross-process communication. The shared `@codehaven/contracts` package defines:

- An `ErrorCode` enum (`unauthorized`, `forbidden`, `not_found`, `invalid_request`, `conflict`, `rate_limited`, `unsupported`, `internal`) via a Zod schema.
- A `GitErrorCode` enum (`git_dirty`, `git_missing`, `git_stale`, `git_unsafe`, `git_recovery_required`) for local bridge classification.
- An `errorEnvelopeSchema` — a strict object with `code`, `message` (1–500 chars), optional `correlationId` (UUID), and optional `details` (record bounded to ≤32 keys and ≤4 KiB serialized bytes).
- A `ContractValidationError` class plus a `parseContract<T>(schema, value)` helper that throws on validation failure, stripping rejected values so secrets, prompts, or source code never leak through validation errors.

Domain packages throw their own `Error` subclasses only within process boundaries:
- `packages/agent-core/src/ndjson.ts`: `NdjsonError` for malformed provider output (line too long, not JSON). Lines are never echoed because they may contain credentials or source.
- `packages/collaboration-domain/src/engine.ts`: private `CoordinationMutationError` carrying `status: "rejected" | "conflict"` and a string `code` for internal coordination failures.

Application layers translate these into the typed envelope:
- `apps/api/src/errors.ts`: maps every `ErrorCode` to an HTTP status via `STATUS_BY_CODE` (the mapping is exhaustive — adding a new code forces compilation failure) and exposes `apiError(code, message, details?)` returning `{ status, body }` where `body` conforms to `ErrorEnvelope`. Route handlers return `ApiError` objects directly; there is no middleware catching thrown errors.
- `apps/desktop-extension/src/bridge-client/errors.ts`: `BridgeError` carries the wire `ErrorCode`, an optional `correlationId`, and optional `details`, with a comment stating the message must never carry tokens, paths, or other sensitive values.
- `apps/local-agent-bridge/src/server.ts`: validates both inbound payloads and outbound results through `parseContract`, then wraps results as `{ ok: true/false; code?: ErrorCode; message?: string }` before serializing over the IPC channel.

## Key Files

- `packages/contracts/src/errors.ts` — canonical error types, schemas, `parseContract`, `ContractValidationError`
- `packages/agent-core/src/ndjson.ts` — `NdjsonError`, line-length guard (`MAX_NDJSON_LINE = 256 KiB`)
- `packages/collaboration-domain/src/engine.ts` — internal `CoordinationMutationError`
- `apps/api/src/errors.ts` — `ApiError` type, `httpStatusFor`, `apiError`, `UNAUTHORIZED_MESSAGE`
- `apps/desktop-extension/src/bridge-client/errors.ts` — `BridgeError`
- `apps/desktop-extension/src/bridge-client/client.ts` — calls `parseContract` inside `parseResult`/`parseRequest` wrappers and catches `ContractValidationError` to convert it to a `BridgeError`
- `apps/local-agent-bridge/src/server.ts` — central dispatch using `parseContract` for every command handler

## Architecture and Conventions

1. **Cross-boundary errors are data, not exceptions.** Errors crossing process/module boundaries are represented by `ErrorEnvelope` / `BridgeError` / `ApiError` objects carrying a typed `code` plus a human-readable `message`; callers branch on `code`, not message content.
2. **Validation is explicit and safe.** All untrusted input goes through `parseContract(schema, value)`, which throws `ContractValidationError` whose `.issues` list contains only path strings and messages — never the rejected payload.
3. **Details are deliberately small and optional.** The envelope caps `details` at 32 keys and 4 KiB. In `apps/api/src/errors.ts` the comment explains why only a single plan step is ever put there, and that two failures of the same code without details are byte-identical so a caller cannot distinguish unknown vs. non-member workspaces.
4. **HTTP status mapping is exhaustive.** `STATUS_BY_CODE` covers all eight `ErrorCode` values; `unsupported` maps to 501 because the server knows about the capability but does not implement it. Adding a new enum member without updating the record fails TypeScript compilation.
5. **Internal-only errors use `Error` subclasses.** `NdjsonError` and `CoordinationMutationError` stay inside their processes; they are never sent over the wire.
6. **Provider output is refused, not swallowed.** The ndjson reader throws `NdjsonError` when a line is not JSON or exceeds the line limit, with comments explaining that silently skipping a line would lose an event while echoing it could leak secrets.
7. **No global error middleware in the API.** Route handlers return `ApiError` objects directly from service methods (e.g. `collaboration-memory.ts`, `collaboration-sessions.ts`); the HTTP layer serializes them. There is no top-level `try/catch` wrapping requests in `server.ts`.
8. **Correlation IDs flow through envelopes.** `correlationId` is part of the envelope schema and is propagated from bridge responses into `BridgeError` so clients can correlate logs across the extension → bridge → API boundary.

## Conventions and Constraints

- Cross-process error codes come exclusively from the `ErrorCode` / `GitErrorCode` Zod enums defined in `packages/contracts/src/errors.ts`.
- Any payload entering the system is validated with `parseContract`; a validation failure throws `ContractValidationError`, never returns a partial value.
- `details` on an error envelope is capped at 32 keys and 4 KiB serialized size by the `errorEnvelopeSchema.refine` check; oversized payloads fail closed.
- Every `ErrorCode` has exactly one HTTP status in `apps/api/src/errors.ts`; the mapping is enforced by TypeScript's exhaustive `Record<ErrorCode, number>` type.
- Messages on wire errors (`BridgeError`, `ApiError`) must not contain tokens, paths, raw values, or secrets — documented in the constructor comments of `BridgeError` and `ContractValidationError`.
- Provider lines longer than 256 KiB or non-JSON are rejected with `NdjsonError`; the offending line is never logged or echoed.
- Internal coordination failures are signalled via `CoordinationMutationError` with a `status` field (`"rejected"` vs. `"conflict"`) rather than throwing generic errors.