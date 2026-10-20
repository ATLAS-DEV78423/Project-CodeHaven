/**
 * Redaction rules and the structured logger.
 *
 * Policy: logs carry identifiers, timings, counts, state transitions, and result
 * codes only. A field is emitted only when its key is on the allow list; every
 * other key's value is replaced wholesale, without inspecting the value, so a
 * secret hidden under an innocent key cannot reach a log line.
 *
 * Value-level pattern matching is a second line of defence for a secret that
 * reaches an allowed key. Repository source, prompts, transcripts, environment
 * values, provider credentials, and invite tokens must never reach a log line.
 */

/** The placeholder that replaces every redacted value. */
export const REDACTED = "[redacted]";

/** The placeholder that replaces a value that references one of its ancestors. */
const CIRCULAR = "[circular]";

/** The placeholder that replaces a Date that carries no valid time. */
const INVALID_DATE = "[invalid-date]";

// Value-level redaction is best-effort: it catches known credential shapes, not
// every secret. The key allow list is the primary defense. AWS secret access
// keys have no distinctive shape and are covered only by the allow list.
const SECRET_VALUE_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  // A whole PEM block, then a block whose END line is missing. The complete
  // block runs first so it is not half-redacted by the fallback.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*$/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
];

// Global copies, built once. `String.replace` resets `lastIndex` on a global
// pattern, so these are safe to share across calls.
const GLOBAL_SECRET_VALUE_PATTERNS: RegExp[] = SECRET_VALUE_PATTERNS.map(
  (pattern) => new RegExp(pattern.source, `${pattern.flags}g`),
);

/** Keys whose value may reach a log line. */
const ALLOWED_KEYS = new Set([
  "id",
  "count",
  "code",
  "result",
  "status",
  "state",
  "type",
  "phase",
  "category",
  "reason",
  "sequence",
  "size",
  "bytes",
  "attempt",
  "version",
  "ok",
  "enabled",
  "durationMs",
  "duration",
  "elapsedMs",
  "startedAt",
  "endedAt",
  "occurredAt",
  "detectedAt",
  "createdAt",
  "updatedAt",
  "errorCode",
  "errorClass",
  "exitCode",
]);

/**
 * A key ending with one of these suffixes may reach a log line.
 *
 * The suffixes cover the identifiers, the counts, the versions, the durations,
 * and the byte counts a bridge reports. A result code is allowed by its exact
 * key only, never by a suffix: a broad `Code` suffix would let a secret
 * through under a key like `inviteCode` or `verificationCode`. A timestamp is
 * allowed by its exact key only, never by a suffix: a broad `At` suffix would
 * let a path or free text through under a key like `pathAt`. `executable`,
 * `cwd`, `args`, `stdout`, and `stderr` end with none of these suffixes and
 * stay redacted.
 */
const ALLOWED_KEY_SUFFIXES = ["Id", "Count", "Version", "Ms", "Bytes"];

/** Maximum length of an event name in a log line. */
const MAX_EVENT_LENGTH = 64;

type LogLevel = "debug" | "info" | "warn" | "error";

/** True when the key is on the allow list, exactly or by suffix. */
function isAllowedKey(key: string): boolean {
  if (ALLOWED_KEYS.has(key)) {
    return true;
  }
  return ALLOWED_KEY_SUFFIXES.some((suffix) => key.endsWith(suffix));
}

/**
 * Removes secret-shaped values and home directories from a string.
 *
 * Every occurrence of every pattern is replaced, not just the first one: a line
 * carrying two keys must not leak the second.
 */
export function redactText(text: string): string {
  let redacted = text;
  for (const pattern of GLOBAL_SECRET_VALUE_PATTERNS) {
    redacted = redacted.replace(pattern, REDACTED);
  }
  // A home directory is masked only when the segment after it looks like a
  // user name: it holds no dot, and it is not preceded by a word character.
  // So `/home/stanley/repo`, `cwd=/home/stanley/repo`, and
  // `file:///home/stanley/x` are masked, while `src/home/main.ts` and
  // `https://example.com/home/user` are left alone.
  return redacted
    .replace(/(?<!\w)\/home\/[^/\s.]+(?![^/\s]*\.)/g, "[home]")
    .replace(/(?<!\w)\/Users\/[^/\s.]+(?![^/\s]*\.)/g, "[home]");
}

/**
 * Recursively redacts a value.
 *
 * A key on the allow list keeps its value, redacted by shape; every other key
 * loses its whole value. The input is never mutated.
 */
export function redactValue(value: unknown): unknown {
  return redactValueInternal(value, new WeakSet<object>());
}

function redactValueInternal(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === "string") {
    return redactText(value);
  }
  if (typeof value === "bigint") {
    // JSON.stringify throws on a BigInt, so it never reaches the sink.
    return value.toString();
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? INVALID_DATE : value.toISOString();
  }
  if (value instanceof Error) {
    return { name: value.name, message: redactText(value.message) };
  }
  if (seen.has(value)) {
    return CIRCULAR;
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry) => redactValueInternal(entry, seen));
    }
    if (value instanceof Map) {
      const entries: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const [key, entry] of value) {
        const name = String(key);
        // A `toJSON` key would be invoked by JSON.stringify after redaction and
        // could re-emit a payload the allow list already removed.
        if (name === "toJSON") {
          continue;
        }
        // A Map entry carries its own key names, so the allow list applies to
        // them exactly as it applies to an object property.
        entries[name] = isAllowedKey(name) ? redactValueInternal(entry, seen) : REDACTED;
      }
      return entries;
    }
    if (value instanceof Set) {
      return [...value].map((entry) => redactValueInternal(entry, seen));
    }
    const entries: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      // A `toJSON` key would be invoked by JSON.stringify after redaction and
      // could re-emit a payload the allow list already removed.
      if (key === "toJSON") {
        continue;
      }
      entries[key] = isAllowedKey(key) ? redactValueInternal(entry, seen) : REDACTED;
    }
    return entries;
  } finally {
    seen.delete(value);
  }
}

/** A structured logger that emits one JSON line per call. */
export interface Logger {
  debug(event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

/**
 * Creates a logger that writes one redacted JSON line per call to `sink`.
 *
 * The line carries a timestamp, a level, a dotted event name, and the redacted
 * fields. The logger's own `ts`, `level`, and `event` are written last, so a
 * field cannot overwrite them.
 */
export function createLogger(sink: (line: string) => void): Logger {
  const emit = (level: LogLevel, event: string, fields?: Record<string, unknown>): void => {
    const redacted = redactValue(fields ?? {}) as Record<string, unknown>;
    sink(
      JSON.stringify({
        ...redacted,
        ts: new Date().toISOString(),
        level,
        event: redactText(event).slice(0, MAX_EVENT_LENGTH),
      }),
    );
  };

  return {
    debug: (event, fields) => emit("debug", event, fields),
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
  };
}
