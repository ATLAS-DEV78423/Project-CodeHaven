# Text Chunking and Document Segmentation

<cite>
**Referenced Files in This Document**
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [chunk.test.ts](file://packages/index-core/test/chunk.test.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [search.ts](file://packages/index-core/src/search.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [ADR-0006-local-index-text-boundary.md](file://docs/adr/ADR-0006-local-index-text-boundary.md)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)
7. [Performance Considerations](#performance-considerations)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Conclusion](#conclusion)

## Introduction
This document explains the text chunking engine that segments repository files into searchable units for the local index. The engine does not try to parse every language; instead, it combines simple line-based segmentation with lightweight lexical rules, credential screening, and a strict boundary policy so that search results can point back to exact file locations.

The key design principles are:
- A chunk is always a line range. Lines are never split across chunks, which keeps `startLine` and `endLine` useful for human navigation.
- Binary detection happens before chunking. Files containing NUL bytes or invalid UTF-8 are marked non-textual and produce no chunks.
- Credential-shaped chunks are withheld rather than stored or silently redacted.
- Symbol scanning is lexical and line-oriented. It recognizes common declaration shapes across TypeScript, Python, Rust, Go, Java/C#, and related syntaxes without introducing a full-language parser.
- Searchable content is tokenized consistently for FTS5, including camelCase splitting.

## Project Structure
The chunking engine lives in the index package and participates in three stages:
- Scanning decides whether a file may be read.
- Chunking converts allowed text into line-range chunks, symbols, and withheld reasons.
- Storage persists chunks and their FTS bodies; retrieval builds excerpts around matches.

```mermaid
graph TB
  Scan["File scan<br/>read-only walk"] --> Chunks["Text chunker<br/>line ranges + symbols"]
  Chunks --> Store["SQLite store<br/>chunks + FTS + symbols"]
  Store --> Search["Search retrieval<br/>FTS + excerpt windows"]
  Chunks -->|Withheld| Screen["Credential screening"]
```

**Diagram sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)

## Core Components
The chunking system is centered on one main entry point and a small set of supporting types and utilities.

### Entry Point: `chunkFile`
`chunkFile` accepts a path and raw bytes and returns:
- Stored chunks as `IndexChunk`.
- Declared symbols as `IndexSymbol`.
- Withheld chunks where credential patterns matched.
- A boolean indicating whether the bytes were treated as textual text.

It enforces three gates:
1. Textual check: reject NUL bytes and invalid UTF-8.
2. Line segmentation: split by normalized newlines.
3. Credential screening: test each resulting chunk against the shared secret pattern.

**Section sources**
- [chunk.ts:201-325](file://packages/index-core/src/chunk.ts#L201-L325)
- [chunk.test.ts:1-191](file://packages/index-core/test/chunk.test.ts#L1-L191)

### Data Types
| Type | Purpose | Key Fields |
|---|---|---|
| `IndexChunk` | One searchable unit from a file | `startLine`, `endLine`, `text` |
| `IndexSymbol` | A detected declaration | `name`, `kind`, `line` |
| `WithheldChunk` | A chunk refused because it looks like a credential | `startLine`, reason `credential_shaped` |
| `ChunkResult` | Result of chunking one file | `chunks`, `symbols`, `withheld`, `textual` |
| `SymbolKind` | Declaration shape recognized by the lexer-like scanner | `function`, `class`, `interface`, `type`, `enum`, `variable`, `method`, `struct`, `trait`, `module` |

These types keep chunk metadata explicit: every stored chunk carries its original line range and text, while symbol records carry the line where the declaration begins.

**Section sources**
- [chunk.ts:1-120](file://packages/index-core/src/chunk.ts#L1-L120)

## Architecture Overview
The chunking engine is part of a pipeline that separates filesystem scanning, text processing, persistence, and search.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Scan as "Scanner"
  participant Chunk as "Chunker"
  participant Store as "SQLite Store"
  participant Search as "Search"

  Caller->>Scan: "Walk repository"
  Scan-->>Caller: "Indexed files with hash, size, mtime"
  Caller->>Chunk: "chunkFile(path, bytes)"
  Chunk->>Chunk: "Detect text vs binary"
  Chunk->>Chunk: "Normalize CRLF"
  Chunk->>Chunk: "Split lines"
  Chunk->>Chunk: "Find symbols"
  Chunk->>Chunk: "Create line-range chunks"
  Chunk->>Chunk: "Screen for credentials"
  Chunk-->>Caller: "Chunks, symbols, withheld, textual"
  Caller->>Store: "Persist chunks and symbols"
  Caller->>Search: "Query tokens"
  Search->>Store: "FTS match"
  Store-->>Search: "Chunk rows"
  Search-->>Caller: "Ranked hits with bounded excerpts"
```

**Diagram sources**
- [scan.ts:60-182](file://packages/index-core/src/scan.ts#L60-L182)
- [chunk.ts:201-325](file://packages/index-core/src/chunk.ts#L201-L325)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)

## Detailed Component Analysis

### Chunking Algorithm
The algorithm processes normalized text as an ordered sequence of lines. For each line, it either continues the current chunk or starts a new one based on two policies:
- Maximum number of lines per chunk.
- Maximum character budget per chunk.

A chunk closes when adding the next line would exceed either limit. Because lines are never split, a single very long line can form a chunk larger than the character target.

```mermaid
flowchart TD
  Start(["Read bytes"]) --> TextCheck{"Contains NUL or invalid UTF-8?"}
  TextCheck -->|Yes| NonText["Return textual=false"]
  TextCheck -->|No| Normalize["Normalize CRLF to LF"]
  Normalize --> Split["Split into lines"]
  Split --> Init["Start first chunk at line 1"]
  Init --> Loop{"More lines?"}
  Loop -->|No| Flush["Flush final chunk"]
  Flush --> End(["Return chunks"])
  Loop -->|Yes| CheckSize{"Buffer empty?"}
  CheckSize -->|Yes| SetStart["Set startLine = current line"]
  CheckSize -->|No| Boundary{"Reached line count<br/>or character budget?"}
  Boundary -->|No| Push["Push line into buffer"]
  Push --> AddChars["Add line length plus newline"]
  AddChars --> Loop
  Boundary -->|Yes| FlushPrev["Flush previous chunk"]
  FlushPrev --> SetStart
  SetStart --> Push
```

**Diagram sources**
- [chunk.ts:201-325](file://packages/index-core/src/chunk.ts#L201-L325)

#### Chunk Size Policies
| Policy | Value | Behavior |
|---|---:|---|
| Maximum lines per chunk | 40 | Starts a new chunk after reaching this many accumulated lines |
| Character target per chunk | 4,000 | Closes the current chunk before adding a line that would exceed it |
| Line-splitting rule | Never | A single long line stays intact, even if it exceeds the character target |
| Newline normalization | CRLF → LF | Windows-style files are treated as Unix-style line boundaries |

These values are exported constants, making them visible to tests and callers that need to reason about chunk behavior.

**Section sources**
- [chunk.ts:45-80](file://packages/index-core/src/chunk.ts#L45-L80)
- [chunk.ts:240-305](file://packages/index-core/src/chunk.ts#L240-L305)
- [chunk.test.ts:20-65](file://packages/index-core/test/chunk.test.ts#L20-L65)

### Language-Aware Boundaries and Symbol Detection
The engine does not maintain a per-language parser. Instead, it uses a closed list of regular expressions applied to the trimmed beginning of each line. Comment lines are skipped before matching. Recognized declarations include:
- TypeScript/JavaScript classes, interfaces, functions, enums, variables, and type aliases.
- Python function definitions.
- Rust functions, structs, and traits.
- Go functions and type declarations.
- Java/C# method declarations.

Symbols record only the line where the declaration appears; scope analysis is intentionally absent. This keeps the implementation fast and predictable while still supporting queries such as “where is a function defined.”

```mermaid
flowchart TD
  Line["Each source line"] --> Trim["Trim leading whitespace"]
  Trim --> Comment{"Is comment line?"}
  Comment -->|Yes| Skip["Skip symbol detection"]
  Comment -->|No| Match["Try declaration patterns in order"]
  Match --> Found{"Pattern matches?"}
  Found -->|Yes| Symbol["Record name, kind, line"]
  Found -->|No| Next["No symbol on this line"]
```

**Diagram sources**
- [chunk.ts:201-240](file://packages/index-core/src/chunk.ts#L201-L240)

**Section sources**
- [chunk.ts:80-200](file://packages/index-core/src/chunk.ts#L80-L200)
- [chunk.ts:201-240](file://packages/index-core/src/chunk.ts#L201-L240)
- [chunk.test.ts:120-191](file://packages/index-core/test/chunk.test.ts#L120-L191)

### File Type Handling
The chunker itself does not branch on file extensions. Its handling depends on earlier decisions:

| File Category | How It Is Handled |
|---|---|
| Source code files | Normalized, split into lines, scanned for symbols, segmented into chunks |
| Markdown and documentation | Treated as text if UTF-8 and no NULs; symbols are generally not declared, so mostly chunked as prose |
| Configuration files | Same text path unless they contain secrets or are too large at the scan stage |
| Binary files | Detected by NUL bytes or invalid UTF-8 and rejected as non-textual |
| Oversized files | Usually excluded earlier by the scanner’s ignore policy |
| Symlinks and special files | Rejected during scanning, not chunking |

Binary detection is deliberately conservative: a `.txt` file containing NUL bytes is treated as binary, and a file whose UTF-8 decode produces replacement characters is also rejected.

**Section sources**
- [chunk.ts:120-160](file://packages/index-core/src/chunk.ts#L120-L160)
- [scan.ts:1-60](file://packages/index-core/src/scan.ts#L1-L60)
- [scan.ts:60-182](file://packages/index-core/src/scan.ts#L60-L182)
- [chunk.test.ts:80-118](file://packages/index-core/test/chunk.test.ts#L80-L118)

### Chunk Metadata Structure
Every stored chunk carries enough information to locate it in the original file:

| Field | Meaning |
|---|---|
| `path` | Repository-relative file path (from the caller; the chunker does not read it) |
| `contentHash` | SHA-256 of the original file bytes |
| `startLine` | 1-based inclusive start of the chunk |
| `endLine` | 1-based inclusive end of the chunk |
| `text` | Original text of the chunk, with normalized newlines |
| `score` | FTS relevance score when retrieved through search |
| `symbol.name`, `symbol.kind`, `symbol.line` | Declaration identity and location |

The database schema stores these fields in separate tables:
- `indexed_files`: identity and metadata.
- `index_chunks`: chunk rows.
- `chunk_fts`: virtual FTS table indexed on a tokenized body.
- `index_symbols`: declaration records.

```mermaid
erDiagram
  INDEXED_FILES {
    string path PK
    string content_hash
    integer size
    integer modified_at
    integer indexed_at
  }

  INDEX_CHUNKS {
    integer id PK
    string path
    integer chunk_index
    integer start_line
    integer end_line
    string content_hash
    string text
  }

  CHUNK_FTS {
    string body
  }

  INDEX_SYMBOLS {
    string path
    string name
    string name_lower
    string kind
    integer line
    string content_hash
  }

  INDEXED_FILES ||--o{ INDEX_CHUNKS : "has chunks"
  INDEXED_FILES ||--o{ INDEX_SYMBOLS : "has symbols"
  INDEX_CHUNKS ||--|| CHUNK_FTS : "fts body"
```

**Diagram sources**
- [store.ts:100-200](file://packages/index-core/src/store.ts#L100-L200)

**Section sources**
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

### Overlap Strategy and Context Preservation
The chunking algorithm has no overlap between chunks: ranges are contiguous and do not repeat lines. Context preservation is handled at search time, not at chunk storage time.

When a query matches a chunk, the search layer builds an excerpt window around the matched line:
- Six lines before the match.
- Twelve lines after the match.
- A hard cap of 2,000 characters for the excerpt.
- A truncated excerpt adjusts its reported `startLine` and `endLine` to match what was actually returned.

This separation avoids storing duplicate context inside every chunk while still giving users enough surrounding code to understand a match.

```mermaid
flowchart TD
  Match["Match found in chunk"] --> Window["Compute window around target line"]
  Window --> Before["Include up to 6 lines before"]
  Before --> After["Include up to 12 lines after"]
  After --> Cap{"Excerpt exceeds 2,000 characters?"}
  Cap -->|Yes| Truncate["Cut at last newline within cap"]
  Cap -->|No| Keep["Keep full excerpt"]
  Truncate --> Range["Adjust start/end line to returned text"]
  Keep --> Range
  Range --> Hit["Build search hit"]
```

**Diagram sources**
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)

**Section sources**
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)

### Semantic Coherence and Tokenization
Semantic coherence is achieved through two mechanisms:
1. Line-range chunks preserve natural source-code structure better than arbitrary character splits.
2. Lexical tokenization makes identifiers searchable across naming styles.

The tokenizer:
- Splits camelCase identifiers into separate words.
- Treats underscores as punctuation, so snake_case is already split.
- Lowercases tokens.
- Filters out empty tokens.

This ensures that searching for a phrase like “git port” can match an identifier such as `createGitPort`, and vice versa.

**Section sources**
- [chunk.ts:120-160](file://packages/index-core/src/chunk.ts#L120-L160)
- [chunk.test.ts:170-191](file://packages/index-core/test/chunk.test.ts#L170-L191)

### Security and Withheld Chunks
Before storing a chunk, the engine tests its text against the shared memory secret pattern. If it matches:
- The chunk is not added to `chunks`.
- A `WithheldChunk` record is created with the chunk’s starting line.
- The rest of the file continues to be processed normally.

This prevents literal credentials pasted into source files from becoming searchable cache entries. The decision is intentional: withholding is safer than redacting, because redaction would change the stored text and make excerpts unreliable.

**Section sources**
- [chunk.ts:1-80](file://packages/index-core/src/chunk.ts#L1-L80)
- [chunk.ts:305-325](file://packages/index-core/src/chunk.ts#L305-L325)
- [chunk.test.ts:65-80](file://packages/index-core/test/chunk.test.ts#L65-L80)
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)

## Dependency Analysis
The chunking module has clear internal dependencies but minimal external coupling.

```mermaid
graph LR
  Contracts["@codehaven/contracts<br/>secret pattern"] --> Chunk["chunk.ts"]
  Chunk --> Store["store.ts"]
  Chunk --> Search["search.ts"]
  Scan["scan.ts"] --> Chunk
  Store --> Search
```

- `chunk.ts` imports the secret pattern from contracts and exports chunking logic used by indexing and search.
- `store.ts` consumes `IndexChunk` and `IndexSymbol` to persist data.
- `search.ts` consumes `lexicalTokens` and chunk data to build ranked results.
- `scan.ts` runs before chunking and supplies the files and bytes that may be processed.

There are no circular imports among these modules. The primary external dependency relevant to chunking is the contract’s secret pattern.

**Diagram sources**
- [chunk.ts:1-20](file://packages/index-core/src/chunk.ts#L1-L20)
- [store.ts:1-20](file://packages/index-core/src/store.ts#L1-L20)
- [search.ts:1-20](file://packages/index-core/src/search.ts#L1-L20)
- [scan.ts:1-20](file://packages/index-core/src/scan.ts#L1-L20)

**Section sources**
- [chunk.ts:1-20](file://packages/index-core/src/chunk.ts#L1-L20)
- [store.ts:1-20](file://packages/index-core/src/store.ts#L1-L20)
- [search.ts:1-20](file://packages/index-core/src/search.ts#L1-L20)
- [scan.ts:1-20](file://packages/index-core/src/scan.ts#L1-L20)

## Performance Considerations
- Binary rejection is cheap: the textual check scans bytes once and rejects files with NULs or invalid UTF-8 before any expensive parsing.
- Chunking is linear in the number of lines and characters.
- Symbol scanning applies a fixed-order list of regular expressions to each line and stops at the first successful declaration.
- FTS indexing stores a tokenized body separately from the original chunk text, avoiding duplication.
- Excerpts are built at query time, so storage remains compact.

Optimization opportunities:
- For repositories dominated by very large single-line files, the character target cannot help because lines are never split. Tuning should focus on whether those files should be excluded at the scan stage rather than relying on chunk boundaries.
- If symbol detection becomes a bottleneck, the pattern list could be profiled, but the current design trades completeness for simplicity and fewer failure modes.
- If search performance degrades due to large excerpts, the excerpt window sizes and character cap should be tuned together, not independently.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Why Are No Chunks Produced?
Check whether the file was marked non-textual:
- Does it contain NUL bytes?
- Does it fail UTF-8 decoding?
- Was it excluded by the scanner’s ignore policy before chunking?

Relevant behaviors:
- NUL bytes cause `textual=false`.
- Invalid UTF-8 causes `textual=false`.
- Empty valid UTF-8 text is textual but produces no chunks.

**Section sources**
- [chunk.ts:120-160](file://packages/index-core/src/chunk.ts#L120-L160)
- [chunk.test.ts:80-118](file://packages/index-core/test/chunk.test.ts#L80-L118)

### Why Did a Chunk Close Early?
A chunk closes early when:
- It reaches 40 lines.
- Adding the next line would exceed 4,000 characters.
- A single line is longer than the target and must remain whole.

Use the chunk’s `startLine` and `endLine` to inspect the original file.

**Section sources**
- [chunk.ts:45-80](file://packages/index-core/src/chunk.ts#L45-L80)
- [chunk.ts:240-305](file://packages/index-core/src/chunk.ts#L240-L305)
- [chunk.test.ts:20-65](file://packages/index-core/test/chunk.test.ts#L20-L65)

### Why Is a Secret Not Searchable?
If a chunk matches the shared secret pattern, it is withheld. The result includes a `withheld` entry with reason `credential_shaped`, while other chunks from the same file may still be stored.

**Section sources**
- [chunk.ts:1-80](file://packages/index-core/src/chunk.ts#L1-L80)
- [chunk.ts:305-325](file://packages/index-core/src/chunk.ts#L305-L325)
- [chunk.test.ts:65-80](file://packages/index-core/test/chunk.test.ts#L65-L80)

### Why Do Some Symbols Not Appear?
Symbol detection is lexical and line-oriented:
- Comment lines are ignored.
- Only the supported declaration patterns are recognized.
- Scope is not tracked.
- Keywords used as names, such as variable assignments to `type`, are not treated as declarations.

**Section sources**
- [chunk.ts:80-200](file://packages/index-core/src/chunk.ts#L80-L200)
- [chunk.ts:201-240](file://packages/index-core/src/chunk.ts#L201-L240)
- [chunk.test.ts:120-191](file://packages/index-core/test/chunk.test.ts#L120-L191)

### Why Is the Excerpt Shorter Than Expected?
Excerpts are bounded twice:
- By a line window around the match.
- By a hard character cap.

If the excerpt is truncated, its reported line range reflects only the returned text.

**Section sources**
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)

### Edge Cases

| Case | Behavior | Guidance |
|---|---|---|
| Very large files | May be excluded by scan policy; if accepted, chunking still respects line and character limits | Inspect scanner configuration and chunk counts |
| Mixed encodings | Only clean UTF-8 is accepted; mixed or non-UTF-8 bytes are non-textual | Ensure files are saved as UTF-8 when searchable text is required |
| Single very long line | Remains one chunk, possibly exceeding the character target | Tune scan-level exclusions for generated or minified output |
| CRLF files | Carriage returns are normalized; chunks split on logical lines | Use `startLine`/`endLine` rather than byte offsets |
| Code structure integrity | Lines are never split, preserving function bodies and statements | Prefer chunk boundaries over character-based truncation |

**Section sources**
- [chunk.ts:120-160](file://packages/index-core/src/chunk.ts#L120-L160)
- [chunk.ts:240-305](file://packages/index-core/src/chunk.ts#L240-L305)
- [chunk.test.ts:20-118](file://packages/index-core/test/chunk.test.ts#L20-L118)

## Conclusion
The chunking engine prioritizes reliability, security, and traceability over aggressive semantic parsing. It treats chunking as a disciplined boundary problem: detect text, normalize encoding, split lines, apply conservative language heuristics, screen for secrets, and preserve exact line ranges. Search-time context windows add usability without duplicating stored content.

For tuning:
- Adjust chunk size policies only when you understand the trade-off between chunk granularity and navigation accuracy.
- Exclude generated, binary, or oversized files at the scan stage rather than relying on chunk boundaries alone.
- Treat withheld chunks as evidence that sensitive content was present and intentionally omitted.
- Use the documented types and constants to validate expectations in tests and debugging tools.

[No sources needed since this section summarizes without analyzing specific files]