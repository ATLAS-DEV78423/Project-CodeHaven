/// <reference types="node" />
import { createHash } from "node:crypto";
import type { IndexHit } from "@codehaven/contracts";
import { type IndexChunk, lexicalTokens } from "./chunk.ts";
import type { IndexStore, SymbolMatch } from "./store.ts";

/**
 * Retrieval: what a query may find, why it found it, and how much of it may leave
 * the index.
 *
 * FOUR REASONS, EACH ONE CHECKABLE
 *
 * `indexHitSchema` already enumerates the reasons a hit may carry, and this module
 * produces four of the five:
 *
 *   `exact_path`   the query names the file
 *   `symbol`       the query names a declaration, and the index knows its line
 *   `name_match`   the query names part of a file name
 *   `fts`          the query's words appear in the text
 *
 * `recent_session` is not produced here: this index knows nothing about sessions,
 * and inventing a reason it cannot support would make every reason mean less.
 *
 * The reason is not a label added after the fact — it is the order the hits are
 * ranked in, so a file the user named by path outranks a file that merely mentions
 * the same word, and the UI can say *why* each line is in the prompt.
 *
 * THE QUERY IS PARSED, NOT PASSED THROUGH
 *
 * FTS5's MATCH takes an expression language, and handing it a user's string is how
 * a query with a `-`, a `"`, or a bare `NEAR(` becomes a SQL error instead of a
 * search. So the query is reduced to tokens — letters and digits, camelCase split —
 * and the expression is rebuilt from those tokens alone. A query that reduces to
 * nothing returns no hits rather than an exception, because "you searched for
 * punctuation" is not a crash.
 *
 * THE EXCERPT IS BOUNDED TWICE
 *
 * A window of lines around the match, and then a hard character cap, because the
 * contract says `excerpt` is at most 2000 characters and a prompt budget that
 * trusts a cache to respect it is not a budget. The hit's line range describes the
 * excerpt that was actually returned, so a reader can open the file at those lines
 * and find the text.
 */

/** The most hits one query returns unless the caller asks for fewer. */
export const MAX_SEARCH_HITS = 50;

/** The contract's cap on `indexHitSchema.excerpt`. */
export const MAX_EXCERPT_CHARS = 2_000;

/** Lines of context above the matched line. */
const EXCERPT_LINES_BEFORE = 6;

/** Lines of context below it. */
const EXCERPT_LINES_AFTER = 12;

/** The contract's cap on `indexHitSchema.id`. */
const MAX_HIT_ID = 128;

/**
 * Ranking order. The index's opinion of what is relevant, stated once, in a table
 * a test can read.
 *
 * A declaration outranks a file name on purpose: a symbol points at a line, and a
 * file name only points at a file. A file the user named by path outranks both,
 * because it is the one case where the user has already told the index what they
 * want.
 *
 * A PATH-SHAPED QUERY IS ANSWERED WITH FILES FIRST
 *
 * `store.ts` is a file, and it is also the name of a variable in half the tests in
 * this repository. When the query contains a separator or ends in an extension the
 * user is naming a file, so the file wins — the same query without those marks is
 * a word search, and the declaration wins.
 */
const reasonOrder = (pathShaped: boolean): Readonly<Record<IndexHit["reason"], number>> =>
  pathShaped
    ? { exact_path: 0, name_match: 1, symbol: 2, fts: 3, recent_session: 4 }
    : { exact_path: 0, symbol: 1, name_match: 2, fts: 3, recent_session: 4 };

/** Whether a query is naming a file rather than searching for a word. */
const isPathShaped = (value: string): boolean =>
  value.includes("/") || /\.[a-z0-9]{1,6}$/i.test(value);

export type SearchOptions = {
  readonly store: IndexStore;
  readonly query: string;
  readonly limit?: number;
};

type Candidate = {
  readonly reason: IndexHit["reason"];
  /** Only meaningful inside one reason: a symbol's exactness, or an `fts` score. */
  readonly score: number;
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly contentHash: string;
  readonly excerpt: string;
};

const compareText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** A term that can be quoted inside an FTS5 expression without escaping anything. */
const isSafeToken = (token: string): boolean => /^[\p{L}\p{N}]+$/u.test(token);

/**
 * The FTS5 expression for a set of terms: each one quoted and prefix-matched,
 * joined with OR.
 *
 * Prefix matching is the useful default for code: a query for `reconc` should find
 * `reconcile`, and a query for `git` should find `createGitPort` once the body has
 * been split into words.
 */
const matchExpressionOf = (terms: readonly string[]): string =>
  terms
    .filter(isSafeToken)
    .map((term) => `"${term}"*`)
    .join(" OR ");

/**
 * The lines an excerpt covers, bounded by context and then by characters.
 *
 * `targetLine` is 1-based and is clamped into the chunk, so a caller that asks
 * about a line the chunk does not contain gets the nearest window rather than an
 * empty excerpt.
 */
const excerptAt = (
  chunk: IndexChunk,
  targetLine: number,
): { readonly excerpt: string; readonly startLine: number; readonly endLine: number } => {
  const lines = chunk.text.split("\n");
  const offset = Math.min(Math.max(targetLine - chunk.startLine, 0), lines.length - 1);
  const from = Math.max(0, offset - EXCERPT_LINES_BEFORE);
  const to = Math.min(lines.length, offset + EXCERPT_LINES_AFTER + 1);

  let excerpt = lines.slice(from, to).join("\n");
  if (excerpt.length > MAX_EXCERPT_CHARS) {
    const cut = excerpt.lastIndexOf("\n", MAX_EXCERPT_CHARS);
    excerpt = cut > 0 ? excerpt.slice(0, cut) : excerpt.slice(0, MAX_EXCERPT_CHARS);
  }

  const startLine = chunk.startLine + from;
  // The range describes what was returned, not what was considered: a truncated
  // excerpt covers fewer lines, and saying otherwise would send a reader past the
  // end of the text they were shown.
  const endLine = startLine + excerpt.split("\n").length - 1;
  return { excerpt, startLine, endLine };
};

/**
 * A stable id for a hit.
 *
 * Readable when it fits in the contract's 128 characters, hashed when it does not:
 * a deep path with a long range is not rare, and a truncated readable id would
 * collide two different hits of the same file.
 */
const idOf = (path: string, startLine: number, endLine: number): string => {
  const readable = `${path}#${startLine}-${endLine}`;
  if (readable.length <= MAX_HIT_ID) {
    return readable;
  }
  return `hit-${createHash("sha256").update(readable, "utf8").digest("hex").slice(0, 32)}`;
};

/** The line in `chunk` where one of the query's terms appears, if any. */
const matchedLineOf = (chunk: IndexChunk, terms: readonly string[]): number => {
  const lines = chunk.text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) {
      continue;
    }
    const tokens = lexicalTokens(line);
    if (terms.some((term) => tokens.includes(term))) {
      return chunk.startLine + index;
    }
  }
  return chunk.startLine;
};

const candidateFromChunk = (options: {
  readonly reason: IndexHit["reason"];
  readonly score: number;
  readonly path: string;
  readonly contentHash: string;
  readonly chunk: IndexChunk;
  readonly targetLine: number;
}): Candidate => {
  const { excerpt, startLine, endLine } = excerptAt(options.chunk, options.targetLine);
  return {
    reason: options.reason,
    score: options.score,
    path: options.path,
    startLine,
    endLine,
    contentHash: options.contentHash,
    excerpt,
  };
};

/** The chunk a line belongs to, or the file's first chunk when it has none. */
const chunkFor = (store: IndexStore, path: string, line: number): IndexChunk | undefined =>
  store.chunkAt(path, line) ?? store.chunksOf(path)[0];

/**
 * Rank the candidates, drop the ones that describe the same range twice, and cut
 * to the limit.
 *
 * Dedupe keeps the better reason: a file matched by path *and* by text is one hit
 * that says "you asked for this file", not two hits that say the same thing.
 */
const rank = (
  candidates: readonly Candidate[],
  limit: number,
  order: Readonly<Record<IndexHit["reason"], number>>,
): readonly IndexHit[] => {
  const ordered = [...candidates].sort((left, right) => {
    const byReason = order[left.reason] - order[right.reason];
    if (byReason !== 0) {
      return byReason;
    }
    const byScore = left.score - right.score;
    if (byScore !== 0) {
      return byScore;
    }
    const byPath = compareText(left.path, right.path);
    return byPath !== 0 ? byPath : left.startLine - right.startLine;
  });

  const seen = new Set<string>();
  const hits: IndexHit[] = [];

  for (const candidate of ordered) {
    const id = idOf(candidate.path, candidate.startLine, candidate.endLine);
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    hits.push({
      id,
      path: candidate.path,
      startLine: candidate.startLine,
      endLine: candidate.endLine,
      contentHash: candidate.contentHash,
      reason: candidate.reason,
      excerpt: candidate.excerpt,
    });
    if (hits.length >= limit) {
      break;
    }
  }

  return hits;
};

/** The query with Windows separators and a leading `./` removed, lowercased. */
const pathQueryOf = (query: string): string =>
  query
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .toLowerCase();

/**
 * Search the index for `query`.
 *
 * Synchronous, because SQLite is: a caller on the extension's hot path should not
 * have to await a cache lookup, and the caller that has to await is the one reading
 * files to fill the cache in the first place.
 */
export const searchIndex = (options: SearchOptions): readonly IndexHit[] => {
  const limit = Math.min(Math.max(options.limit ?? MAX_SEARCH_HITS, 1), MAX_SEARCH_HITS * 10);
  const pathQuery = pathQueryOf(options.query);
  // A one-character token is not a query: it matches nearly every line in the
  // repository and ranks nothing, so it is dropped rather than answered.
  const terms = [...new Set(lexicalTokens(options.query))].filter((term) => term.length >= 2);
  /**
   * The identifier a query spells when its words are put back together.
   *
   * `createGitPort` is one identifier that the tokenizer splits into three words.
   * Searching the words alone finds `createDurableDelivery` — a symbol that shares
   * one word and nothing else — so the joined form is searched too, and a symbol
   * that matches it exactly outranks one that merely shares a word.
   */
  const joined = terms.join("");
  const symbolQueries = [...new Set([joined, ...terms])].filter((term) => term.length >= 2);

  if (pathQuery === "" && terms.length === 0) {
    return [];
  }

  const candidates: Candidate[] = [];
  const files = options.store.files();
  const pathShaped = isPathShaped(pathQuery);
  // The last segment of a path query: `packages/src/store.ts` names `store.ts`, and
  // matching the whole path against every file's words would return every
  // `index.ts` in the repository because `index` is one of the query's tokens.
  const baseQuery = pathQuery.slice(pathQuery.lastIndexOf("/") + 1);

  for (const file of files) {
    const lower = file.path.toLowerCase();
    const base = lower.slice(lower.lastIndexOf("/") + 1);
    const stem = base.includes(".") ? base.slice(0, base.lastIndexOf(".")) : base;

    const namedByPath =
      pathQuery !== "" && (lower === pathQuery || lower.endsWith(`/${pathQuery}`));
    const namedByFile = pathShaped
      ? base === baseQuery
      : terms.includes(stem) || terms.some((term) => stem.includes(term));

    if (!namedByPath && !namedByFile) {
      continue;
    }

    const chunk = chunkFor(options.store, file.path, 1);
    if (chunk === undefined) {
      continue;
    }
    candidates.push(
      candidateFromChunk({
        reason: namedByPath ? "exact_path" : "name_match",
        score: 0,
        path: file.path,
        contentHash: file.contentHash,
        chunk,
        targetLine: 1,
      }),
    );
  }

  for (const symbol of options.store.symbolsMatching(symbolQueries, limit) as readonly SymbolMatch[]) {
    const chunk = chunkFor(options.store, symbol.path, symbol.line);
    if (chunk === undefined) {
      continue;
    }
    const name = symbol.name.toLowerCase();
    // 0 is the identifier the user spelled, 1 is an identifier that starts with
    // it, 2 is a symbol that shares one of its words.
    const score = name === joined || terms.includes(name) ? 0 : name.startsWith(joined) ? 1 : 2;
    candidates.push(
      candidateFromChunk({
        reason: "symbol",
        score,
        path: symbol.path,
        contentHash: symbol.contentHash,
        chunk,
        targetLine: symbol.line,
      }),
    );
  }

  const expression = matchExpressionOf(terms);
  if (expression !== "") {
    for (const match of options.store.searchText(expression, limit)) {
      candidates.push(
        candidateFromChunk({
          reason: "fts",
          score: match.score,
          path: match.path,
          contentHash: match.contentHash,
          chunk: { startLine: match.startLine, endLine: match.endLine, text: match.text },
          targetLine: matchedLineOf(
            { startLine: match.startLine, endLine: match.endLine, text: match.text },
            terms,
          ),
        }),
      );
    }
  }

  return rank(candidates, limit, reasonOrder(pathShaped));
};
