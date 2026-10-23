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
export declare const REDACTED = "[redacted]";
/**
 * Removes secret-shaped values and home directories from a string.
 *
 * Every occurrence of every pattern is replaced, not just the first one: a line
 * carrying two keys must not leak the second.
 */
export declare function redactText(text: string): string;
/**
 * Recursively redacts a value.
 *
 * A key on the allow list keeps its value, redacted by shape; every other key
 * loses its whole value. The input is never mutated.
 */
export declare function redactValue(value: unknown): unknown;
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
export declare function createLogger(sink: (line: string) => void): Logger;
//# sourceMappingURL=logging.d.ts.map