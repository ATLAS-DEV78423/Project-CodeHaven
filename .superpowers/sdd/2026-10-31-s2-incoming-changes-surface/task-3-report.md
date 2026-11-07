# Task 3 report — the client can read, review and record an apply

**Commit:** `5e8c8151ca41a09ef1b95c5bd3ddad3c0e67c476`
(`feat(extension): the client can read, review and record an apply`)

**Files (only these two):**
- `apps/desktop-extension/src/session/api-client.ts` (+91)
- `apps/desktop-extension/test/api-client.test.ts` (+153)

## Commands, with actual counts

| Command | Result |
|---|---|
| `node --test apps/desktop-extension/test/api-client.test.ts` (before) | 32 tests, **28 pass, 4 fail** — 3× `client.readSnapshots is not a function`, 1× `client.reviewSnapshot is not a function` |
| `node --test apps/desktop-extension/test/api-client.test.ts` (after) | 32 tests, **32 pass, 0 fail, 0 skipped** |
| `node --test "apps/desktop-extension/test/**/*.test.ts"` | 381 tests, **364 pass, 17 fail** — all 17 in `apps/desktop-extension/test/bridge-client/client.test.ts` (the documented Windows Unix-socket baseline). Confirmed by grouping every failure's `location`: one file, 17 hits, no other file fails |
| `node node_modules/typescript/bin/tsc --build` | exit 0, no output |
| `node node_modules/@biomejs/biome/bin/biome format --write <the two files>` | "Formatted 2 files in 11ms. Fixed 1 file." Then a re-run: "No fixes applied." |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false <the two files>` | first run **1 error** (import order: Biome wants `type SnapshotMetadata` before `snapshotListResultSchema`); after the fix "Checked 2 files in 16ms. No fixes applied." |

Staged by path (`git add <the two paths>`), never `git add -A`. The commit shows
`2 files changed, 244 insertions(+)`.

## Real helper names found and reused

The plan's four names do not exist in the file. What is actually there:

- `request(input)` — one fetch; resolves the path against the base URL, refuses a foreign
  origin before the header exists, maps status → `ApiFailureKind`, and never reads an error body.
- `requestParsed(input, parse)` — `request` plus a parser returning `T | undefined`; `undefined`
  becomes `failure("malformed")`.
- `failure(kind)` — the fixed-sentence failure constructor.
- `MESSAGE` / `kindOfStatus` — untouched.

So `readSnapshots` is a direct `requestParsed` call, and the two POSTs share one new private
`snapshotVerb(accessToken, path, body?)` that wraps `requestParsed` with `snapshotResultSchema`.
No second spelling of any helper was added; in particular no `workspacePath` helper was invented —
every route in this file is an inline template literal, so these three are too.

## Where the plan's snippet was wrong

1. **`get` / `send` / `workspacePath` / `malformed` do not exist.** Replaced by `requestParsed`,
   `request` and `failure("malformed")` as above. `postSnapshot` became `snapshotVerb`, which is
   the one private helper the plan anticipated.
2. **`SnapshotApplyRecordPayload` is the wrong body type here.** It is `z.infer` of a `z.array`,
   so `conflictedPaths` is `string[]`. Under this repo's `exactOptionalPropertyTypes`/`strict`, a
   caller holding a `readonly string[]` (which is what the brief's produced signature promises)
   cannot pass it. The body is typed structurally instead, with `readonly conflictedPaths:
   readonly string[]`, exactly as the brief's interface says.
3. **`withRoute` does not exist.** The file's harness is `serve(t, handler)` → `{ baseUrl, requests }`
   with a `Recorded` request and a `Reply` body. Reused it unchanged; no second harness.
4. **The fixture names differ.** The token is `SESSION.accessToken`, the ids are `WORKSPACE`,
   `SESSION_ID`, `LANE_ID` (not `SESSION` / `LANE`). `SNAPSHOT`, `OTHER_LANE`, `REVIEWER`,
   `AUTHOR`, `DEVICE`, `SNAPSHOT_ID` did not exist and were added, with all three evidence fields
   present because the contract now requires them.
5. **The second test's name promised more than its body did.** It is titled "review and apply are
   POSTs…" but only called `reviewSnapshot`. It now calls both: review asserts an empty body (the
   reviewer is the authenticated device), apply asserts the exact record
   `{ targetLaneId, resultCode, conflictedPaths }` and that the token is in the header only.
6. Two tests were added beyond the plan's two, matching the file's conventions for every other
   verb: an unreadable snapshot body is `malformed` (including a row that *omits* `appliedResult`,
   which is the concrete consequence of `13a5248f`), and a `403` review is `forbidden` with no
   echoed id or token.

## What I did not verify

- **No api suite, no live route run.** This task is extension-only; nothing was exercised against
  `apps/api`. The URL shape comes from `server.ts:1287-1291` (the two tails) and the case labels at
  `3873` / `3902`, read, not run.
- **The apply body was not validated against `snapshotApplyRecordPayloadSchema`.** The client sends
  the object as given; only the server's refine would reject `resultCode: "conflicted"` with an
  empty `conflictedPaths`. That is the server's rule and stays there.
- **The client does not check that a returned snapshot's `laneId` matches the lane asked for**,
  unlike `parseJoinedLane`, which refuses an echo of another lane. The brief's interface does not
  ask for it, so it was not added — but a server that answered with another lane's page would be
  accepted here.
- **Repo-wide `biome check .` was not run**; only the two touched files. The tree is dirty with
  other workers' edits and CRLF phantoms, so a repo-wide run would report their noise, not mine.
  `tsc --build` (repo-wide) was clean.
- **Not demonstrated to a person.** No view paints these rows; this task stops at the wire.
