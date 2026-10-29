/// <reference types="node" />

/**
 * One JSON value per line, from a chunked stream.
 *
 * WHY THIS IS SHARED
 *
 * Two providers speak line-delimited JSON on stdout (`codex exec --json`, and
 * `claude --print --output-format stream-json`). The framing rule is the same for
 * both, and two copies of it would be two places to get a chunk boundary wrong —
 * the classic bug here is a line split across two reads, which silently drops one
 * event and shifts the rest.
 *
 * THE BOUND IS PART OF THE CONTRACT
 *
 * A provider is trusted to speak this protocol, not to be well behaved. A single
 * line without a newline would otherwise grow until the process runs out of
 * memory, so a line past `MAX_NDJSON_LINE` is refused instead of buffered: that
 * provider has stopped speaking JSONL, and refusing names the real fault. The
 * refused line is never echoed — a provider's line can carry source code.
 */

/** The longest line this reader will hold. Generous for an event, small for a mistake. */
export const MAX_NDJSON_LINE = 256 * 1024;

/** Raised when a stream is not the line-delimited JSON it claimed to be. */
export class NdjsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NdjsonError";
  }
}

/**
 * Parse a chunked stream into the JSON values it carries.
 *
 * Blank lines are skipped: a provider that ends a write with a newline is not
 * emitting an empty event. A line that is not JSON throws `NdjsonError` rather
 * than being skipped, because a silently skipped line is a lost event — and the
 * caller is the only place that can turn "this run cannot be read" into a fact
 * the surface shows.
 */
export async function* jsonLines(chunks: AsyncIterable<string>): AsyncGenerator<unknown> {
  let pending = "";
  for await (const chunk of chunks) {
    pending += chunk;
    // A chunk may carry several lines, or none complete yet.
    let newline = pending.indexOf("\n");
    while (newline !== -1) {
      // The bound applies to a complete line too: a provider that wrote a
      // megabyte before its newline is the same fault as one that never writes
      // the newline, and holding it to find out is the thing being refused.
      if (newline > MAX_NDJSON_LINE) {
        throw new NdjsonError("a provider line is longer than this reader will hold");
      }
      const line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      const parsed = parseLine(line);
      if (parsed !== undefined) {
        yield parsed;
      }
      newline = pending.indexOf("\n");
    }
    if (pending.length > MAX_NDJSON_LINE) {
      throw new NdjsonError("a provider line is longer than this reader will hold");
    }
  }
  // The last line may arrive without a trailing newline: a process that exits
  // right after writing its final event is ordinary, and dropping that event
  // would lose the ending.
  if (pending.trim() !== "") {
    const parsed = parseLine(pending);
    if (parsed !== undefined) {
      yield parsed;
    }
  }
}

/** One line's value, or `undefined` for the blank line a writer may leave. */
const parseLine = (line: string): unknown => {
  const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line;
  if (trimmed.trim() === "") {
    return undefined;
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // The line is not echoed: it can carry source, a prompt or a credential.
    throw new NdjsonError("a provider line is not JSON");
  }
};
