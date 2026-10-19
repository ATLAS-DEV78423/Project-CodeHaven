/**
 * Redaction rules and the structured logger.
 *
 * Two independent rules keep private data out of a log line:
 *
 * 1. A denied key is replaced wholesale, whatever its value.
 * 2. A secret-shaped value is replaced even when it hides under an innocent key.
 *
 * Repository source, prompts, transcripts, environment values, provider
 * credentials, and invite tokens must never reach a log line.
 */

/** The placeholder that replaces every redacted value. */
export const REDACTED = "[redacted]";

// Value-level redaction is best-effort: it catches known credential shapes, not
// every secret. The key deny list below is the primary defense. AWS secret
// access keys have no distinctive shape and are covered only by the deny list.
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
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
];

const DENIED_KEYS = new Set([
  "prompt",
  "source",
  "sources",
  "content",
  "contents",
  "snippet",
  "transcript",
  "diff",
  "env",
  "environment",
  "secret",
  "secrets",
  "token",
  "tokens",
  "password",
  "passwd",
  "credential",
  "credentials",
  "apikey",
  "api_key",
  "authorization",
  "cookie",
  "privatekey",
  "sshkey",
  "passphrase",
  "command",
  "commandline",
]);

/** Maximum length of an event name in a log line. */
const MAX_EVENT_LENGTH = 64;

type LogLevel = "debug" | "info" | "warn" | "error";

/**
 * Removes secret-shaped values and home directories from a string.
 *
 * Every occurrence of every pattern is replaced, not just the first one: a line
 * carrying two keys must not leak the second.
 */
export function redactText(text: string): string {
  let redacted = text;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    redacted = redacted.replace(new RegExp(pattern.source, `${pattern.flags}g`), REDACTED);
  }
  return redacted
    .replace(/(^|\s)\/home\/[^/\s]+/g, "$1[home]")
    .replace(/(^|\s)\/Users\/[^/\s]+/g, "$1[home]");
}

/**
 * Recursively redacts a value.
 *
 * Strings lose their secrets, denied keys lose their whole value, and the
 * input is never mutated.
 */
export function redactValue(value: unknown): unknown {
  if (typeof value === "string") {
    return redactText(value);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => redactValue(entry));
  }
  if (typeof value === "object" && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      // A `toJSON` key would be invoked by JSON.stringify after redaction and
      // could re-emit a payload the deny list already removed.
      if (key === "toJSON") {
        continue;
      }
      result[key] = DENIED_KEYS.has(key.toLowerCase()) ? REDACTED : redactValue(entry);
    }
    return result;
  }
  return value;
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
        event: event.slice(0, MAX_EVENT_LENGTH),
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
