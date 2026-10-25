/// <reference types="node" />
import { MEMORY_SECRET_PATTERN } from "@codehaven/contracts";

/**
 * What text the index may hold, and in what shape.
 *
 * THE DECISION F1 DEFERRED
 *
 * `scan.ts` stores a path, a hash, a size and an mtime, and says in as many words
 * that retrieval will one day need text and will have to decide deliberately what
 * text it may keep. This is that decision, and it is three rules:
 *
 *   **Text follows the read decision.** A file is chunked only if the scan already
 *   agreed to read it, so the ignore list (secrets by name, binaries, oversized
 *   files, dependency directories) is the first gate and it is not re-implemented
 *   here. What this module adds is the second gate: a file whose bytes are not
 *   UTF-8 text is refused even when its extension says otherwise, because a
 *   `.txt` full of NULs is a binary that lied about its name.
 *
 *   **A chunk that looks like a credential is not stored.** The ignore list catches
 *   secrets by *name* — `.env`, `*.pem`, `.ssh/`. It cannot catch a literal API key
 *   pasted into a `.ts` file, which is the shape a leak actually takes. So every
 *   chunk is screened with the same pattern the memory fabric uses for statements,
 *   and a chunk that trips it is withheld and counted rather than quietly written
 *   into a cache that a prompt will later read from. The refusal is reported, not
 *   silent: "your file is not searchable" is a different answer from "there were no
 *   matches", and the caller can tell them apart.
 *
 *   **A chunk is a line range, never a split line.** A hit reports
 *   `startLine`/`endLine`, and those numbers are only useful if a human can open
 *   the file and find what the excerpt said. So a chunk closes early when it grows
 *   past the character target, and a single minified line stays one line. The
 *   per-file byte cap already bounds the worst case; splitting a line would buy
 *   nothing and cost the property that makes a hit checkable.
 *
 * SYMBOLS ARE LEXICAL, AND SAY SO
 *
 * There is no parser here and there will not be one: a parser per language is a
 * dependency per language and a failure mode per grammar. What is here is a closed
 * list of declaration shapes that are unambiguous at the start of a line, matched
 * after comments are skipped. It will miss a symbol declared in a way nobody writes
 * and it will not understand scope. That is the honest trade for a cache whose
 * symbol index exists to make "where is `createGitPort` defined" cheap.
 */

/** Lines per chunk before a new chunk starts. */
export const CHUNK_LINES = 40;

/**
 * The character count a chunk closes at — a target, not a cap.
 *
 * A chunk ends when the next line would push it past this, so the only chunk that
 * can exceed it is one holding a single line longer than it.
 */
export const CHUNK_CHARS = 4_000;

/** One line range of one file, with its text. */
export type IndexChunk = {
  /** 1-based, inclusive. */
  readonly startLine: number;
  /** 1-based, inclusive. */
  readonly endLine: number;
  readonly text: string;
};

export type SymbolKind =
  | "function"
  | "class"
  | "interface"
  | "type"
  | "enum"
  | "variable"
  | "method"
  | "struct"
  | "trait"
  | "module";

/** A declaration found by shape, on the line it starts on. */
export type IndexSymbol = {
  readonly name: string;
  readonly kind: SymbolKind;
  /** 1-based. */
  readonly line: number;
};

/** Why a chunk was read but not stored. */
export type WithheldChunk = {
  readonly startLine: number;
  readonly reason: "credential_shaped";
};

export type ChunkResult = {
  readonly chunks: readonly IndexChunk[];
  readonly symbols: readonly IndexSymbol[];
  /** Chunks refused before they reached the store. */
  readonly withheld: readonly WithheldChunk[];
  /**
   * False when the bytes are not UTF-8 text, in which case nothing was chunked.
   *
   * A file can be indexed (hashed, listed) and still be unsearchable, and the
   * caller needs to be able to say which.
   */
  readonly textual: boolean;
};

/**
 * Whether these bytes are text the index may keep.
 *
 * Two refusals, both cheap and both about not guessing: a NUL byte means binary
 * whatever the extension claims, and a UTF-8 decode that produces a replacement
 * character means the bytes are not the text they pretend to be. A file that
 * decodes cleanly is text even if it is a language nobody here understands.
 */
const isTextual = (bytes: Uint8Array): boolean => {
  for (const byte of bytes) {
    if (byte === 0) {
      return false;
    }
  }
  return !Buffer.from(bytes).toString("utf8").includes("\uFFFD");
};

/**
 * The words a lexical query and the index agree on.
 *
 * `createGitPort` becomes `create git port` on both sides, so a search for "git
 * port" finds a camelCase identifier and a search for the identifier finds the
 * words. Without this the FTS index sees `createGitPort` as one opaque token and
 * every code search that is not an exact identifier fails.
 *
 * `unicode61` treats `_` as punctuation, so snake_case splits for free; the
 * camelCase boundaries are the part SQLite cannot know about.
 */
export const lexicalTokens = (value: string): readonly string[] =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .map((token) => token.toLowerCase())
    .filter((token) => token.length > 0);

/** The body the FTS table indexes: the chunk's text, tokenized the same way. */
export const lexicalBody = (text: string): string => lexicalTokens(text).join(" ");

/**
 * A closed list of declaration shapes.
 *
 * Order matters: the first pattern that matches a line wins, so the specific
 * shapes (`export const x = () =>`) come before the general one (`const x =`).
 */
const SYMBOL_PATTERNS: readonly {
  readonly pattern: RegExp;
  readonly kind: SymbolKind;
}[] = [
  {
    pattern: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([\p{L}_$][\p{L}\p{N}_$]*)/u,
    kind: "class",
  },
  {
    pattern:
      /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?interface\s+([\p{L}_$][\p{L}\p{N}_$]*)/u,
    kind: "interface",
  },
  { pattern: /^\s*(?:export\s+)?type\s+([\p{L}_$][\p{L}\p{N}_$]*)\s*=/u, kind: "type" },
  { pattern: /^\s*(?:export\s+)?(?:const\s+)?enum\s+([\p{L}_$][\p{L}\p{N}_$]*)/u, kind: "enum" },
  {
    pattern:
      /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s+([\p{L}_$][\p{L}\p{N}_$]*)/u,
    kind: "function",
  },
  {
    pattern:
      /^\s*(?:export\s+)?(?:const|let|var)\s+([\p{L}_$][\p{L}\p{N}_$]*)\s*=\s*(?:async\s*)?(?:\(|function\b)/u,
    kind: "function",
  },
  {
    pattern: /^\s*(?:export\s+)?(?:const|let|var)\s+([\p{L}_$][\p{L}\p{N}_$]*)\s*[:=]/u,
    kind: "variable",
  },
  // Python
  { pattern: /^\s*(?:async\s+)?def\s+([\p{L}_][\p{L}\p{N}_]*)/u, kind: "function" },
  // Rust
  {
    pattern:
      /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([\p{L}_][\p{L}\p{N}_]*)/u,
    kind: "function",
  },
  { pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?struct\s+([\p{L}_][\p{L}\p{N}_]*)/u, kind: "struct" },
  { pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?trait\s+([\p{L}_][\p{L}\p{N}_]*)/u, kind: "trait" },
  // Go
  { pattern: /^\s*func\s+(?:\([^)]*\)\s*)?([\p{L}_][\p{L}\p{N}_]*)/u, kind: "function" },
  { pattern: /^\s*type\s+([\p{L}_][\p{L}\p{N}_]*)\s+(?:struct|interface)\b/u, kind: "type" },
  // Java / C# members
  {
    pattern:
      /^\s*(?:public|private|protected|internal)\s+(?:static\s+|final\s+|abstract\s+|sealed\s+|partial\s+|override\s+|async\s+)*[\w<>[\],.\s?]+\s+([\p{L}_][\p{L}\p{N}_]*)\s*\(/u,
    kind: "method",
  },
];

/**
 * A comment line cannot declare anything, and matching one would put a symbol in
 * the index that no definition corresponds to.
 *
 * This is a line-prefix test rather than a lexer: a `//` inside a string on a line
 * that starts with code is not a comment, and a declaration inside a block comment
 * that does not start with `*` is still indexed. Both are accepted costs of not
 * having a lexer here.
 */
const isCommentLine = (line: string): boolean => {
  const trimmed = line.trimStart();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("--")
  );
};

const symbolOf = (line: string, lineNumber: number): IndexSymbol | undefined => {
  if (isCommentLine(line)) {
    return undefined;
  }
  for (const { pattern, kind } of SYMBOL_PATTERNS) {
    const match = pattern.exec(line);
    const name = match?.[1];
    if (name !== undefined && name.length > 0) {
      return { name, kind, line: lineNumber };
    }
  }
  return undefined;
};

const splitLines = (text: string): readonly string[] => {
  if (text === "") {
    return [];
  }
  const normalized = text.includes("\r\n") ? text.replace(/\r\n/g, "\n") : text;
  const lines = normalized.split("\n");
  // A file ending in a newline has a trailing empty element that is not a line.
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
};

/**
 * Split `text` into line-range chunks.
 *
 * Deterministic: the same text produces the same chunks in the same order, which
 * is what lets a reindex write only what changed and lets a test assert on ranges.
 */
const chunkLines = (lines: readonly string[]): readonly IndexChunk[] => {
  const chunks: IndexChunk[] = [];
  let buffer: string[] = [];
  let startLine = 1;
  let characters = 0;

  const flush = (endLine: number): void => {
    if (buffer.length === 0) {
      return;
    }
    chunks.push({ startLine, endLine, text: buffer.join("\n") });
    buffer = [];
    characters = 0;
  };

  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    if (buffer.length === 0) {
      startLine = lineNumber;
    } else if (buffer.length >= CHUNK_LINES || characters + line.length + 1 > CHUNK_CHARS) {
      flush(lineNumber - 1);
      startLine = lineNumber;
    }
    buffer.push(line);
    characters += line.length + 1;
  });

  flush(lines.length);
  return chunks;
};

/**
 * Read `bytes` as a file at `path`, and return what may be stored about it.
 *
 * `path` is accepted for the symbol scan's sake and for the caller's log; it is
 * never used to read anything, because reading is `scan.ts`'s decision and this
 * function is handed the result of it.
 */
export const chunkFile = (options: {
  readonly path: string;
  readonly bytes: Uint8Array;
}): ChunkResult => {
  if (!isTextual(options.bytes)) {
    return { chunks: [], symbols: [], withheld: [], textual: false };
  }

  const text = Buffer.from(options.bytes).toString("utf8");
  const lines = splitLines(text);

  const symbols: IndexSymbol[] = [];
  lines.forEach((line, index) => {
    const symbol = symbolOf(line, index + 1);
    if (symbol !== undefined) {
      symbols.push(symbol);
    }
  });

  const chunks: IndexChunk[] = [];
  const withheld: WithheldChunk[] = [];

  for (const chunk of chunkLines(lines)) {
    // The screen runs on the chunk about to be stored, not on the file: one key in
    // a 4,000-line file should cost one chunk, not the whole file's searchability.
    if (MEMORY_SECRET_PATTERN.test(chunk.text)) {
      withheld.push({ startLine: chunk.startLine, reason: "credential_shaped" });
      continue;
    }
    chunks.push(chunk);
  }

  return { chunks, symbols, withheld, textual: true };
};
