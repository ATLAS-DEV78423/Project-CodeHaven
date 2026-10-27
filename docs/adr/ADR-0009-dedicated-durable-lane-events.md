# ADR-0009: normalized agent events use a dedicated durable lane-event stream

- **Status:** Accepted, pre-code for E8.2
- **Date:** 2026-10-27
- **Deciders:** integration owner for the checkpoint execution plan
- **Amends:** E8.2 of [`2026-10-26-checkpoint-based-development.md`](../superpowers/plans/2026-10-26-checkpoint-based-development.md#14-roadmap-after-this-wave)
- **Supersedes:** nothing

## Context

E8.2 needs the normalized events produced by `AgentAdapter.events()` to reach the server and
drive Mission Control. The adapter contract currently emits the normalized
[`AgentEvent`](../../packages/contracts/src/capabilities.ts), while the API has two related but
different surfaces:

- `lanes.agent_status` is a current projection. The lane service may update it, but it is not a
  history and cannot distinguish a completed run from a failed, cancelled, or interrupted one.
- `activity_events` is the append-only coordination log. It carries the coordination engine's
  events, a server-assigned workspace sequence, and the engine's per-session sequence; see
  [`ADR-0004`](ADR-0004-two-sequences-in-the-activity-log.md). The activity service validates
  coordination events and deliberately exposes no client `POST /activity`; see
  [`collaboration-activity.ts`](../../apps/api/src/collaboration-activity.ts).

The existing workspace SSE stream is a notification/replay view of `activity_events`, not a
second store; see [`realtime-stream.ts`](../../apps/api/src/realtime-stream.ts). Putting agent
events into that table would either misuse the coordination session sequence, add a second
sequence domain to one table, or make the existing stream carry two different kinds of fact. Using
only `setAgentStatus` would discard normalized progress, changed paths, terminal distinctions, and
the durable cursor needed after a disconnect.

Agent events also have a different producer contract. A provider run has an adapter-local handle,
but the server needs an opaque run identity, an ordered retryable envelope, and a way to tell a
normal failure from a crash or disconnect. The provider's native session id must not become that
identity.

## Decision

### 1. Use a dedicated `lane_events` table and lane-scoped route

Normalized agent events use a new append-only `lane_events` table and the following nested route:

```text
POST /v1/workspaces/:workspaceId/sessions/:sessionId/lanes/:laneId/events
GET  /v1/workspaces/:workspaceId/sessions/:sessionId/lanes/:laneId/events?after=N&limit=M
```

The POST is the authenticated ingestion boundary. The GET is the authenticated durable replay
boundary. The table is workspace-scoped with RLS, and stores the normalized event fields plus:

- `event_id` — the immutable idempotency key;
- `run_id` — an opaque CodeHaven run id, fresh for each execution and unrelated to a provider
  session id;
- `run_sequence` — the producer's positive integer, starting at 1 for each run;
- `lane_sequence` — a server-assigned, strictly increasing cursor for that lane;
- `workspace_id`, `session_id`, and `lane_id` — all three scope columns;
- `type`, `agent_state`, optional bounded `detail`, optional validated `changed_paths`,
  `occurred_at`, and server `recorded_at`.

The table does not store an arbitrary provider payload. The route accepts the normalized event
contract and its transport envelope only. `lane_events` is the durable source for agent-run
history; `lanes.agent_status` remains the current status projection and `activity_events` remains
the coordination log. An agent event is not copied into `activity_events`, because two durable
records would create two histories for one provider fact.

The event insert and the corresponding `lanes.agent_status` projection update are one transaction.
The projection never changes `coordination_state`; that remains owned by the coordination engine,
as recorded in [`ADR-0008`](ADR-0008-local-git-worktree-boundary.md) and the lane port contract.

### 2. Authenticate and scope every operation by workspace, session, and lane

Both methods use the ordinary authenticated bearer session. A realtime ticket is not an ingestion
credential. The service must:

1. validate the workspace, session, lane, event id, run id, and sequence shapes;
2. authorize the caller against the **live** workspace membership, never the role cached on the
   device; this follows [`authorization.ts`](../../apps/api/src/authorization.ts);
3. prove that the session belongs to the path workspace and that the lane belongs to both the
   path workspace and path session;
4. for POST, require the authenticated user to be the lane's `actorId` and a live session
   participant. No body field can select the actor, workspace, session, lane owner, or role;
5. for GET, require the same live workspace/session read authorization used by the session and
   lane read surfaces. A member may read only the named lane in the named session.

An absent or foreign session/lane is not distinguishable through the response. A lane that has
left accepts no new event; an identical retry of an already stored event remains idempotent. A
closed session remains readable for replay. It does not accept a new run; only a terminal event
for an already active run may finish an in-flight run during shutdown, and the service must not
allow a new `session_started` after closure.

### 3. Order by run and replay by lane

The producer sends `runId`, `eventId`, and `runSequence` with each normalized event. The server
assigns `laneSequence` while holding the lane's append decision in the same transaction as the
insert. The invariants are:

- one active run per lane;
- `runSequence` is exactly the next sequence for that run;
- `laneSequence` is unique and increases for every stored event in that lane;
- `occurredAt` is provider time and is never used for ordering; `recordedAt` is server time;
- a retry with the same `eventId` and identical immutable envelope is a successful duplicate and
  returns the original row without allocating another `laneSequence`;
- reuse of an `eventId` with different content is a conflict;
- a different event using an already seen `runSequence`, or a gap in `runSequence`, is a conflict;
- events and the lane status projection commit together, or neither is visible.

The route returns machine-readable cursors and conflict codes. It never silently renumbers,
overwrites, or accepts out-of-order events. There is no exactly-once network-delivery claim:
delivery may be retried, while durable storage is idempotent.

### 4. Preserve the run lifecycle and recovery distinctions

The normalized `agentState` remains the provider-neutral state on each event. The server derives a
run lifecycle with these states:

```text
queued -> running -> waiting-approval | blocked | running
                         \-> completed | failed | cancelled
                         \-> interrupted
```

The lifecycle rules are:

- `session_started` creates the run and moves it to `running` (a queued start is represented by
  the run not having emitted its start event yet);
- `status_changed` and `progress_summary` preserve the non-terminal state they carry;
- `approval_waiting` moves the run to `waiting-approval`; a denied or otherwise unusable action
  may leave it `blocked`;
- `files_changed` is non-terminal and carries only its validated path list;
- `session_finished(completed)` is `completed`, `session_finished(failed)` is `failed`, and
  `session_finished(cancelled)` is `cancelled`;
- `session_error` is durable diagnostic evidence. It does not manufacture a completion event. A
  provider failure that subsequently emits `session_finished(failed)` is `failed`; a disconnect
  or crash that ends without a finish is `interrupted` and requires explicit recovery;
- a resumed execution receives a new CodeHaven `runId` and starts a new run sequence. It cannot
  append more events to an interrupted run.

The lane projection maps `running` to `working`, `waiting-approval` and `blocked` to `waiting`,
`interrupted` to `interrupted`, and terminal outcomes to `idle`. The durable lane-event history,
not the `idle` projection, is what tells Mission Control which terminal outcome occurred. No event
may change `coordination_state`, release a claim, or imply that a plan decision was made.

### 5. Reconnect and replay from durable lane cursors

The GET route returns events in ascending `laneSequence` order with `nextCursor`, `latest`, and
`caughtUp`, matching the existing activity replay vocabulary. A client persists the last cursor
only after processing the response and reconnects with `after=N`; the server returns only rows
with `laneSequence > N`. A dropped response is therefore safe to retry, and a reconnect does not
depend on the provider connection or on in-memory adapter state.

E8.2 does not multiplex `lane_events` into the existing workspace SSE stream. That stream remains
the replay/notification path for `activity_events`, whose cursor is a workspace sequence. The
lane-event GET route is the initial live/reconnect contract; a future push transport may notify
that a lane cursor advanced, but it must preserve the lane cursor and durable-first rule rather
than invent a second ordering scheme.

### 6. Apply the privacy boundary before persistence and delivery

The adapter is the first redaction boundary: provider-native frames, prompts, rendered
instructions, transcripts, tool arguments/results, usage, stderr, credentials, environment
values, and provider session identifiers are dropped and never normalized. The route and table
allow only:

- the event type and closed agent-state vocabulary;
- a bounded `detail` intended as a shared status line, never a transcript or source excerpt;
- repository-relative `changedPaths`, validated against the existing path contract and bounded in
  count;
- opaque CodeHaven identifiers, timestamps, and codes.

There is no claim that a server-side regex can safely redact arbitrary provider text. If a future
event cannot be proven to fit this allow-list, it is rejected or omitted at normalization rather
than stored and redacted later. Rejected values are not echoed in responses or logs. API logs
contain identifiers, counts, timings, and result codes only. The agent-start manifest and private
transcript never enter this route; the adapter receives only `renderedInstructions`, consistent
with [`ADR-0006`](ADR-0006-local-index-text-boundary.md).

## Consequences

**What this buys.** Agent-run history has the ordering, idempotency, replay, and lifecycle needed
for E8.2 without weakening the coordination engine's activity contract. Mission Control can show
progress, changed paths, terminal outcomes, and interrupted recovery from a durable lane cursor.
The existing workspace activity log, SSE cursor, authorization rules, and coordination replay
remain single-purpose and unchanged.

**What it costs.** E8.2 adds a migration, strict contracts, a lane-event port/service, route
authorization, memory and PostgreSQL adapters, and replay tests. The initial implementation uses
lane-scoped GET replay rather than adding a second SSE cursor protocol. The lane append decision
must serialize per lane, and the client must retain a cursor and retry conflicts deliberately.

## Alternatives considered

### (a) Put normalized events in `activity_events`

Rejected. `activity_events.session_sequence` is the coordination engine's per-session sequence,
not a general event counter. Agent events have a separate run producer and lifecycle, and they are
not coordination mutations. Mixing them would require a second sequence domain or would make
coordination replay invalid. It would also make the existing activity SSE and activity readers
interpret provider status as coordination fact.

### (b) Use only `lanes.agent_status` and leave the rest as a gap

Rejected for E8.2. It loses intermediate normalized events, changed-path evidence, terminal
distinctions, and reconnect/replay. It would also make a crash look like an ordinary idle or failed
lane unless another unrecorded convention were added.

### (c) Add a client-write endpoint to the existing activity route

Rejected. The activity service intentionally has no client append route because clients could forge
coordination facts. Agent ingestion needs a different authorization rule (the lane actor), a
different sequence domain, and a provider-neutral event schema. A separate route makes that
boundary explicit instead of weakening `/activity`.

### (d) Keep lane events only in the local bridge or extension

Rejected. A local buffer cannot support another authorized client, durable replay after a process
restart, or the Mission Control shared-state contract. The bridge remains the only process launcher
and local source boundary under [`ADR-0008`](ADR-0008-local-git-worktree-boundary.md); it is not the
server's event history.

## Explicit non-goals

- Full transcript, prompt, source, diff, tool-output, stderr, usage, or credential synchronization.
- Server-hosted agent execution, provider credentials in the API, or any process launch outside the
  authenticated local bridge.
- A global total order across lanes. `laneSequence` orders one lane; workspace activity ordering
  remains the separate coordination cursor.
- Exactly-once delivery over HTTP, websocket, SSE, or a provider connection.
- Automatic restart, provider-session recovery policy, or a claim/plan mutation caused by an agent
  event. Recovery is explicit and a resumed run has a new `runId`.
- Approval or cancellation semantics that a provider capability manifest denies; an event route
  does not simulate an unsupported capability.
- Git worktree creation, snapshot publication, apply, conflict recovery, or incoming-change UI;
  those remain CP6 work.
- A CP7 notification/outbox consumer. Lane replay is the E8.2 contract and does not mark
  `outbox_events` delivered.

## Invalidating conditions

Revisit this ADR if the coordination engine is deliberately changed so agent events and
coordination events share one producer sequence and one replay contract, or if the realtime layer
gains a formally specified multiplexed cursor that can preserve both workspace activity and
lane-event ordering without duplicating records. Revisit it immediately if implementing the route
would require accepting raw provider payloads, storing private content, trusting a cached role,
allowing cross-session lane ids, or silently accepting a sequence gap.

## Reference architecture read for this decision

- [`nextsteps.md`](../../nextsteps.md) §3.3 and §4 — E8.2 is open and requires an ADR before code.
- [`progress.md`](../../progress.md) §1.1 and §3 — the loop has never run; activity, SSE, lanes, and
  the adapter contract exist separately.
- [`0010_durable_control_plane.sql`](../../packages/db/migrations/0010_durable_control_plane.sql) —
  the current lane/activity tables, dual sequences, and RLS boundary.
- [`ADR-0003`](ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md) — realtime tickets and live
  membership reauthorization.
- [`ADR-0004`](ADR-0004-two-sequences-in-the-activity-log.md) — why activity has workspace and
  coordination-session sequences.
- [`ADR-0006`](ADR-0006-local-index-text-boundary.md) — local text and agent instruction boundary.
- [`ADR-0008`](ADR-0008-local-git-worktree-boundary.md) — local bridge/worktree and lane metadata
  boundary.
