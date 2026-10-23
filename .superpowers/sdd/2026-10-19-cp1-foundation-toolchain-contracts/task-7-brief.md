### Task 7: Redaction and structured logging (`packages/contracts/src/logging.ts`)

**Files:**
- Create: `packages/contracts/src/logging.ts`
- Create: `packages/contracts/test/logging.test.ts`

**Interfaces:**
- Consumes: `zod` (not strictly required here — the logger may be plain TypeScript; do not add a dependency for it).
- Produces: `REDACTED`, `redactText`, `redactValue`, `Logger`, `createLogger`.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/logging.test.ts` covers:

- `redactText("token sk-abcdefghijklmnopqrstuvwxyz012345")` returns a string that does NOT contain `"sk-abcdefghijklmnopqrstuvwxyz012345"` and DOES contain `"[redacted]"`.
- `redactText("AKIAIOSFODNN7EXAMPLE")` → contains `"[redacted]"`, not the key.
- `redactText("ghp_0123456789abcdefghijklmnopqrstuvwxyz")` → contains `"[redacted]"`.
- `redactText("-----BEGIN RSA PRIVATE KEY-----")` → contains `"[redacted]"`.
- `redactText("Bearer abcdefghijklmnopqrstuvwxyz012345")` → contains `"[redacted]"`.
- `redactText("see /home/stanley/projects/repo")` → does NOT contain `"/home/stanley"`.
- `redactText("see /Users/stanley/projects/repo")` → does NOT contain `"/Users/stanley"`.
- `redactValue({ prompt: "write a function" })` → the `prompt` value is `"[redacted]"`.
- `redactValue({ note: "key sk-abcdefghijklmnopqrstuvwxyz012345" })` → the `note` value contains `"[redacted]"` (value-based redaction under an innocent key).
- `redactValue({ nested: { secret: "hunter2" } })` → `nested.secret` is `"[redacted]"` (recursive).
- `redactValue({ keep: "ok" })` → `keep` stays `"ok"` (no over-redaction of ordinary values).
- `redactValue({ code: "abc" })` → `code` stays `"abc"` — `code` is NOT on the deny list, because it would swallow legitimate result codes.
- `createLogger((line) => lines.push(line))` then `logger.info("bridge.handshake", { workspaceId: "w1", prompt: "secret prompt" })` produces one line that is valid JSON containing `"event":"bridge.handshake"`, `"workspaceId":"w1"`, and `"[redacted]"`, and does NOT contain `"secret prompt"`.
- The logger line contains a timestamp field named `ts` matching `/^\d{4}-\d{2}-\d{2}T/`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/logging.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/logging.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/logging.ts`**

Exactly:

- `export const REDACTED = "[redacted]";`
- `const SECRET_VALUE_PATTERNS: RegExp[] = [/\bsk-[A-Za-z0-9_-]{16,}\b/, /\bgh[pousr]_[A-Za-z0-9]{16,}\b/, /\bAKIA[0-9A-Z]{16}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i];`
- `const DENIED_KEYS = new Set(["prompt", "source", "sources", "content", "contents", "snippet", "transcript", "diff", "env", "environment", "secret", "secrets", "token", "tokens", "password", "passwd", "credential", "credentials", "apikey", "api_key", "authorization", "cookie", "privatekey", "sshkey", "passphrase", "command", "commandline"]);`
  - Matching is case-insensitive: compare `key.toLowerCase()` against the set.
  - `code`, `result`, `status`, `count`, `durationMs`, `id`, `event`, `level`, `ts` are explicitly NOT denied.
- `export function redactText(text: string): string` — applies every `SECRET_VALUE_PATTERNS` replacement with `"[redacted]"`, then replaces home-directory prefixes with `"[home]"`: `/(^|\s)\/home\/[^/\s]+/g` → `"$1[home]"` and `/(^|\s)\/Users\/[^/\s]+/g` → `"$1[home]"`.
- `export function redactValue(value: unknown): unknown` — recursive:
  - if the value is a string → `redactText(value)`;
  - if it is an array → map `redactValue` over it;
  - if it is a plain object → for each entry, when the lowercased key is in `DENIED_KEYS` the result value is `REDACTED`; otherwise the result value is `redactValue(entry)`;
  - numbers, booleans, and `null` pass through unchanged.
  - The function must not mutate its input.
- `export interface Logger { debug(event: string, fields?: Record<string, unknown>): void; info(event: string, fields?: Record<string, unknown>): void; warn(event: string, fields?: Record<string, unknown>): void; error(event: string, fields?: Record<string, unknown>): void; }`
- `export function createLogger(sink: (line: string) => void): Logger` — each call emits one JSON line to `sink`:
  `JSON.stringify({ ts: new Date().toISOString(), level, event, ...redactValue(fields ?? {}) })`
  - `event` is a short dotted event name, capped at 64 characters.
  - `redactValue` is applied to `fields` before merging.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/logging.test.ts`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/logging.ts packages/contracts/test/logging.test.ts
git commit -m "feat(contracts): add redaction rules and structured logger"
```

---

