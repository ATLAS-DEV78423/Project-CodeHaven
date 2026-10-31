-- CodeHaven snapshot resolution (CP6.9, S4).
-- schema-version: 17
--
-- A conflicted snapshot used to be terminal. `recordApply` matches
-- `state = 'reviewed'`, so once a row reached `conflicted` no code could move
-- it: a person resolved the files in their lane, committed, and the row went on
-- claiming a conflict that nothing could clear.
--
-- WHY THIS IS A COLUMN AND NOT A NEW STATE
--
-- `0016` already gives `merged` a meaning — "reviewed, applied to a target lane,
-- applied_result = 'ok'" — which is a CLEAN apply, not a resolved conflict. Its
-- CHECK requires `applied_result = 'ok'`, so a resolved conflict cannot reach
-- that state, and redefining it would rewrite an invariant that
-- `packages/db/test/migrations.test.ts` pins verbatim.
--
-- A resolution is therefore a record ON the row, not a transition of it. The
-- state answers "what can be done next", and after a resolution the answer is
-- "nothing": the snapshot's work is in the lane's history and no further verb
-- applies to it. `resolved_at` answers the different question "was the conflict
-- settled, and when". Two questions, two fields, and no fourth word for the
-- same condition.
--
-- The CHECK is the second declaration, in the same spirit as 0016's: a
-- resolution is only meaningful on a row that recorded a conflict, so a
-- hand-written UPDATE that stamps it on a published, reviewed or applied row
-- fails loudly instead of leaving a row whose evidence contradicts its state.
-- It names `applied_result` twice for the reason 0016 gives — a CHECK passes
-- when it evaluates to NULL — though here `is null` short-circuits first.
--
-- One line per statement: `migrations.test.ts` scans `alter table … add column`
-- and asserts the declared type verbatim, so a reformatted declaration is a
-- failing test rather than a style choice.

alter table snapshots add column resolved_at timestamptz;

alter table snapshots
  add constraint snapshots_resolved_only_after_conflict check (resolved_at is null or (state = 'conflicted' and applied_result = 'conflicted'));
