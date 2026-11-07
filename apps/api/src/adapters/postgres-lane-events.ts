import { randomUUID } from "node:crypto";
import type {
  AgentEvent,
  AgentState,
  LaneEventEnvelope,
  LaneEventRecord,
  LaneId,
} from "@codehaven/contracts";
import type { Pool, PoolClient } from "pg";
import { sameLaneEventEnvelope } from "../lane-events.ts";
import type {
  LaneAgentStatus,
  LaneEventAppendInput,
  LaneEventAppendResult,
  LaneEventChange,
  LaneEventPage,
  LaneEventPort,
} from "../ports.ts";
import { inWorkspace } from "./postgres-context.ts";

/**
 * `LaneEventPort` against migration 0015's `lane_events` table.
 *
 * ONE TRANSACTION PER APPEND, and the lane row is locked first. That lock is
 * what makes `lane_sequence` an allocation instead of a race: two deliveries
 * for the same lane serialize on the row, so the second reads the first's
 * `max(lane_sequence)` and takes the next number. The unique constraints are
 * the second declaration — they make a broken allocator fail loudly rather than
 * reuse a cursor — but they are not the serialization.
 *
 * ORDER OF THE CHECKS IS PART OF THE CONTRACT
 *
 * 1. **The lane, scoped to workspace and session.** Absent, foreign or
 *    wrong-session is `undefined`, which the service reports as `not_found`.
 * 2. **The event id.** A retry must succeed even if the lane left after the
 *    first delivery, so the duplicate check runs BEFORE the liveness check.
 *    Identical content returns the original row and allocates nothing; different
 *    content is `event_id_reused`.
 * 3. **Liveness.** A lane that has left takes no new event.
 * 4. **The run sequence.** `max(run_sequence)` for this run plus one, so a gap
 *    and a repeat are the same refusal.
 * 5. **The lane cursor and the insert.**
 * 6. **The projection.** `agent_status` only, and only when the service derived
 *    one. `coordination_state` is never written here: it belongs to the
 *    coordination engine, and an event that could move it could release another
 *    lane's claim.
 *
 * The event and the projection commit together or not at all, which is the part
 * a caller cannot do for itself.
 */

type LaneRow = { readonly left_at: Date | null };

type EventRow = {
  readonly event_id: string;
  readonly run_id: string;
  readonly run_sequence: number;
  readonly lane_sequence: number;
  readonly type: AgentEvent["type"];
  readonly agent_state: AgentState;
  readonly detail: string | null;
  readonly changed_paths: readonly string[];
  readonly browser_activity: "started" | "finished" | null;
  readonly occurred_at: Date;
  readonly recorded_at: Date;
};

const EVENT_COLUMNS = `event_id, run_id, run_sequence, lane_sequence, type, agent_state, detail, changed_paths, browser_activity, occurred_at, recorded_at`;

type ChangeRow = EventRow & {
  readonly lane_id: LaneId;
  readonly agent_status: LaneAgentStatus;
};

const toEnvelope = (row: EventRow): LaneEventEnvelope => ({
  eventId: row.event_id as never,
  runId: row.run_id as never,
  runSequence: row.run_sequence,
  type: row.type,
  agentState: row.agent_state,
  occurredAt: row.occurred_at.toISOString(),
  ...(row.detail === null ? {} : { detail: row.detail }),
  ...(row.changed_paths.length === 0 ? {} : { changedPaths: [...row.changed_paths] }),
  ...(row.browser_activity === null ? {} : { browserActivity: row.browser_activity }),
});

const toRecord = (row: EventRow): LaneEventRecord => ({
  ...toEnvelope(row),
  laneSequence: row.lane_sequence,
  recordedAt: row.recorded_at.toISOString(),
});

const appendIn = async (
  client: PoolClient,
  input: LaneEventAppendInput,
): Promise<LaneEventAppendResult> => {
  const lane = await client.query<LaneRow>(
    `select left_at from lanes
      where id = $1 and workspace_id = $2 and session_id = $3
      for update`,
    [input.laneId, input.workspaceId, input.sessionId],
  );
  const laneRow = lane.rows[0];
  if (laneRow === undefined) {
    return undefined;
  }

  const seen = await client.query<EventRow>(
    `select ${EVENT_COLUMNS} from lane_events
      where workspace_id = $1 and lane_id = $2 and event_id = $3`,
    [input.workspaceId, input.laneId, input.envelope.eventId],
  );
  const seenRow = seen.rows[0];
  if (seenRow !== undefined) {
    return sameLaneEventEnvelope(toEnvelope(seenRow), input.envelope)
      ? {
          status: "duplicate",
          laneSequence: seenRow.lane_sequence,
          recordedAt: seenRow.recorded_at.toISOString(),
        }
      : { status: "conflict", reason: "event_id_reused" };
  }

  if (laneRow.left_at !== null) {
    return { status: "conflict", reason: "lane_left" };
  }

  const run = await client.query<{ highest: string }>(
    `select coalesce(max(run_sequence), 0) as highest from lane_events
      where workspace_id = $1 and lane_id = $2 and run_id = $3`,
    [input.workspaceId, input.laneId, input.envelope.runId],
  );
  if (input.envelope.runSequence !== Number(run.rows[0]?.highest ?? 0) + 1) {
    return { status: "conflict", reason: "run_sequence_conflict" };
  }

  const next = await client.query<{ next: string }>(
    `select coalesce(max(lane_sequence), 0) + 1 as next from lane_events
      where workspace_id = $1 and lane_id = $2`,
    [input.workspaceId, input.laneId],
  );
  const laneSequence = Number(next.rows[0]?.next ?? 1);

  const inserted = await client.query<{ recorded_at: Date }>(
    `insert into lane_events
       (id, workspace_id, session_id, lane_id, event_id, run_id, run_sequence,
        lane_sequence, type, agent_state, detail, changed_paths, browser_activity, occurred_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     returning recorded_at`,
    [
      randomUUID(),
      input.workspaceId,
      input.sessionId,
      input.laneId,
      input.envelope.eventId,
      input.envelope.runId,
      input.envelope.runSequence,
      laneSequence,
      input.envelope.type,
      input.envelope.agentState,
      input.envelope.detail ?? null,
      JSON.stringify(input.envelope.changedPaths ?? []),
      input.envelope.browserActivity ?? null,
      input.envelope.occurredAt,
    ],
  );

  if (input.agentStatus !== undefined) {
    await client.query(
      `update lanes set agent_status = $3, updated_at = now()
        where id = $1 and workspace_id = $2 and left_at is null`,
      [input.laneId, input.workspaceId, input.agentStatus],
    );
  }

  return {
    status: "appended",
    laneSequence,
    recordedAt: (inserted.rows[0]?.recorded_at ?? new Date()).toISOString(),
  };
};

export const createPostgresLaneEventPort = (pool: Pool): LaneEventPort => ({
  append: (input) => inWorkspace(pool, input.workspaceId, (client) => appendIn(client, input)),

  replay: (input) =>
    inWorkspace(pool, input.workspaceId, async (client): Promise<LaneEventPage> => {
      const rows = await client.query<EventRow>(
        `select ${EVENT_COLUMNS} from lane_events
          where workspace_id = $1 and lane_id = $2 and lane_sequence > $3
          order by lane_sequence asc
          limit $4`,
        [input.workspaceId, input.laneId, input.after, input.limit],
      );
      const latest = await client.query<{ latest: string }>(
        `select coalesce(max(lane_sequence), 0) as latest from lane_events
          where workspace_id = $1 and lane_id = $2`,
        [input.workspaceId, input.laneId],
      );
      return {
        events: rows.rows.map(toRecord),
        latest: Number(latest.rows[0]?.latest ?? 0),
      };
    }),

  // Same scope as every other read here. A query outside the transaction-local
  // workspace context returns nothing at all rather than failing, which is the
  // shape of the bug this repository has already had once.
  changedAfter: (input) =>
    inWorkspace(pool, input.workspaceId, async (client): Promise<readonly LaneEventChange[]> => {
      const rows = await client.query<ChangeRow>(
        `select e.lane_id, l.agent_status, e.event_id, e.run_id, e.run_sequence, e.lane_sequence,
                e.type, e.agent_state, e.detail, e.changed_paths, e.browser_activity, e.occurred_at, e.recorded_at
           from lane_events e
           join lanes l on l.id = e.lane_id and l.workspace_id = e.workspace_id
          where e.workspace_id = $1 and e.recorded_at > $2
          order by e.recorded_at asc, e.lane_id asc, e.lane_sequence asc
          limit $3`,
        [input.workspaceId, input.after, input.limit],
      );
      return rows.rows.map((row) => ({
        laneId: row.lane_id,
        agentStatus: row.agent_status,
        event: toRecord(row),
      }));
    }),
});
