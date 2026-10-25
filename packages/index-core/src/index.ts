export {
  CHUNK_CHARS,
  CHUNK_LINES,
  type ChunkResult,
  chunkFile,
  type IndexChunk,
  type IndexSymbol,
  lexicalBody,
  lexicalTokens,
  type SymbolKind,
  type WithheldChunk,
} from "./chunk.ts";
export {
  LOCAL_CONTEXT_MAX_BYTES,
  type LocalContextOptions,
  type LocalContextResult,
  localContextHits,
} from "./context.ts";
export { createGitPort, type GitPort } from "./git.ts";
export {
  type IgnoreReason,
  ignoredDirectory,
  ignoredFile,
  MAX_INDEXED_FILE_BYTES,
  MAX_INDEXED_FILES,
} from "./ignore.ts";
export { absolutePathOf, isUnder, type PathRejection, repoRelativeOf } from "./paths.ts";
export { type ReconcilePlan, reconcile } from "./reconcile.ts";
export {
  INDEXED_HEAD_KEY,
  type ReindexOptions,
  type ReindexResult,
  reindex,
  type SearchableSummary,
} from "./reindex.ts";
export {
  type IndexedFile,
  type ScanOptions,
  type ScanResult,
  type ScanSkip,
  scanRepository,
} from "./scan.ts";
export {
  MAX_EXCERPT_CHARS,
  MAX_SEARCH_HITS,
  type SearchOptions,
  searchIndex,
} from "./search.ts";
export {
  type ChunkMatch,
  INDEX_SCHEMA_VERSION,
  type IndexStore,
  openIndexStore,
  type SymbolMatch,
} from "./store.ts";
