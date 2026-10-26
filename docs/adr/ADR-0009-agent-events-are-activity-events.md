# ADR-0009: agent events are activity events, and no second log is created

- **Status:** Accepted
- **Date:** 2026-10-26
- **Deciders:** not recorded
- **Amends:** lane L3 of `docs/superpowers/plans/2026-10-26-the-loop-programme.md`; discharges the
  "ADR for the lane-event route" that `nextsteps.md` §4 requires before E8.2 can be written

## Context

E8.2 delivers the agent-start package to a lane. When it lands, an agent run produces normalized
events (`session_started`, `status_changed`, `progress_summary`, `approval_waiting`, `files_changed`,
`session_finished`, `session_error` — `agentEventSchema` in `packages/contracts/src/capabilities.ts`)
and something has to keep them. `nextsteps.md` names the open question: a new `lane_events` table, or
the existing `activity_events`.

What already exists, read from the migration and the ingest rather than assumed:

- **`activity_events` already has the column.** `lane_id uuid references lanes(id) on delete set
  null` (`packages/db/migrations/0010_durable_control_plane.sql`, line 201). It has been there since
  CP3 and is populated today: `apps/api/src/collaboration-activity.ts` line 162 reads
  `event.payload.laneId`, validates that the lane belongs to the event's session, and passes it to
  `activity.append`, which inserts it into the column.
- **`activity_events.type` has no check constraint.** The migration header says so deliberately
  (line 60). `agent.session_finished` satisfies `eventTypeSchema`'s lowercase-dotted rule and needs no
  schema change to be a legal type.
- **The payload fits.** `agentEventSchema` bounds `detail` to 500 characters and `changedPaths` to
  200 entries. `durableEventSchema` caps a payload at `EVENT_PAYLOAD_MAX_BYTES` (65,536) and
  `EVENT_PAYLOAD_MAX_KEYS` (64). One normalized event is two orders of magnitude under both.
- **The lane is already a first-class ordering subject.** `activity_events.workspace_sequence` gives
  the cursor ADR-0004 argued for, `session_sequence` gives the engine's replay number, and both are
  allocated for every row regardless of which table it went into.

Three things do **not** exist, and each is a decision rather than an oversight:

1. `durableEventSchema` has no `laneId` field. The lane travels inside `payload`, so the column is
   populated by convention, not by contract. A reader that wants lane events must know that
   convention.
2. **`actor_id` is `uuid not null references users(id)`.** An agent is not a user. There is no agent
   identity table, and `systemActorIdSchema` — which exists in `packages/contracts/src/ids.ts` with
   the comment "a system actor speaks for the platform itself" — is used only by memory events and
   would violate the foreign key without a seeded row.
3. There is no index on `lane_id`. A lane-scoped read today scans a workspace's events.

## Decision

**Agent events are `activity_events` rows. No `lane_events` table is created.**

- The event `type` is `agent.<event>`, matching the normalized event name one-for-one
  (`agent.session_started`, `agent.files_changed`, …). The normalized event travels as the payload,
  unmodified, so a reader reconstructs it with `agentEventSchema` and gets back exactly what the
  adapter produced.
- The lane is carried in `payload.laneId`, as every other lane-scoped event already does, and
  `collaboration-activity.ts` continues to validate it against the event's session. No new validation
  path is written.
- **The actor is the lane's `actorId` — the person who started the run.** The log records who is
  accountable for the agent's actions, which is what an audit log is for. The provider is not lost:
  it is in the payload as `providerId`, so attribution can be refined later without a backfill.
- **The session sequence is allocated by the client, as it is for every other event.** The extension
  holds the coordination engine it replays into; the bridge does not, and giving the bridge an
  allocation path would create a second writer of ADR-0004's number. A collision is the existing
  unique-index retry, not a new mechanism.
- One migration adds the missing index:
  `create index activity_events_lane_sequence_idx on activity_events (lane_id, workspace_sequence)
  where lane_id is not null`. Partial, because most events belong to no lane.

The route that accepts them is a thin adapter over the existing append, not a second ingest. It takes
`{ laneId, events: AgentEvent[] }`, stamps each with the caller's `occurredAt` ordering, and appends
through the same `activity.append` every other event uses.

## Consequences

**What this buys.** No new table, no second sequence discipline, no second replay cursor, no second
authorization policy, and no second RLS configuration. ADR-0004's two numbers, ADR-0002's three
policies, and the SSE replay that already exists apply to agent events because agent events are
activity events. A lane's history and its session's history are one stream a person can read in order.

**What it costs — one shared stream.** Agent events now sit in the same log as plan changes, comments
and membership events. A reader that only wants agent output filters by type prefix; it cannot ask the
database for "the agent log" as a separate relation. At the volume this product generates — tens of
events per run, not thousands per second — that is a filter, not a cost.

**What it costs — attribution is coarse.** Every agent event is attributed to a human. If the product
ever needs "this agent, acting on its own authority, did X" as a distinct fact, that requires an agent
identity table and a nullable `agent_id` column. The payload's `providerId` makes that a backfill, not
a reconstruction.

**What it costs — `laneId` is convention, not contract.** A future client can append a lane-scoped
event without setting `payload.laneId` and the row will have a null `lane_id` with no error. This is
the one place the decision is weaker than a typed column, and it is the reason the route above takes
`laneId` as a required top-level field: the route enforces what the schema does not.

**The condition that would invalidate this decision.** If agent events ever need to be immutable
independently of the coordination log — retained after a session is deleted, exported without plan and
comment history, or written at a rate that makes the shared sequence a contention point — the shared
table becomes the wrong home. `activity_events.session_id` cascades on session delete, so today an
agent's history dies with its session. If that becomes unacceptable, that is a new table and a new
ADR, argued from retention rather than from convenience.

## Alternatives considered

**(a) A `lane_events` table with its own sequence.** Rejected. It buys a clean separation and costs a
migration, a second allocation under concurrency, a second RLS policy set, a second cursor, and a
second replay path — for rows that are already representable. Two implementations of one ordering rule
is the failure this repository's ADR-0001 and AGENTS.md §5.1 both name.

**(b) A seeded system user, with agent events attributed to it.** Rejected for now. It makes "the
platform did this" expressible, but it invents an identity row whose authority is undefined — the
system user would be a `users` row that no one can sign in as and that every authorization policy must
then decide about. The lane's owner is a real, already-authorized principal, and the accountability
claim is the true one.

**(c) Add `laneId` to `durableEventSchema` and drop the payload convention.** Deferred, not rejected.
It is the better shape and it is additive (`laneId` optional), but it changes the wire contract for
every existing event producer to fix a convention one new producer is the only user of. If a second
lane-scoped producer appears, do it then, in one commit, with the column and the field named the same.

**(d) Store agent events only in the bridge's local SQLite cache.** Rejected. It puts a local,
disposable cache in the path of the product's durable record, makes a lane's history unreadable from a
second client, and contradicts the product boundary's rule that the audit trail is the server's.
