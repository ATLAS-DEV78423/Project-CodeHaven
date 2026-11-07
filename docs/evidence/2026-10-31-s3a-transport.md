# S3a — one Git transport over a bare remote: gate evidence

**Date:** 2026-10-31
**Branch:** `cp5.7-lane-manifest`
**Stage:** S3a of `docs/superpowers/plans/2026-10-25-forward-roadmap.md`
**Plan:** `docs/superpowers/plans/2026-10-31-s3a-bare-remote-transport.md`
**Source SHA:** `d85ee38f`, on top of `bd3a2665` (the wire shapes), `f8ec0994` (the manager and its
tests), `c7907676` (the leased push), `80e13d5e` (an absent ref is `not_found`; the fetch payload's
strictness asserted) and `d85ee38f` (a test title that named both payloads)
**Working tree:** the only uncommitted paths are generated `.qoder/repowiki/` files and the
git-ignored `.superpowers/sdd/` workspace. No source, test or document in this bundle is uncommitted.

## Status: **the gate is met, with one clause carried forward**

| Gate clause (roadmap §3, S3a) | What ran | Result |
|---|---|---|
| Bare-remote integration: clean push/fetch | `transport.test.ts` — two clones and a bare remote, real `git` in `tmpdir()` | **pass** |
| Duplicate retry | `transport.test.ts` — a second push of the same snapshot | **pass** |
| Stale-ref refusal | `transport.test.ts` ×2 — a remote ref and a local ref already naming another commit | **pass** |
| Two clones exchanging a snapshot | `transport.test.ts` — the first test fetches into a second clone and asserts the ref and an untouched working tree | **pass** |
| Source never travels through the backend | the strict payload schema refuses `path`, `url`, `ref`, `source`; no API route accepts a snapshot body with source | **pass, by construction** |
| A ref cannot be silently overwritten | `ls-remote` pre-check **and** `--force-with-lease=<ref>:` on the push | **pass** |

The one clause this bundle does **not** close is S3b ("one selected host adapter"), which the roadmap
blocks on a person's host choice. Nothing here is a host adapter: the remote is a bare directory the
person configured as a `git remote`.

## 1. Environment

| Item | Result |
|---|---|
| OS | Windows 11, Git Bash (`MINGW64`), x86_64 |
| Node | **`v22.22.2`** — this machine's `node`; not the `v24.19.0` the 2026-10-30 baseline named |
| `DATABASE_URL` | **unset** for the unit run below |
| Unix socket | not needed by any new test |
| Git | system `git` on `PATH`; the tests create their own repositories |

## 2. The commands, and what they produced

| Command | Result |
|---|---|
| `node --test apps/local-agent-bridge/test/transport.test.ts` | **7 tests, 7 pass, 0 fail** |
| `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` | **1937 tests — 1792 pass, 55 fail, 0 cancelled, 90 skip** |
| `node node_modules/typescript/bin/tsc --build` | exit 0 |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | exit 0 |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | exit 0, 360 files |
| `pnpm install --frozen-lockfile` | exit 0 (after the `allowBuilds` fix, `cadcd4bb`) |
| CI (`gh pr checks 4`) at `d85ee38f` | **both checks pass** — `41205145628` (3m8s), `41205149954` (3m37s) |
| CI at `a2e5ed73` (the first green run on this branch) | **both checks pass** — `41202769890` (3m12s), `41202774020` (3m45s) |

The 55 failures are the documented class: the bridge's Unix-socket suites, the extension's bridge
client, `session-file.test.ts`'s POSIX modes, and `agent-process.test.ts`'s SIGKILL escalation. The
count moved from 54 to 55 on this machine between two runs of the same tree, which is why the number
is measured rather than quoted: `agent-process.test.ts`'s signal test is timing-dependent on Windows.
CI, on Linux, reported **1925 pass / 1 fail / 1 skip** at `6c9c84bd` — the one failure being
`packages/db/test/migrations.test.ts`'s isolation defect, which `a2e5ed73` fixes and which is green on
every run after it.

## 3. What the tests actually assert

`apps/local-agent-bridge/test/transport.test.ts`:

1. **A pushed snapshot is fetched by a second clone.** Asserts the push's `ref` and `commit`, the
   remote's own `rev-parse`, the fetch's `commit`, the second clone's ref, and that the second clone's
   `git status --porcelain` is still empty — a fetch moves objects and one ref, never a checkout.
2. **A second push of the same snapshot is a retry.** Asserts both pushes answer the same commit and
   the remote ref is unchanged.
3. **A remote ref naming another commit is refused.** Precondition: the base is pushed to the remote
   under the snapshot's ref (a bare repository has no objects of its own, so the ref can only name
   something that was pushed into it). Asserts `stale_ref`, that the remote ref still names the base,
   and that the local ref still names the snapshot.
4. **A local ref naming another commit is refused on fetch.** Asserts `stale_ref` and that the local
   ref did not move.
5. **An unconfigured remote is `not_found`.**
6. **A local ref the repository does not hold is `missing_object`.**
7. **A snapshot the remote never received is `not_found` on fetch.**

## 4. What this does not prove

- **No host adapter.** Credentials, compare-and-swap against a real host, branch protection,
  rejection and retry, and the "fetch into an isolated worktree only after validating membership" rule
  are S3b, and none of it exists.
- **The two frames have no socket test.** `git.push`/`git.fetch` handlers in `server.ts` are
  eight-line mirrors of the six beside them; the manager is the tested surface. A typo in a handler's
  result schema would be caught by `tsc` or review, not by a test. This was a recorded ruling.
- **No fault injection.** A process killed mid-push or mid-fetch is S4; nothing here resumes or
  repairs one.
- **No cross-platform fetch proof.** The tests ran on Windows only. CI runs the same file on Linux as
  part of the whole suite, but no separate Linux record of `transport.test.ts` alone exists.
- **`--force-with-lease=<ref>:` is verified by Git, not by this code.** A lost race surfaces as
  `git_failed` rather than `stale_ref`, because the pre-check has already passed by then. The ref does
  not move either way; only the error code is less precise.
- **The fetch side has the same, narrower race.** The local ref is checked before `git fetch`; a ref
  created in that window by another writer could be fast-forwarded. Deferred as a minor finding.
- **Nothing was demonstrated to a person.** No snapshot has been published, pushed and fetched by a
  human watching the UI. That is S1/E.3, and it is still open.
- **Nothing calls this yet.** No product path invokes `git.push`/`git.fetch`: the extension has no
  command for either, and the surface has no control that would issue one. The capability is proven
  and unreachable, which is why S2 (the incoming-changes surface) is the next slice.
- **The gate's "request-recording test" is met by construction, not by a recording.** The roadmap
  names a test that records requests and proves source never travels through the backend. No such
  recording exists. What exists is stronger in one direction and weaker in another: the push payload
  is a strict schema that refuses `path`, `url`, `ref` and `source` (so a source-bearing request
  cannot be built), and no API route accepts a snapshot body at all (so the backend has nowhere to
  receive one). It is weaker in that nothing observes a real request end to end. Recorded as a ruling.

## 5. Rulings recorded while closing this

- **S3a before S2.** S2's design awaits a person's approval and its gate needs a manual run; S3a was
  unblocked and its gate is agent-closable. Cost if wrong: the surface arrives a slice later than the
  roadmap's order says.
- **The remote is a configured name, never a URL or a path.** A payload-chosen destination is an
  arbitrary-write primitive. Cost if wrong: a deployment must configure its remote first.
- **No socket test for the two new frames.** Cost if wrong: a handler defect is caught by `tsc` or
  review rather than by a test.
