# ADR-0004: the durable activity log carries two sequences — per workspace for the cursor, per session for replay

- **Status:** Accepted
- **Date:** 2026-10-24
- **Deciders:** not recorded
- **Amends:** wave D4 of `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md`

## Context

D4 of the CP3 plan reads "Durable activity: sequence per workspace, idempotency by event id, outbox,
cursor replay". The coordination engine, which already exists and is proven by 288 tests, does
something different:

```ts
// packages/collaboration-domain/src/engine.ts
sequence: events.length + 1
```

and on replay:

```ts
const expectedSequence = (events.at(-1)?.sequence ?? 0) + 1;
if (event.sequence !== expectedSequence) {
  throw new CoordinationMutationError("conflict", "event-sequence-not-monotonic");
}
```

That number is scoped to **one session's log**. `applyEvents` also rejects an event whose
`sessionId` is not this engine's with `wrong-session`, so an engine instance is a session.

Both requirements are real, and they are not the same number:

- A client that reconnects needs to ask "what happened in this workspace since cursor N" — across
  every session it can see, including events that belong to no session (a membership change). That
  requires a gapless sequence per workspace.
- A replay into the engine must reproduce the log it was built from, which requires the per-session
  number to survive storage unchanged. A per-workspace number cannot serve this: the second session
  opened in a workspace would start at N+1, and `applyEvents` would refuse its first event.

The plan's own stop condition names this class of problem: "if the coordination engine's in-process
`delivery.ts` and the durable outbox disagree about ordering, stop — that is a contract decision, not
an implementation detail." This is that disagreement, found before D4 could build on either number.

## Decision

**Store both. `activity_events` carries `workspace_sequence` and `session_sequence`.**

- `workspace_sequence bigint not null` — gapless per workspace, `unique (workspace_id,
  workspace_sequence)`. This is what a reconnecting client cursors over.
- `session_sequence bigint` — gapless per session, unique among session events
  (`create unique index ... where session_sequence is not null`). This is the engine's number,
  preserved verbatim so a replay is valid.
- `check ((session_id is null) = (session_sequence is null))` — the pair is all-or-nothing. A session
  event without the engine's number could not be replayed; a session-less event with one would claim
  a position in a log it is not part of.

Neither number is derived from the other at read time. D4 allocates both.

`id` is the event id from `@codehaven/contracts`, so idempotency is the primary key: a retried
delivery is a duplicate-key error the ingestor turns into "already applied".

## Consequences

**What this buys.** Neither contract had to be redefined. The engine keeps the sequence its replay
validates, and the client gets a cursor that spans sessions. A future reader who wonders why one
event table has two sequence columns finds the answer in the migration header and here, instead of
"simplifying" one of them away.

**What it costs.** Every append must allocate two numbers, and the two must be allocated in one
transaction or the log can hold an event with a workspace position but no session position. The
paired check makes a half-written event impossible; it does not make the allocation atomic. That is
D4's obligation and is stated as such.

**Gaplessness is a contract, not a constraint.** The unique indexes make a duplicate impossible. They
cannot make a *gap* impossible — a rolled-back transaction can leave one, and `max + 1` allocation
under concurrency needs the retry the unique index forces. A cursor must therefore tolerate a gap it
will never fill, and report it rather than hang. `createEventCursor` in `delivery.ts` already models
this as `gap` versus `delayed`; the durable half must use the same vocabulary.

**The condition that would invalidate this decision.** If the engine's sequence ever stops being
per-session — for example, if a session were redefined as a view over a workspace-wide log — the
second column becomes redundant and should be dropped, not maintained. That is a change to
`engine.ts` and its 288 tests, and it would have to be argued there first.

## Alternatives considered

**(a) One per-workspace sequence, renumbered into the engine on replay.** Rejected. The engine
validates the number it is given; renumbering means mutating the event before applying it, so the
durable record and the projected state would disagree about what the log says. The whole point of a
replayable log is that the bytes are the same.

**(b) One per-session sequence, and derive the workspace cursor by `(occurred_at, id)`.** Rejected.
Two events can share a timestamp, so the ordering would not be total, and a cursor over a non-total
order cannot express "everything after this point" without ambiguity. It also cannot include
session-less events in a defensible position.

**(c) Change the engine to a per-workspace sequence so the plan's wording holds.** Rejected for this
increment. It would rewrite the replay contract and its tests to match a plan sentence, when the
sentence is the thing that was wrong. The engine's per-session scope is also the correct one: a
session is the unit a client replays into.

**(d) Store only the workspace number and let the client re-derive session order.** Rejected. The
client would need every session's event history to compute a session-local index, which is the whole
log — the cursor would be O(history) instead of O(1).
