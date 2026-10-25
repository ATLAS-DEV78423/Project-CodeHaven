# ADR-0006: the local index holds screened text, and retrieval tells the agent *where*, not *what*

- **Status:** Accepted
- **Date:** 2026-10-24
- **Deciders:** not recorded
- **Amends:** wave F3–F5 of `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md`

## Context

CP4 needs retrieval over a participant's checkout, and F1 deliberately did not build it. `store.ts` as
F1 left it holds a path, a sha256, a size and an mtime, and says in as many words:

> No file content. A row is a path, a hash, a size and an mtime. Retrieval (F3) will need text, and
> when it does, it will need to decide deliberately what text may be stored — this file makes sure that
> decision is not made by accident.

Three existing decisions constrain the answer:

1. **Source stays on the participant's machine** (`references and planning/`, product boundary). The
   backend records refs, commits and tree metadata; it is never a source filesystem.
2. **A prompt carries reviewed memory.** `context-core` renders an approved-memory manifest, and every
   statement in it passed an authorization and a settlement. Source text has passed neither.
3. **Context is bounded, attributable and user-inspectable** before an agent runs.

There is also a tension the plan does not resolve: the roadmap asks for "SQLite FTS5, bounded excerpts",
which implies text exists in the cache and excerpts exist somewhere, without saying whether an excerpt
may enter the prompt.

## Decision

**1. The index may hold text, under four rules, and the rules are code, not convention.**

- Text follows the read decision: a file is chunked only if the scan already agreed to read it, so the
  ignore list is the first gate and is never re-implemented downstream.
- Bytes that are not UTF-8 text are refused, whatever the extension says. A file can be indexed and
  unsearchable, and the run reports both numbers.
- A chunk that matches `MEMORY_SECRET_PATTERN` is **withheld**, not redacted, and counted. The ignore
  list catches secrets by name; a literal key pasted into a `.ts` file has no name to catch.
- A chunk is a **line range** and never a split line, because a hit reports `startLine`/`endLine` and
  those numbers are only useful if a human can open the file and find the text.

**2. The prompt carries memory only. A hit reaches `contextManifest` as path, range, hash and reason.**

The excerpt lives in the context preview and nowhere else. This preserves decision 2 above rather than
amending it: pasting an excerpt into `renderedInstructions` would make a retrieval result as
authoritative as an approved memory, and would put file content into the one artifact a client might log
or forward.

**3. The FTS table is contentless; the excerpt is read from the stored chunk.**

`chunk_fts` keeps the tokenized body and no copy of it, and the excerpt comes from `index_chunks.text` —
the original bytes. Storing text twice would double the cache to make the same query faster by nothing.

**4. The client merges hits into a server-built package; the prompt and its hash are untouched.**

The backend owns the projection, the policy and the approved items and has no checkout; the client has a
checkout and none of those. `attachLocalContext` adds entries to the manifest and returns the server's
prompt and `promptHash` unchanged, because the hash is the hash of what the agent was *told* and the
agent is told the same thing either way.

## Consequences

- **A user must inspect the preview for the index to be worth anything.** The hits tell a reader where
  to look; they do not put code in front of an agent. That is a delivery decision left to CP5, and it is
  now the index's largest open question rather than a hidden assumption.
- **The cache holds source.** It is local, it is derivable from the checkout, and it is dropped and
  rebuilt on a schema change — but it is a second copy of files on disk, and a reader of this ADR should
  not be surprised by that.
- **A withheld chunk is a file that is less searchable.** On this repository's own `packages/` tree the
  screen withheld 15 of 688 chunks. That is the intended direction: a cache that holds a private key is
  a leak, and "no results" is a smaller cost than "results that should never have been read".
- **`recent_session` is never produced.** It is in the contract's reason enum; this index knows nothing
  about sessions. Inventing a reason it cannot support would make every reason mean less.

## Alternatives considered

**(a) Store no text; search file names only.** Useless for the product's stated loop, which is "find the
code this task touches". Rejected.

**(b) Store text and paste excerpts into the prompt.** The obvious implementation, and the one that
breaks the reviewed-memory rule. Rejected on decision 2; the merge in `attachLocalContext` exists to
make the alternative unnecessary.

**(c) Let the backend hold the index.** Would make retrieval a cloud feature and source a cloud
artifact. Rejected on decision 1 — and it is the reason the egress test exists rather than a paragraph.

**(d) Redact the credential inside the chunk instead of withholding it.** A redaction changes the text,
so the excerpt is no longer what the file says, and a partial redaction is a claim that the rest is
safe — which is exactly the claim this repository refuses to make elsewhere. Withholding is the smaller
promise.

**(e) Interpret `.gitignore`.** Already rejected in F1 and still rejected: a parser, a set of edge cases,
and a class of bug where a file the user meant to exclude is read anyway.
