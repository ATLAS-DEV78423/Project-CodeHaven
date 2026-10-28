## What system/approach is used

CodeHaven does not depend on a third-party logging framework. The entire logging surface is implemented in the `@codehaven/contracts` package and consumed by the application packages (`apps/local-agent-bridge`, `apps/api`, `packages/agent-core`).

The core is a small, dependency-free module that provides:

1. A redaction engine — key allow-listing plus value-level regex matching.
2. A `Logger` interface with four levels: `debug`, `info`, `warn`, `error`.
3. A `createLogger(sink)` factory that serialises one NDJSON line per call.
4. Public helpers `redactValue` and `redactText` for use outside the logger.

There is no log-level filtering at runtime — every call reaches the sink; downstream consumers (the bridge writes to `stderr`; tests capture the sink) decide what to do.

## Key files and packages

- `packages/contracts/src/logging.ts` — single source of truth: redaction rules, `Logger` interface, `createLogger`, `redactValue`, `redactText`, and the constants `REDACTED`, `INVALID_DATE`, `CIRCULAR`.
- `packages/contracts/test/logging.test.ts` — extensive unit tests covering every redaction rule, circular references, `toJSON` bypass prevention, BigInt handling, timestamp validation, event-name length truncation, and the full JSON output shape.
- `apps/local-agent-bridge/src/main.ts` — constructs the process-wide logger via `createLogger((line) => process.stderr.write(line + '\n'))` and injects it into `createBridgeServer`.
- `apps/local-agent-bridge/src/server.ts` — primary producer of structured events such as `bridge.handshake.accepted`, `bridge.agent.launched`, `bridge.request.refused`, `bridge.frame.failed`, `bridge.server.error`.
- `apps/local-agent-bridge/src/process-registry.ts` — forwards a child logger to launched processes.
- `packages/agent-core/test/opencode-live.ts` — demonstrates the same logger API from the agent side.

## Architecture and conventions

### Two-layer secret protection

Redaction is described explicitly in the file header comment and enforced by code:

1. **Key allow list** — every field name is checked against `ALLOWED_KEYS` or one of the suffixes `Id`, `Count`, `Version`, `Ms`, `Bytes`. Any non-allowed key has its entire value replaced with `[redacted]` without inspecting the value. This is the primary defense.
2. **Value-level pattern matching** — applied only to values whose keys are allowed. It matches known credential shapes (Stripe/PayPal/GitHub tokens, AWS access keys, Slack bot tokens, PEM blocks, JWTs, Bearer headers) and masks `/home/<user>` and `/Users/<user>` paths as `[home]`.

A `WeakSet<object>` prevents infinite recursion on circular references, which are serialized as `[circular]`. `Date` values become ISO strings unless invalid, in which case they become `[invalid-date]`. `Error` objects are flattened to `{ name, message }` with the message redacted. `Map` entries are iterated manually so their own key names also pass through the allow list. `toJSON` properties are explicitly skipped because `JSON.stringify` would invoke them after redaction and could re-emit data the allow list removed.

### Event schema

Every log line is a JSON object produced by `createLogger`. The final fields added last are `ts`, `level`, and `event`, deliberately positioned so a caller cannot overwrite them. The `event` string is truncated to `MAX_EVENT_LENGTH = 64` characters. The sink receives a plain string, enabling any transport (file, socket, stderr, test capture).

### Log levels

Four levels exist: `debug`, `info`, `warn`, `error`. There is no configuration knob to disable levels. In practice, the bridge uses all four — e.g. `bridge.handshake.accepted` (info), `bridge.request.refused` (warn), `bridge.frame.failed` (error), `bridge.shutdown.failed` (error). Consumers can filter if needed.

### Event naming

Event names follow a dotted prefix convention scoped to the component: `bridge.*` in the local-agent-bridge. Names describe an action or state transition rather than an exception stack trace.

### Field conventions

Only identifiers, timings, counts, state transitions, and result codes are emitted as structured fields. Examples observed in usage: `count`, `exitCode`, `errorCode`, `errorClass`, `durationMs`, `elapsedMs`, `startedAt`, `endedAt`, `occurredAt`, `detectedAt`, `createdAt`, `updatedAt`, `version`, `ok`, `enabled`, `phase`, `category`, `reason`, `sequence`, `size`, `bytes`, `attempt`, `state`, `type`, `status`.

## Conventions and constraints

- **Secrets never reach logs.** Enforced by the key allow list and value regex patterns in `packages/contracts/src/logging.ts`. Repository source, prompts, transcripts, environment values, provider credentials, and invite tokens are explicitly called out in the module header comment as things that must not appear in a log line.
- **Fields are pre-approved by name.** Adding a new field requires adding its key (or an approved suffix) to the allow list in `logging.ts`; otherwise it is silently redacted. The test suite validates this contract.
- **Each log call is one line.** The sink receives a complete JSON string; there is no multi-line record. Consumers should split on `\n`.
- **Event names are capped at 64 characters.** Enforced by slicing the event string before serialization.
- **Structured fields, not interpolated messages.** Call sites pass a compact event name plus a fields object; free-form text belongs in the event name, not in the payload.
- **No log-level configuration at runtime.** The logger always emits; filtering is delegated to the sink consumer.
- **Error objects are flattened.** Only `name` and `message` survive, and the message is redacted.
- **Circular references are safe.** Replaced with `[circular]`; no stack overflow.
- **The `toJSON` bypass is blocked.** Both Map and plain-object traversal skip `toJSON` to prevent a redacted value from being re-emitted during serialization.

The VSCode portion of the monorepo ships its own separate `Logger`/`ConsoleLogger`/`FileLogger`/`MultiLogger` abstraction under `vscode/automation` and uses `console.log` / `console.error` directly in many test harnesses; this is unrelated to CodeHaven's `@codehaven/contracts` logger and is not part of the application logging system.