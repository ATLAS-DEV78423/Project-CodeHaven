# Task 5b report — one page of ten per lane

## Commit

| sha | message | files |
|---|---|---|
| `d311a00e` | `fix(extension): one page of ten per lane` | `api-client.ts`, `incoming-changes-read.ts` (24 insertions, 13 deletions) |

Staged by path; the CRLF phantoms and the unrelated `.qoder` docs stayed out. `383d47d5` and `847f7d8c` are untouched.

## Commands, and what they actually printed

All run from the repo root, at `d311a00e`, in this order.

| Command | Actual output |
|---|---|
| `node node_modules/typescript/bin/tsc --build --force` | nothing; `BUILD_EXIT=0` |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | **nothing at all**; `TEST_EXIT=0` |
| `node --test "apps/desktop-extension/test/**/*.test.ts"` | `# tests 388`, `# pass 371`, `# fail 17`, `# cancelled 0`, `# skipped 0`, `# todo 0`, exit 1 |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | `Checked 365 files in 699ms. No fixes applied.`; `BIOME_EXIT=0` |

The 17 failures are **all** in `test/bridge-client/client.test.ts` — grouped by `location:` in the TAP output, 17 of 17 — and every one is `EACCES: permission denied …\bridge.sock` on `net.Server.listen`, the documented Windows Unix-socket baseline. No other file failed.

## What I changed

- `api-client.ts`: `limit?: number` on the interface member and the implementation; the path appends `` `${limit === undefined ? "" : `?limit=${limit}`}` ``, the same inline idiom `readLaneEvents` already uses for `after`. No clamp at this layer — the route's `SNAPSHOT_PAGE_LIMIT` stays the ceiling.
- `incoming-changes-read.ts`: `const PAGE = 10` with the brief's doc block; passed as the fifth argument of every `readSnapshots` call; "ONE PAGE, THE ROUTE'S OWN" replaced by "ONE PAGE OF TEN, PER LANE" — the read decides the page, the server keeps the clamp — written not to repeat the `PAGE` block verbatim.

## What the brief did not predict

**1. Changes 3 and 4 had already landed before my first gate run, under other shas.** The brief said nine errors. My first run printed **three**:

```
apps/desktop-extension/test/account.test.ts(68,9): error TS2739: ... missing the following properties from type 'ApiClient': readSnapshots, reviewSnapshot, recordSnapshotApply
apps/desktop-extension/test/activate.test.ts(465,9): error TS2739: ... same three ...
apps/desktop-extension/test/agent-start.test.ts(127,9): error TS2739: ... same three ...
EXIT=2
```

The six brand/`exactOptionalPropertyTypes` errors in `incoming-changes-read.test.ts` were already closed by `383d47d5`; `847f7d8c` landed the three fakes between that run and my next, and the gate went silent. Those two commits are Task 5's author's, whose own `task-5-report.md` predicted exactly this follow-up. I did not rebase or squash them.

**2. I briefly changed the fakes' vocabulary, then reverted it.** I had switched the two snapshot verbs from `kind: "invalid"` to `kind: "unsupported"` in all three fakes, on the reading that `invalid` claims *the request* was wrong. That was wrong for these files: `invalid` is the established convention for an unused stub. Counts at `847f7d8c` — `account.test.ts` 8 `refused("invalid")`, `activate.test.ts` 5 `kind: "invalid"` vs 2 `unsupported`, `agent-start.test.ts` 10 vs 2. My own unpushed commit `eeefb714` carried that change; I `reset --soft` it, restored the three files to `847f7d8c`, and recommitted the two source paths only. The fakes are byte-identical to `847f7d8c`.

**3. `unsupported` is not absent from those files, contrary to one review note.** It appears at `activate.test.ts:548,553` and `agent-start.test.ts:187,191` — `mintRealtimeTicket` and `openEventStream`. It is the minority, not a vocabulary I invented, but `invalid` still dominates by 5:2 and 10:2, so the committed convention is the right one to follow.

**4. The `limit` assertion is on the argument, not a URL.** The brief says "the URL the fake client receives carries `limit=10`", but the fake *replaces* the client, so no URL exists at that seam. `incoming-changes-read.test.ts` records the fifth argument in the existing "every other lane is read" test and asserts `deepEqual(limits, [10])` (lines 67-81). That file is `847f7d8c`'s; I did not re-edit it.

**5. `readSnapshots`' doc comment said the opposite of the new code.** It read "No `limit`: … asking for a number here would be a second clamp". Left alone it would be a lie beside the new parameter, so it now says `limit` is a request, the route's `SNAPSHOT_PAGE_LIMIT` is still the ceiling, and omitting it keeps the route's default.

## What I did not verify

- **The server honours `?limit=10`.** The route accepts `limit` (`apps/api/src/server.ts:3849`, clamped in `apps/api/src/snapshots.ts:253`) and `apps/api/test/snapshots.test.ts:330` covers the clamp, but I did not run the API suite — no file outside the extension changed.
- **That ten is the right number.** It is the brief's number and the plan's; nothing here measures a paint.
- **The 17 Windows failures.** Assumed baseline: same count, same file, `EACCES` on a Unix socket, before and after this commit.
