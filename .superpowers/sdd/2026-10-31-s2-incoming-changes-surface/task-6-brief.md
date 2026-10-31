### Task 6: The seam, and the run against a real server

The paint is the UI lane's; the seam it calls is this lane's. Then the whole thing runs once against
a real server and a real database, through the real client.

**Files:**
- Modify: `apps/desktop-extension/src/shell/host.ts:1-14, 86-88`
- Create: `apps/api/test/snapshots-incoming-live.test.ts`
- Modify: `docs/handoffs/2026-10-31-ui-lane.md` §3
- Create: `docs/evidence/2026-10-31-s2-incoming-changes.md`

**Interfaces:**
- Consumes: everything above.
- Produces: `ShellHost.setIncomingChanges?(presentation: IncomingChangesPresentation): void` — the
  seam the UI lane implements.

- [ ] **Step 1: Publish the seam**

`apps/desktop-extension/src/shell/host.ts` — add the import and the re-export beside the other three
presentations, then:

```ts
  /**
   * Paints the incoming-changes view: what other lanes have published, what each
   * one changes, and which of them this machine can apply.
   *
   * Optional while the view is not contributed, and honest about why: a host
   * with no such view has nothing to paint, and the shell must not fail to
   * start because a surface is missing. It becomes a required method in the same
   * change that contributes the view — the UI lane's, per
   * `docs/handoffs/2026-10-31-ui-lane.md` §3.
   */
  setIncomingChanges?(presentation: IncomingChangesPresentation): void;
```

`vscode-host.ts` is **not touched**: it is the UI lane's file, and an optional method keeps it
compiling without an edit.

- [ ] **Step 2: Write the driven run**

Create `apps/api/test/snapshots-incoming-live.test.ts`, modelled on
`apps/api/test/identity-editor-read-live.test.ts` (real `createApiServer` over Postgres ports, real
`createApiClient`, `CODEHAVEN_ALLOW_IDENTITY_HEADERS=1`).

**Copy that file's schema isolation exactly** — `create schema api_snapshot_incoming_<random>` in
`before`, pool `options: -c search_path=<schema>`, `drop schema … cascade` in `after`. `node --test`
runs test *files* concurrently, and a suite that migrates the shared `DATABASE_URL` database while
another suite is reading it is how CI failed once already (`packages/db/test/migrations.test.ts`,
fixed by giving that test its own throwaway database). Do not migrate the shared database.

It must assert, in one test:

```ts
/**
 * S2's gate, driven rather than watched.
 *
 * A real server over a real database, the extension's own client, and the
 * extension's own model: publish from lane A, read from lane B, review, record
 * an apply, read again — and the row that comes back says "applied to your
 * lane", because the evidence column says which lane it landed in.
 *
 * What it does not prove: that a person saw it. There is no contributed view in
 * this branch; the paint is the UI lane's, and this file stops at the
 * presentation the paint consumes.
 */
test("a second lane sees a snapshot, reviews it, applies it, and the row says so", {
  skip: SKIP_REASON,
}, async () => {
  // 1. A publishes. (snapshots.publish, then POST .../snapshots)
  // 2. B reads its own incoming: GET .../lanes/<B>/snapshots is EMPTY — the
  //    snapshot lives under A — so B reads A's page, which is what
  //    readIncomingChanges does.
  // 3. B's model offers `review` and no `apply` (state is `published`).
  // 4. B reviews: POST .../snapshots/<id>/review. The response's `reviewedBy` is B.
  // 5. B reads again; the model now offers `apply` only if a diff is supplied.
  //    Supply the diff the way the read does — through a stub `gitDiff` that
  //    answers for the published commits, because this suite has no repository.
  // 6. B records the apply into its own lane: POST .../apply.
  // 7. B reads again: the row's description is "Applied to your lane", and a
  //    third client reading the same row sees "Applied to another lane".
});
```

The third client is the point: `appliedLaneId` is what makes those two sentences different, and one
client cannot prove it.

- [ ] **Step 3: Run it**

```bash
node --test apps/api/test/snapshots-incoming-live.test.ts
```
Expected: PASS with `DATABASE_URL` set (this machine has the embedded Postgres on `127.0.0.1:55432`);
`skip` without it. **If it skips, say so in the bundle — a skipped gate is not a met gate.**

- [ ] **Step 4: Amend the handoff**

In `docs/handoffs/2026-10-31-ui-lane.md` §3, replace the "not built yet" block with the shape that
landed: the exact `IncomingChangesPresentation` (including `commands`), the fact that
`setIncomingChanges` is **optional** and must be implemented in `vscode-host.ts` by the UI lane, and
that the UI lane wires the paint (`readIncomingChanges` → `setIncomingChanges`) because it owns
`activate.test.ts`. Say plainly that `activate.ts` is unclaimed and that the UI lane may take it.

- [ ] **Step 5: Write the evidence bundle**

`docs/evidence/2026-10-31-s2-incoming-changes.md`: the gate row by row, the commands and their
results, the node version (re-measured — `node --version`, never copied from a report), and a "what
this does not prove" section that must include: no contributed view paints this; the conflict row
does not enumerate paths (the server stores none and no bridge command reads the local journal —
`git.status` answers branch and head only); a resolved conflict cannot be recorded (`recordApply`
requires `state = 'reviewed'`, so `conflicted` is terminal); the read is one page of 10 per lane; a
tooltip names five paths and counts the rest; and nothing was demonstrated to a person.

**The baseline is stated by test name, never by count.** The Windows baseline's failure count is
itself flaky — the same tree produced 37 and 38 failures across runs, one timing-sensitive
process/signal test. The bundle therefore lists the expected failing *names* and asserts that no
other name appears; a number alone would be a claim about one run dressed up as a claim about the
code.

- [ ] **Step 6: Format, run the whole suite, commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/desktop-extension/src/shell/host.ts apps/api/test/snapshots-incoming-live.test.ts docs
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node node_modules/typescript/bin/tsc --build
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
git add -A apps docs
git commit -m "feat: the incoming-changes seam, and one run against a real server"
```

---

## Self-review

**Spec coverage.** Roadmap §S2's four requirements map to: evidence columns → Task 1; the fourth
view's data (list with state, changed files and counts, review verb, apply verb behind a
proven-present commit) → Tasks 3–5; conflicted-paths plus journal state → Task 4's conflict row, and
Task 6's bundle records that the paths are not readable (see "what this does not prove"); "the
surface saying plainly why apply is unavailable" → Task 4's `blocked` sentences, tested, plus the
seam in Task 6. The gate's "unit tests for the pure model and the wire" → Tasks 1, 3, 4, 5; "one
manual run against a real server and a published snapshot showing list, review and apply" → Task 6,
driven rather than watched, and labelled that way.

**Placeholder scan.** Every step names a file and shows the code or the assertion. Two steps tell the
implementer to match an existing helper's name (`get`/`send`/`workspacePath`/`malformed` in Task 3,
`withRoute` in Task 3's test, the fixture names in Tasks 1 and 5) — those are deliberate: the file
already has them, and inventing a second spelling is the failure mode. No TBD, no "add error
handling", no "similar to Task N".

**Type consistency.** `SnapshotMetadata` gains three fields in Task 1 and every later task reads
those exact names (`reviewedBy`, `appliedLaneId`, `appliedResult`). `IncomingChangeDiff`'s `why`
values are the three Task 5 produces (`commit_not_local`, `bridge_unavailable`, `git_failed`) plus
the absent case Task 4 handles separately. `IncomingChangeCommands` is defined once, in Task 4, and
Task 5's input carries it unchanged. `readSnapshots`'s return type in Task 3 is what Task 5's
`Pick<ApiClient, "readSnapshots">` consumes.

**One deliberate gap, named rather than hidden.** `activate.ts` is not wired in this slice. The
paint is the UI lane's, and `activate.test.ts` is theirs; wiring a paint whose host method is
optional would add HTTP calls to every existing activation test for a surface nobody can see yet.
The seam, the functions and their tests land here; the paint lands there. This is recorded in the
handoff (Task 6, Step 4) and in the bundle (Task 6, Step 5) rather than implied.
