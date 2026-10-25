/// <reference types="node" />
import assert from "node:assert/strict";
import test from "node:test";
import { CHUNK_LINES, chunkFile, lexicalTokens } from "../src/chunk.ts";

/**
 * The chunker, against strings rather than files.
 *
 * Everything here is a property of the bytes: which line ranges come back, what is
 * refused, and what a declaration looks like. A file would add a filesystem to the
 * question and answer none of it.
 */

const bytesOf = (text: string): Buffer => Buffer.from(text, "utf8");

/** `count` numbered lines, each one a valid declaration so symbols are visible. */
const numbered = (count: number, from = 1): string =>
  `${Array.from({ length: count }, (_, index) => `const value${from + index} = ${from + index};`).join("\n")}\n`;

test("chunks are line ranges that cover the file once, in order", () => {
  const result = chunkFile({ path: "a.ts", bytes: bytesOf(numbered(100)) });

  assert.equal(result.textual, true);
  assert.deepEqual(
    result.chunks.map((chunk) => [chunk.startLine, chunk.endLine]),
    [
      [1, CHUNK_LINES],
      [CHUNK_LINES + 1, CHUNK_LINES * 2],
      [CHUNK_LINES * 2 + 1, 100],
    ],
  );
  // The ranges are contiguous and start at 1: a gap would be a line the index
  // cannot return, and an overlap would be the same line twice.
  assert.equal(result.chunks[0]?.startLine, 1);
  assert.equal(result.chunks.at(-1)?.endLine, 100);
});

test("a chunk closes early when it grows past the character target, and never splits a line", () => {
  const long = "x".repeat(3_000);
  const result = chunkFile({ path: "a.ts", bytes: bytesOf(`${long}\n${long}\n${long}\n`) });

  // Each line is 3,000 characters, so the second one would push the chunk past
  // the target and the chunk closes before it.
  assert.deepEqual(
    result.chunks.map((chunk) => [chunk.startLine, chunk.endLine]),
    [
      [1, 1],
      [2, 2],
      [3, 3],
    ],
  );
  for (const chunk of result.chunks) {
    assert.equal(chunk.text.length, 3_000);
    assert.equal(chunk.text.includes("\n"), false);
  }
});

test("a single line longer than the target stays one chunk, because a hit reports a line range", () => {
  const line = "y".repeat(10_000);
  const result = chunkFile({ path: "a.ts", bytes: bytesOf(`${line}\n`) });

  assert.equal(result.chunks.length, 1);
  assert.equal(result.chunks[0]?.text.length, 10_000);
  assert.deepEqual([result.chunks[0]?.startLine, result.chunks[0]?.endLine], [1, 1]);
});

test("a chunk that looks like a credential is withheld, and the rest of the file is still stored", () => {
  // A key pasted into a source file is the shape the ignore list cannot catch:
  // the name says nothing, and the content is the only evidence.
  const text = `${numbered(CHUNK_LINES)}\nconst key = "sk-${"a".repeat(24)}";\n`;
  const result = chunkFile({ path: "config.ts", bytes: bytesOf(text) });

  assert.equal(result.chunks.length, 1);
  assert.equal(result.withheld.length, 1);
  assert.equal(result.withheld[0]?.reason, "credential_shaped");
  assert.equal(result.withheld[0]?.startLine, CHUNK_LINES + 1);
  assert.equal(
    result.chunks.some((chunk) => chunk.text.includes("sk-")),
    false,
  );
});

test("bytes with a NUL are not text, whatever the extension says", () => {
  const result = chunkFile({
    path: "notes.txt",
    bytes: Buffer.from([0x68, 0x69, 0x00, 0x74, 0x68, 0x65, 0x72, 0x65]),
  });

  assert.equal(result.textual, false);
  assert.deepEqual(result.chunks, []);
  assert.deepEqual(result.symbols, []);
});

test("bytes that do not decode as UTF-8 are not text", () => {
  const result = chunkFile({ path: "a.ts", bytes: Buffer.from([0xff, 0xfe, 0x41, 0x00]) });

  assert.equal(result.textual, false);
  assert.deepEqual(result.chunks, []);
});

test("an empty file is text with nothing in it", () => {
  const result = chunkFile({ path: "empty.ts", bytes: bytesOf("") });

  assert.equal(result.textual, true);
  assert.deepEqual(result.chunks, []);
  assert.deepEqual(result.symbols, []);
});

test("a CRLF file chunks by line, not by carriage return", () => {
  const result = chunkFile({ path: "a.ts", bytes: bytesOf("const a = 1;\r\nconst b = 2;\r\n") });

  assert.equal(result.chunks.length, 1);
  assert.equal(result.chunks[0]?.text.includes("\r"), false);
  assert.deepEqual(
    result.chunks[0]?.text.split("\n"),
    ["const a = 1;", "const b = 2;"],
  );
});

test("declarations are found on the line they start on", () => {
  const text = [
    "export function createGitPort(): GitPort {",
    "  return port;",
    "}",
    "",
    "export class Engine {",
    "}",
    "",
    "interface IndexStore {",
    "}",
    "",
    "type ReconcilePlan = {",
    "};",
    "",
    "export enum Color {",
    "}",
    "",
    "const chunkFile = (options) => options;",
    "",
    "export const MAX_FILES = 10;",
    "",
    "def main():",
    "",
    "pub fn run() {",
    "",
    "func handle() {",
  ].join("\n");

  const result = chunkFile({ path: "a.ts", bytes: bytesOf(text) });
  const found = result.symbols.map((symbol) => `${symbol.kind}:${symbol.name}@${symbol.line}`);

  assert.deepEqual(found, [
    "function:createGitPort@1",
    "class:Engine@5",
    "interface:IndexStore@8",
    "type:ReconcilePlan@11",
    "enum:Color@14",
    "function:chunkFile@17",
    "variable:MAX_FILES@19",
    "function:main@21",
    "function:run@23",
    "function:handle@25",
  ]);
});

test("a commented-out declaration is not a symbol", () => {
  const text = [
    "// export function removed() {",
    " * class Ghost {",
    "# def python_ghost():",
    "-- sql_ghost",
    "/* function blockGhost() { */",
  ].join("\n");

  assert.deepEqual(chunkFile({ path: "a.ts", bytes: bytesOf(text) }).symbols, []);
});

test("a name that only looks like a keyword is not a declaration", () => {
  const text = ["type = 5;", "classes = [];", "functionality();", "constantly();"].join("\n");

  // `type = 5` is an assignment to a variable called `type`, and `functionality()`
  // is a call: neither declares anything, and a symbol index that says otherwise
  // sends a reader to a line with no definition on it.
  assert.deepEqual(chunkFile({ path: "a.ts", bytes: bytesOf(text) }).symbols, []);
});

test("lexical tokens split camelCase and snake_case, because FTS5 cannot", () => {
  assert.deepEqual(lexicalTokens("createGitPort"), ["create", "git", "port"]);
  assert.deepEqual(lexicalTokens("content_hash"), ["content", "hash"]);
  assert.deepEqual(lexicalTokens("MAX_INDEXED_FILES"), ["max", "indexed", "files"]);
  assert.deepEqual(lexicalTokens("HTTPServer"), ["http", "server"]);
  assert.deepEqual(lexicalTokens("a  b\tc"), ["a", "b", "c"]);
  assert.deepEqual(lexicalTokens("---"), []);
});
