# I10 — the snapshot transport gets a product caller

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`
**Code commit:** `0b998770`
**Plan:** `docs/superpowers/plans/2026-11-07-i10-snapshot-transport-in-product.md`
**Prior gate:** `docs/evidence/2026-10-31-s3a-transport.md` (the bare-remote transport itself)

## What this closes

S3a proved `git.push`/`git.fetch` against a real bare remote but had **no product caller**. I10 adds
one:

- **Publish Snapshot to Git Remote** (`codehaven.publishSnapshot`): signed-in + connected bridge +
  loaded session → the caller's own lane → resolve the bridge workspace from the open folder →
  `createSnapshot` → `pushSnapshot` → `publishSnapshot`. The remote is the name in
  `codehaven.gitRemote` (default `origin`).
- **Incoming Changes** now fetches a missing snapshot commit once from that remote, then retries the
  diff. A refused fetch stays `commit_not_local`; it never invents a diff or an apply.
- The bridge client sends `git.push`/`git.fetch` with contract-parsed payloads; the API client posts
  snapshot metadata to the real publish route.

## Commands and results

| Command | Result |
|---|---|
| `node --test "apps/desktop-extension/test/**/*.test.ts"` | **482 tests — 481 pass, 0 fail, 1 skip** |
| `node --test apps/local-agent-bridge/test/transport.test.ts` | **7/7 pass** (real clones + bare remote) |
| `node node_modules/typescript/bin/tsc --build --force` | exit 0 |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | exit 0 |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | **440 files, no diagnostics** |
| `git diff --check` | clean (CRLF notices only) |

The extension tests use fakes for the host, bridge and API. The transport suite uses real `git`
repositories and a real bare remote, but does not run the product command or the extension host.

## What this does not prove

- **No selected Git host (S3b).** This is a configured Git remote, not a GitHub/GitLab adapter with
  host auth, branch protection, or host-specific lease behaviour.
- **No human has run the publish command.** The order create → push → publish is asserted through the
  fake seams; no person watched a snapshot leave the machine.
- **No full product conjunction.** The extension tests and the real-remote transport tests are two
  suites, not one run of the command against a real bridge, remote and API.
- **No editor-hosted e2e on this machine.** CI under Xvfb remains the authority.
- Publishing a lane snapshot still depends on that lane's worktree existing locally; a missing
  worktree is refused by the bridge, not repaired.
