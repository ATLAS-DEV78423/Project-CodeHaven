import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPsqlDriver } from "../src/index.ts";

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; CI provides it";

/**
 * The durable lane log's invariants, against the engine rather than the file.
 *
 * `migrations.test.ts` proves the SQL *says* the right thing. This proves
 * PostgreSQL agrees: a check constraint can be written and never applied, and a
 * unique constraint can be named and attached to the wrong pair of columns.
 * Every run uses its own workspace, so the rows are not shared with another test.
 */
test("lane_events refuses what ADR-0009 says it refuses", { skip: SKIP_REASON }, async () => {
  const { execute } = createPsqlDriver({ databaseUrl: DATABASE_URL as string });
  const userId = randomUUID();
  const workspaceId = randomUUID();
  const sessionId = randomUUID();
  const laneId = randomUUID();
  const runId = randomUUID();
  const firstEventId = randomUUID();

  const inWorkspace = (sql: string): string =>
    `select set_config('codehaven.workspace_id', '${workspaceId}', true);\n${sql}`;
  const run = (sql: string, label: string): Promise<void> => execute(inWorkspace(sql), label);

  const append = (
    overrides: {
      readonly id?: string;
      readonly eventId?: string;
      readonly runId?: string;
      readonly runSequence?: number;
      readonly laneSequence?: number;
      readonly type?: string;
      readonly detail?: string | null;
    } = {},
  ): string => {
    const detail = overrides.detail === undefined ? null : overrides.detail;
    const detailSql = detail === null ? "null" : `'${detail.replaceAll("'", "''")}'`;
    return `insert into lane_events
        (id, workspace_id, session_id, lane_id, event_id, run_id, run_sequence,
         lane_sequence, type, agent_state, detail, occurred_at)
      values ('${overrides.id ?? randomUUID()}', '${workspaceId}', '${sessionId}', '${laneId}',
        '${overrides.eventId ?? randomUUID()}', '${overrides.runId ?? runId}',
        ${overrides.runSequence ?? 1}, ${overrides.laneSequence ?? 1},
        '${overrides.type ?? "session_started"}', 'running', ${detailSql}, now())`;
  };

  await execute(
    `insert into users (id, email, display_name) values ('${userId}', '${userId}@example.test', 'Lane Events')`,
    "insert lane-events user",
  );
  await execute(
    `insert into workspaces (id, name, owner_user_id) values ('${workspaceId}', 'Lane Events', '${userId}')`,
    "insert lane-events workspace",
  );
  await run(
    `insert into sessions (id, workspace_id, goal, base_commit, created_by)
       values ('${sessionId}', '${workspaceId}', 'ship E8.2', '${"a".repeat(40)}', '${userId}')`,
    "insert session",
  );
  await run(
    `insert into lanes (id, workspace_id, session_id, actor_id, provider_id, capabilities)
       values ('${laneId}', '${workspaceId}', '${sessionId}', '${userId}', 'opencode', '{"structuredEvents":true}'::jsonb)`,
    "insert lane",
  );

  await run(append({ eventId: firstEventId }), "insert first lane event");

  // The lane cursor is unique per lane: a repeat is a broken append, not a row.
  await assert.rejects(
    run(append({ eventId: randomUUID(), runSequence: 2 }), "repeat a lane sequence"),
    /duplicate key|unique constraint/i,
  );

  // The event id is the idempotency key: a second row for it is a collision,
  // even when it arrives with a fresh lane cursor and run sequence.
  await assert.rejects(
    run(append({ eventId: firstEventId, runSequence: 3, laneSequence: 3 }), "repeat an event id"),
    /duplicate key|unique constraint/i,
  );

  // A run's sequence is contiguous: the same run number twice is refused.
  await assert.rejects(
    run(append({ runSequence: 1, laneSequence: 4 }), "repeat a run sequence"),
    /duplicate key|unique constraint/i,
  );

  // Closed sets: the projection branches on both, so an unknown value is refused.
  await assert.rejects(
    run(append({ runSequence: 5, laneSequence: 5, type: "provider_frame" }), "unknown event type"),
    /check constraint/i,
  );

  // `detail` is a status line, not a transcript.
  await assert.rejects(
    run(append({ runSequence: 6, laneSequence: 6, detail: "x".repeat(501) }), "over-long detail"),
    /check constraint/i,
  );

  // The lane owns the row's lifetime; releasing the lane cannot orphan history.
  await run(`delete from lanes where id = '${laneId}'`, "delete the lane");
  await run(
    `do $$
     declare remaining integer;
     begin
       select count(*) into remaining from lane_events where lane_id = '${laneId}';
       if remaining <> 0 then
         raise exception 'lane delete left % event(s)', remaining;
       end if;
     end $$`,
    "assert the lane's events were deleted with it",
  );
});
