## Approach

The application ships a single, framework-free structured logger defined in `packages/contracts/src/logging.ts`. It produces one JSON line per log call and applies two layers of redaction before any data reaches the sink:

1. **Key allow list** — only keys explicitly listed in `ALLOWED_KEYS` or matching one of the suffixes `Id`, `Count`, `Version`, `Ms`, `Bytes` are emitted; every other key's value is replaced wholesale with `[redacted]`.
2. **Value-level pattern matching** — on allowed keys, secret-shaped patterns (OpenAI `sk-*`, GitHub tokens, AWS access keys, Slack tokens, JWTs, bearer headers, PEM blocks) and `/home/<user>` / `/Users/<user>` paths are substituted with `[redacted]` / `[home]`.

No external logging library (winston, pino, bunyan, morgan, debug, @google-cloud/logging) is imported by the application code. The sink is an injectable function `(line: string) => void`, so each process wires its own transport.

## Key Files

- `packages/contracts/src/logging.ts` — the only implementation: `REDACTED`, `redactText`, `redactValue`, the `Logger` interface (`debug | info | warn | error`), and `createLogger(sink)`.
- `packages/contracts/test/logging.test.ts` — unit tests covering every redaction rule (secret shapes, home dirs, circular refs, `Date`, `Error`, `Map`, `Set`, `toJSON` bypass, allowed vs disallowed keys).
- Test files under `apps/api/test/` mock out `console.log/info/warn/error/debug` to capture output when the API uses the same console-based sink during integration tests.

## Architecture and Conventions

- **Contract-first**: the `Logger` interface lives in `packages/contracts`, which is consumed by apps without coupling them to a concrete implementation. In this snapshot the API layer does not appear to import it directly; where logs are needed the contract provides the shape for future wiring.
- **One field at a time**: `createLogger` spreads the redacted fields first, then writes `ts`, `level`, and `event` last so a caller-supplied field cannot overwrite those metadata keys.
- **Event name sanitization**: the event name is passed through `redactText` and truncated to `MAX_EVENT_LENGTH` (64 chars).
- **Level model**: exactly four levels — `debug`, `info`, `warn`, `error` — mapped from the `LogLevel` type.
- **Structured fields**: callers pass a plain `Record<string, unknown>`; the logger recursively walks objects, arrays, Maps, Sets, Dates, Errors, and cycles (tracked via `WeakSet`).
- **Secret-by-default policy** (documented in the file header): identifiers, timings, counts, state transitions, and result codes may be emitted; repository source, prompts, transcripts, environment values, provider credentials, and invite tokens must never reach a log line.

## Conventions and Constraints

- Every log line is a single JSON object written to the injected sink — there is no text formatter, no multi-line support, and no log rotation built into the logger itself.
- Allowed field names follow a fixed vocabulary (`id`, `count`, `code`, `result`, `status`, `state`, `type`, `phase`, `category`, `reason`, `sequence`, `size`, `bytes`, `attempt`, `version`, `ok`, `enabled`, `durationMs`, `duration`, `elapsedMs`, timestamp keys like `startedAt`/`endedAt`/`occurredAt`/`detectedAt`/`createdAt`/`updatedAt`, plus `errorCode`/`errorClass`/`exitCode`). New fields must be added to `ALLOWED_KEYS`; broad suffixes are intentionally limited to the five listed.
- Value redaction is best-effort: the comment in `logging.ts` states it catches "known credential shapes, not every secret" and that AWS secret access keys rely solely on the key allow list.
- Circular references are represented as `[circular]`; invalid `Date` instances become `[invalid-date]`; BigInt values are converted to strings because `JSON.stringify` throws on BigInt.
- The `toJSON` property is deliberately skipped during traversal to prevent a malicious serializer from re-emitting payload after redaction.
- Tests enforce that `stdout`, `output`, `text`, `patch`, and similar source-like keys are always redacted even if they were accidentally added to the allow list later.
- There is no global default logger; consumers obtain a `Logger` via `createLogger(sink)`, keeping transports process-scoped.