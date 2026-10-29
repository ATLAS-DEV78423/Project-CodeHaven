/// <reference types="node" />
import assert from "node:assert/strict";
import test from "node:test";
import { jsonLines, MAX_NDJSON_LINE, NdjsonError } from "../src/ndjson.ts";

/** A stream from the pieces a provider actually writes, in these chunk boundaries. */
const chunksOf = (pieces: readonly string[]): AsyncIterable<string> => ({
  async *[Symbol.asyncIterator]() {
    for (const piece of pieces) {
      yield piece;
    }
  },
});

const collect = async (pieces: readonly string[]): Promise<unknown[]> => {
  const values: unknown[] = [];
  for await (const value of jsonLines(chunksOf(pieces))) {
    values.push(value);
  }
  return values;
};

test("a line split across chunks is one value, in order", async () => {
  // The classic failure: `{"a"` then `:1}\n`. Buffering the tail is what makes
  // this one event rather than a lost one.
  const values = await collect(['{"a"', ":1}\n", '{"b":2}\n']);
  assert.deepEqual(values, [{ a: 1 }, { b: 2 }]);
});

test("several lines in one chunk are all read, and blank lines are skipped", async () => {
  const values = await collect(['{"a":1}\n\n{"b":2}\n\n']);
  assert.deepEqual(values, [{ a: 1 }, { b: 2 }]);
});

test("a CRLF line is read the same as an LF line", async () => {
  assert.deepEqual(await collect(['{"a":1}\r\n']), [{ a: 1 }]);
});

test("a final line without a newline is still read", async () => {
  // A process that exits right after its last write is ordinary; dropping that
  // value would lose the ending of the run.
  assert.deepEqual(await collect(['{"a":1}\n{"b":2}']), [{ a: 1 }, { b: 2 }]);
});

test("a line that is not JSON is refused, and its content is not echoed", async () => {
  await assert.rejects(
    () => collect(['not json at all\n']),
    (error: unknown) =>
      error instanceof NdjsonError &&
      error.message === "a provider line is not JSON",
  );

  // The same for a line that carries something sensitive: the error names no
  // part of it, because a provider's line can hold source, a prompt or a token.
  await assert.rejects(
    () => collect(['{"prompt":"the user\u0027s private notes"}\n{broken\n']),
    (error: unknown) => error instanceof NdjsonError && !error.message.includes("private"),
  );
});

test("a line longer than the bound is refused instead of buffered", async () => {
  const huge = `{"a":"${"x".repeat(MAX_NDJSON_LINE)}"}\n`;
  await assert.rejects(
    () => collect([huge]),
    (error: unknown) =>
      error instanceof NdjsonError &&
      error.message === "a provider line is longer than this reader will hold",
  );
});

test("an empty stream yields nothing and does not throw", async () => {
  assert.deepEqual(await collect([]), []);
  assert.deepEqual(await collect(["", "\n", "\r\n"]), []);
});
