/// <reference types="node" />
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { type IndexChunk, type IndexSymbol, lexicalBody } from "./chunk.ts";
import type { IndexedFile } from "./scan.ts";

/**
 * The local index store: one SQLite file, the files it knows, the text it may
 * keep, and a schema version.
 *
 * WHY `node:sqlite` AND NOT A NATIVE PACKAGE
 *
 * The index is a cache. Its entire content is a function of the checkout plus this
 * package, so losing it costs a rescan and nothing else — which is exactly the
 * property that makes a runtime-provided, still-experimental SQLite acceptable
 * here and unacceptable for anything durable. A native dependency (`better-sqlite3`
 * and friends) would mean a rebuild per Node ABI, a prebuilt binary per platform,
 * and a class of "works on my machine" that this repository has already paid for
 * once with the bridge. If `node:sqlite` changes shape, `INDEX_SCHEMA_VERSION`
 * changes with it and the cache is rebuilt.
 *
 * WHY THE SCHEMA VERSION IS IN THE FILE
 *
 * A cache written by an older build is not a cache with old data; it is a cache
 * with the wrong shape. On a version mismatch the tables are dropped and rebuilt
 * empty rather than migrated: there is nothing in them worth migrating. Version 2
 * added the chunks and symbols, and a version-1 cache has neither.
 *
 * WHAT THIS STORE HOLDS, AND WHAT IT STILL REFUSES
 *
 * F1's version of this file said it held no file content, and that retrieval would
 * have to decide deliberately what text it may keep. `chunk.ts` is that decision:
 * text from files the scan already agreed to read, screened for credentials, in
 * line ranges, with non-text refused. This file is the storage half — it holds the
 * chunks it is handed and does not read a file, decide a boundary, or screen a
 * secret itself. A caller that hands it a private key gets a private key in a
 * cache, which is why the only caller is `reindex`, which goes through `chunk.ts`.
 *
 * THE FTS TABLE IS CONTENTLESS ON PURPOSE
 *
 * `chunk_fts` stores the tokenized body and no copy of it (`content=''`), and the
 * excerpt a hit carries comes from `index_chunks.text` — the original bytes, not
 * the tokenized form. Storing the text twice would double the cache to make the
 * same query faster by nothing. `contentless_delete=1` is what lets a changed file
 * have its old rows deleted by rowid rather than by replaying the old text.
 */

/** Bump when the tables change shape. A mismatch drops and rebuilds. */
export const INDEX_SCHEMA_VERSION = 2;

/** One row of a lexical match: a chunk, and how well it scored. */
export type ChunkMatch = {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly text: string;
  readonly contentHash: string;
  /** `bm25` — lower is a better match. */
  readonly score: number;
};

/** One row of a symbol match. */
export type SymbolMatch = {
  readonly path: string;
  readonly name: string;
  readonly kind: string;
  readonly line: number;
  readonly contentHash: string;
};

export type IndexStore = {
  /** Insert or replace the given files, and nothing else. */
  readonly upsert: (files: readonly IndexedFile[]) => void;
  /** Delete every row whose path is not in `present`. Returns how many went. */
  readonly removeMissing: (present: readonly string[]) => number;
  /** Every indexed file, in path order. */
  readonly files: () => readonly IndexedFile[];
  readonly get: (path: string) => IndexedFile | undefined;
  /** A value from the metadata table — the indexed head lives here. */
  readonly meta: (key: string) => string | undefined;
  readonly setMeta: (key: string, value: string) => void;

  /**
   * Replace every chunk and symbol of one file, in one transaction.
   *
   * Replace rather than merge: a file whose content changed has a different line
   * count, so a chunk that survived would be a chunk of a file version that no
   * longer exists. Deleting first also makes the write idempotent.
   */
  readonly replaceChunks: (
    path: string,
    contentHash: string,
    chunks: readonly IndexChunk[],
    symbols: readonly IndexSymbol[],
  ) => void;
  /** Drop the chunks and symbols of the given paths. Returns how many chunks went. */
  readonly deleteChunks: (paths: readonly string[]) => number;
  /**
   * Drop chunks and symbols whose file is no longer indexed.
   *
   * `reindex` writes chunks before rows so a crash leaves invisible garbage rather
   * than a searchable path the index does not list; this is the sweep that clears
   * that garbage on the next run.
   */
  readonly pruneOrphans: () => number;
  readonly chunksOf: (path: string) => readonly IndexChunk[];
  /** The chunk of `path` whose line range contains `line`, if any. */
  readonly chunkAt: (path: string, line: number) => IndexChunk | undefined;
  readonly chunkCount: () => number;

  /**
   * Lexical search. `match` is an FTS5 expression the caller has already built
   * from sanitized tokens — this store does not parse a user's query.
   */
  readonly searchText: (match: string, limit: number) => readonly ChunkMatch[];
  /** Symbols whose lowercased name equals or starts with any of `terms`. */
  readonly symbolsMatching: (terms: readonly string[], limit: number) => readonly SymbolMatch[];
  readonly close: () => void;
};

type FileRow = {
  readonly path: string;
  readonly content_hash: string;
  readonly size: number;
  readonly modified_at: number;
};

type ChunkRow = {
  readonly path: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly text: string;
  readonly content_hash: string;
  readonly score: number;
};

type SymbolRow = {
  readonly path: string;
  readonly name: string;
  readonly kind: string;
  readonly line: number;
  readonly content_hash: string;
};

const DDL = `
create table if not exists index_meta (
  key text primary key,
  value text not null
);

create table if not exists indexed_files (
  path text primary key,
  content_hash text not null,
  size integer not null,
  modified_at integer not null,
  indexed_at integer not null
);

create index if not exists indexed_files_hash_idx on indexed_files (content_hash);

create table if not exists index_chunks (
  id integer primary key,
  path text not null,
  chunk_index integer not null,
  start_line integer not null,
  end_line integer not null,
  content_hash text not null,
  text text not null
);

create index if not exists index_chunks_path_idx on index_chunks (path);

create virtual table if not exists chunk_fts using fts5(
  body,
  content='',
  contentless_delete=1,
  tokenize='unicode61'
);

create table if not exists index_symbols (
  path text not null,
  name text not null,
  name_lower text not null,
  kind text not null,
  line integer not null,
  content_hash text not null,
  primary key (path, name, line)
);

create index if not exists index_symbols_name_idx on index_symbols (name_lower);
`;

/** Dropped in this order: the FTS table references the chunks by rowid. */
const DROP = `
drop table if exists chunk_fts;
drop table if exists index_chunks;
drop table if exists index_symbols;
drop table if exists indexed_files;
drop table if exists index_meta;
`;

const toFile = (row: FileRow): IndexedFile => ({
  path: row.path,
  contentHash: row.content_hash,
  size: row.size,
  modifiedAt: row.modified_at,
});

/**
 * Open (or create) the index at `path`, dropping a cache of the wrong shape.
 *
 * `":memory:"` is a valid path and what the tests use: a store that exists for one
 * process is a store that cannot go stale.
 */
export const openIndexStore = (options: { readonly path: string }): IndexStore => {
  const database = new DatabaseSync(options.path);
  database.exec(DDL);

  const version = database
    .prepare("select value from index_meta where key = 'schema_version'")
    .get() as { value: string } | undefined;

  if (version !== undefined && Number(version.value) !== INDEX_SCHEMA_VERSION) {
    // A different shape is not a migration: the content is derivable, so it goes.
    database.exec(DROP);
    database.exec(DDL);
  }
  database
    .prepare(
      "insert into index_meta (key, value) values ('schema_version', ?) " +
        "on conflict (key) do update set value = excluded.value",
    )
    .run(String(INDEX_SCHEMA_VERSION));

  const upsertStatement = database.prepare(
    `insert into indexed_files (path, content_hash, size, modified_at, indexed_at)
values (?, ?, ?, ?, ?)
on conflict (path) do update set
  content_hash = excluded.content_hash,
  size = excluded.size,
  modified_at = excluded.modified_at,
  indexed_at = excluded.indexed_at`,
  );
  const deleteStatement = database.prepare("delete from indexed_files where path = ?");
  const selectAll = database.prepare(
    "select path, content_hash, size, modified_at from indexed_files order by path asc",
  );
  const selectOne = database.prepare(
    "select path, content_hash, size, modified_at from indexed_files where path = ?",
  );
  const selectMeta = database.prepare("select value from index_meta where key = ?");
  const upsertMeta = database.prepare(
    "insert into index_meta (key, value) values (?, ?) " +
      "on conflict (key) do update set value = excluded.value",
  );

  const insertChunk = database.prepare(
    "insert into index_chunks (path, chunk_index, start_line, end_line, content_hash, text) " +
      "values (?, ?, ?, ?, ?, ?)",
  );
  const insertChunkBody = database.prepare("insert into chunk_fts (rowid, body) values (?, ?)");
  const deleteChunkBodies = database.prepare(
    "delete from chunk_fts where rowid in (select id from index_chunks where path = ?)",
  );
  const deleteChunksOfPath = database.prepare("delete from index_chunks where path = ?");
  const deleteSymbolsOfPath = database.prepare("delete from index_symbols where path = ?");
  const insertSymbol = database.prepare(
    "insert into index_symbols (path, name, name_lower, kind, line, content_hash) " +
      "values (?, ?, ?, ?, ?, ?)",
  );
  const selectChunks = database.prepare(
    "select start_line, end_line, text from index_chunks where path = ? order by start_line asc",
  );
  const selectChunkAt = database.prepare(
    "select start_line, end_line, text from index_chunks " +
      "where path = ? and start_line <= ? and end_line >= ? limit 1",
  );
  const countChunks = database.prepare("select count(*) as count from index_chunks");
  const countChunksOfPath = database.prepare(
    "select count(*) as count from index_chunks where path = ?",
  );
  const pruneChunkBodies = database.prepare(
    "delete from chunk_fts where rowid in " +
      "(select id from index_chunks where path not in (select path from indexed_files))",
  );
  const pruneChunks = database.prepare(
    "delete from index_chunks where path not in (select path from indexed_files)",
  );
  const pruneSymbols = database.prepare(
    "delete from index_symbols where path not in (select path from indexed_files)",
  );

  const searchStatement = database.prepare(
    `select c.path, c.start_line, c.end_line, c.text, c.content_hash, bm25(chunk_fts) as score
from chunk_fts
join index_chunks c on c.id = chunk_fts.rowid
join indexed_files f on f.path = c.path
where chunk_fts match ?
order by score asc, c.path asc, c.start_line asc
limit ?`,
  );
  const symbolStatement = database.prepare(
    `select s.path, s.name, s.kind, s.line, s.content_hash
from index_symbols s
join indexed_files f on f.path = s.path
where s.name_lower = ? or s.name_lower like ? escape '\\'
order by s.path asc, s.line asc
limit ?`,
  );

  /** `%` and `_` are LIKE wildcards; a symbol name containing one is a name. */
  const likePrefix = (value: string): string =>
    `${value.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;

  const transaction = (body: () => void): void => {
    database.exec("begin");
    try {
      body();
      database.exec("commit");
    } catch (error) {
      database.exec("rollback");
      throw error;
    }
  };

  /**
   * Execute a statement whose result nobody reads.
   *
   * WHY NOT `run()` — AND WHY THIS IS NOT A MICRO-OPTIMISATION
   *
   * `run()` reports `lastInsertRowid`, and Node 26 converts that value to a
   * JavaScript number. SQLite's FTS5 `contentless_delete` writes a tombstone
   * whose rowid is 9,007,336,693,694,464 — past `Number.MAX_SAFE_INTEGER` — so
   * the *next* `run()` on that connection throws `ERR_OUT_OF_RANGE`, even for a
   * DELETE on an ordinary table. Node 22 and 24 read the value lossily and never
   * noticed; CI runs Node 26 and did. `all()` does not read it, and for a
   * statement with no result rows it costs nothing.
   *
   * `insertChunk` keeps `run()`: its rowid is the whole point of that call, and
   * an INSERT resets the value to a small number before it is read.
   */
  const execute = (statement: StatementSync, ...params: SQLInputValue[]): void => {
    statement.all(...params);
  };

  return {
    upsert: (files) => {
      const now = Date.now();
      // One transaction: a scan interrupted halfway must not leave a store that
      // looks like a complete index of a tree it only half read.
      transaction(() => {
        for (const file of files) {
          execute(upsertStatement, file.path, file.contentHash, file.size, file.modifiedAt, now);
        }
      });
    },

    removeMissing: (present) => {
      const keep = new Set(present);
      const stale = (selectAll.all() as FileRow[])
        .map((row) => row.path)
        .filter((path) => !keep.has(path));
      if (stale.length === 0) {
        return 0;
      }
      transaction(() => {
        for (const path of stale) {
          execute(deleteStatement, path);
        }
      });
      return stale.length;
    },

    files: () => (selectAll.all() as FileRow[]).map(toFile),

    get: (path) => {
      const row = selectOne.get(path) as FileRow | undefined;
      return row === undefined ? undefined : toFile(row);
    },

    meta: (key) => {
      const row = selectMeta.get(key) as { value: string } | undefined;
      return row?.value;
    },

    setMeta: (key, value) => {
      execute(upsertMeta, key, value);
    },

    replaceChunks: (path, contentHash, chunks, symbols) => {
      transaction(() => {
        execute(deleteChunkBodies, path);
        execute(deleteChunksOfPath, path);
        execute(deleteSymbolsOfPath, path);

        chunks.forEach((chunk, index) => {
          const inserted = insertChunk.run(
            path,
            index,
            chunk.startLine,
            chunk.endLine,
            contentHash,
            chunk.text,
          );
          execute(insertChunkBody, inserted.lastInsertRowid, lexicalBody(chunk.text));
        });

        for (const symbol of symbols) {
          execute(
            insertSymbol,
            path,
            symbol.name,
            symbol.name.toLowerCase(),
            symbol.kind,
            symbol.line,
            contentHash,
          );
        }
      });
    },

    deleteChunks: (paths) => {
      if (paths.length === 0) {
        return 0;
      }
      let removed = 0;
      transaction(() => {
        for (const path of paths) {
          removed += (countChunksOfPath.get(path) as { count: number }).count;
          execute(deleteChunkBodies, path);
          execute(deleteChunksOfPath, path);
          execute(deleteSymbolsOfPath, path);
        }
      });
      return removed;
    },

    pruneOrphans: () => {
      let removed = 0;
      transaction(() => {
        const before = (countChunks.get() as { count: number }).count;
        execute(pruneChunkBodies);
        execute(pruneChunks);
        execute(pruneSymbols);
        const after = (countChunks.get() as { count: number }).count;
        removed = before - after;
      });
      return removed;
    },

    chunksOf: (path) =>
      (selectChunks.all(path) as { start_line: number; end_line: number; text: string }[]).map(
        (row) => ({ startLine: row.start_line, endLine: row.end_line, text: row.text }),
      ),

    chunkAt: (path, line) => {
      const row = selectChunkAt.get(path, line, line) as
        | { start_line: number; end_line: number; text: string }
        | undefined;
      return row === undefined
        ? undefined
        : { startLine: row.start_line, endLine: row.end_line, text: row.text };
    },

    chunkCount: () => (countChunks.get() as { count: number }).count,

    searchText: (match, limit) =>
      (searchStatement.all(match, limit) as ChunkRow[]).map((row) => ({
        path: row.path,
        startLine: row.start_line,
        endLine: row.end_line,
        text: row.text,
        contentHash: row.content_hash,
        score: row.score,
      })),

    symbolsMatching: (terms, limit) => {
      const seen = new Set<string>();
      const matches: SymbolMatch[] = [];

      for (const term of terms) {
        if (matches.length >= limit) {
          break;
        }
        const rows = symbolStatement.all(term, likePrefix(term), limit) as SymbolRow[];
        for (const row of rows) {
          const key = `${row.path}#${row.name}#${row.line}`;
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          matches.push({
            path: row.path,
            name: row.name,
            kind: row.kind,
            line: row.line,
            contentHash: row.content_hash,
          });
          if (matches.length >= limit) {
            break;
          }
        }
      }

      return matches;
    },

    close: () => {
      database.close();
    },
  };
};
