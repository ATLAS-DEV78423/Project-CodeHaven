# ADR-0005: where the transaction lives — D6's four atomicity decisions

- **Status:** Accepted
- **Date:** 2026-10-24
- **Deciders:** not recorded
- **Closes:** the four debts wave D6 of
  `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md` names against the memory
  adapters

## Context

Waves D1–D5 built the CP3 control plane against memory adapters. Those adapters are not a store, and
they were deliberately shaped so that the places a real store must be atomic are visible: each of
them performs a read, a decision and a write with **no `await` between them**. That is the in-memory
form of a transaction, and it means a Postgres adapter that keeps the same shape but adds an `await`
is not a slower implementation — it is a different one, with a race the tests cannot see.

Four of those places could not be closed by a constraint, a retry or a service-side check:

1. **`activity.append` allocates `workspace_sequence` as `max + 1`.** Under READ COMMITTED two
   concurrent appends read the same maximum. The unique `(workspace_id, workspace_sequence)` turns
   the loser into a 23505 with no useful answer, and a retry loop burns a gap for every collision.
   The `session_sequence` check has the same shape: it must compare against the log it is about to
   write into, in the same step.
2. **A session create writes two rows** — the session and its creator as the first participant. The
   port used to expose `createSession` and `addParticipant` separately, so a caller could commit the
   first and lose the second.
3. **The plan's cycle check is a read followed by an insert.** Two concurrent requests adding
   opposite edges could each pass the walk and together close a cycle. A trigger cannot enforce this:
   it would have to read a policed table from inside a write to another one, the recursion trap
   migration 0005 records for `workspaces`.
4. **`outbox_events` has no consumer and no claim protocol.** One process does not need one; two
   processes do, and the shape of the answer (`for update skip locked`) is different from the shape
   of the guess.

## Decision

**The transaction belongs to the port, and the rule belongs to the domain.**

Four decisions, one principle: wherever a read and a write must be indivisible, the port is the unit
that makes them so, and anything the domain decides is passed *into* it rather than re-implemented
inside it.

**(1) `append` serializes per workspace with an advisory lock.** Before any read it takes
`pg_advisory_xact_lock(hashtextextended(workspace_id, 0))`, released at commit. The lock is keyed on
the workspace because the sequence it protects is the workspace's. `hashtextextended` rather than
`hashtext`: a 32-bit key would make two unrelated workspaces occasionally share a lock, which is
never a correctness problem — only needless waiting — and 64 bits makes it negligible.

**(2) `createSession` takes the creator.** The port's signature is
`createSession(session, creator)`, and the adapter writes both rows in one transaction. The first
write is not available on its own, because a session without participants is not a state the product
has: it is invisible to every list that starts from `session_participants`, and the person who made
it cannot end it.

**(3) `addDependency` takes the cycle rule as a predicate.** The signature is
`addDependency(edge, createsCycle)`. The adapter locks the session's `plan_steps` rows, reads the
edge set, calls the predicate, and inserts — all in one transaction. The rule stays in
`collaboration-plan.ts` (`wouldCreateCycle`); it is not rewritten as a recursive CTE. The lock is on
the steps because an edge's endpoints must already exist, so a concurrent step INSERT is a phantom
that cannot be an endpoint of an edge whose ends this statement has already seen.

**(4) The outbox has no claim protocol, and that is recorded rather than installed.** `append` writes
the queue row; `markDelivered` and `markFailed` move it; nothing claims a batch. With one drain there
is nothing to claim against, and a `for update skip locked` claim written ahead of a second process
would be a protocol no test could distinguish from a plain read. The adapter's header states the
shape the answer must take, so the decision is named where it will be needed.

## Consequences

**What this buys.** The guarantees the memory adapters had are now the guarantees Postgres has, and
they are proven rather than asserted: five concurrent appends produce sequences 1–5 with no collision
and no gap, two concurrent opposite edges produce one `added` and one `cycle`, and a refused session
create leaves no participant row. A test that passes on the memory adapter and fails here is now a
missing transaction, which is exactly the diagnostic the memory adapters were shaped to give.

**What it costs.** Appends serialize per workspace, and edge writes serialize per session. Both are
short transactions over small row sets, and the alternative in each case is a wrong answer rather
than a slow one. A per-workspace append lock also means a workspace with a very hot log has a ceiling
— one append at a time — which is the honest ceiling of a gapless sequence and would be the same
under any correct implementation.

**A predicate in a port is a contract a caller can violate.** A caller that passes `() => false`
gets a store that will accept a cycle. That is stated in `PlanPort`'s documentation rather than
prevented, because the alternative was a second definition of "cycle" in SQL, and two definitions of
one rule is how the two ends up disagreeing about a graph the user is looking at. There is exactly
one caller.

**The advisory lock is Postgres-specific.** A different store would need a different mechanism for
the same property. That is acceptable because the port states the property (`append` allocates and
validates atomically), not the mechanism.

**What this decision does NOT cover.** It does not give the outbox a consumer, and it does not put a
process in front of the adapters. Both are named in `progress.md` §8 rather than implied here.

## Alternatives considered

**(a) Allocate `workspace_sequence` in the insert (`insert ... select coalesce(max(...),0)+1`).**
Rejected. It is a read and a write in one statement, not one step: two concurrent inserts both see
the same maximum under READ COMMITTED and one fails on the unique constraint. The statement is
atomic; the read inside it is not.

**(b) Retry on 23505 until it succeeds.** Rejected. Each retry consumes a sequence number, so a
contended log develops permanent gaps — and gaps are a contract this log already promises to report
rather than create. A retry loop also hides the contention instead of bounding it.

**(c) `createSession` plus a separate `addParticipant`, with the service wrapping both in a
transaction.** Rejected. A service-side transaction needs a port-level unit of work, which means
every caller can compose arbitrary statements — a much larger surface than one method that writes
two rows. The narrower fix is the one that cannot be misused.

**(d) Detect cycles with a recursive CTE inside `addDependency`.** Rejected. It works, and it puts
the definition of a cycle in SQL, beside the TypeScript one the service's tests exercise. Two
implementations of one rule drift, and the drift would be invisible until a plan that one accepts
and the other refuses.

**(e) Install `for update skip locked` claiming now, for a consumer that does not exist.** Rejected
for this increment. It is not wrong, it is early: with one drain, a claim and a plain read behave
identically, so the claim would be untested code pretending to be a guarantee. The shape is recorded
instead.

**(f) Drop the tenant predicate from the membership join to make the device read one statement.**
Rejected, and this one was found the hard way — see the correction in `progress.md` §6.19. The join
returns `null` for `removed_at` outside a tenant context, which silently makes `StoredDevice.removedAt`
absent and leaves a removed member's token valid until it expires. The adapter pays a second read
under `codehaven.user_id` instead.
