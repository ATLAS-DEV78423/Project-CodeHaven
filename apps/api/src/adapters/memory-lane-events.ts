import type { LaneEventRecord, LaneId, SessionId, WorkspaceId } from "@codehaven/contracts";
import { sameLaneEventEnvelope } from "../lane-events.ts";
import type {
  LaneEventAppendInput,
  LaneEventAppendResult,
  LaneEventChange,
  LaneEventPage,
  LaneEventPort,
} from "../ports.ts";
import type { MemoryLanePort } from "./memory-sessions.ts";

/**
 * The in-memory reference implementation of `LaneEventPort`.
 *
 * Same role as the other memory adapters: it is the executable port contract the
 * service tests run against and the behaviour a Postgres adapter is measured
 * against. Three decisions here are not arbitrary and must match the table:
 *
 * - **One ordered list, one lane cursor.** `laneSequence` is `max + 1` for that
 *   lane. Nothing renumbers and nothing is inserted out of order.
 * - **The duplicate check runs before the liveness check.** A retry of an event
 *   that is already stored succeeds even if the lane has left since — that is
 *   the in-flight shutdown case — and it returns the original row.
 * - **The projection is written here, not in the service.** `agentStatus` is the
 *   service's derivation, but applying it is the adapter's job so the event and
 *   the lane cannot disagree; in Postgres they are one transaction.
 *
 * It is given the lane store rather than a copy, because the projection it
 * writes must be the row the lane routes read.
 */

type Entry = {
  readonly record: LaneEventRecord;
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
};

export type MemoryLaneEventsPort = LaneEventPort & {
  readonly events: readonly LaneEventRecord[];
};

export const createMemoryLaneEventsPort = (options: {
  readonly lanes: MemoryLanePort;
  readonly now: () => Date;
}): MemoryLaneEventsPort => {
  const entries: Entry[] = [];

  const forLane = (workspaceId: WorkspaceId, laneId: LaneId): Entry[] =>
    entries.filter((entry) => entry.workspaceId === workspaceId && entry.laneId === laneId);

  const append = async (input: LaneEventAppendInput): Promise<LaneEventAppendResult> => {
    const lane = options.lanes.lanes.get(input.laneId);
    if (
      lane === undefined ||
      lane.workspaceId !== input.workspaceId ||
      lane.sessionId !== input.sessionId
    ) {
      return undefined;
    }

    // The idempotency key, before anything else: a retry must succeed even when
    // the lane has left, because the first delivery may have been processed in
    // the same shutdown that took the lane.
    const seen = forLane(input.workspaceId, input.laneId).find(
      (entry) => entry.record.eventId === input.envelope.eventId,
    );
    if (seen !== undefined) {
      return sameLaneEventEnvelope(seen.record, input.envelope)
        ? {
            status: "duplicate",
            laneSequence: seen.record.laneSequence,
            recordedAt: seen.record.recordedAt,
          }
        : { status: "conflict", reason: "event_id_reused" };
    }

    if (lane.leftAt !== undefined) {
      return { status: "conflict", reason: "lane_left" };
    }

    const laneEntries = forLane(input.workspaceId, input.laneId);
    const runHigh = laneEntries
      .filter((entry) => entry.record.runId === input.envelope.runId)
      .reduce((highest, entry) => Math.max(highest, entry.record.runSequence), 0);
    if (input.envelope.runSequence !== runHigh + 1) {
      return { status: "conflict", reason: "run_sequence_conflict" };
    }

    const laneHigh = laneEntries.reduce(
      (highest, entry) => Math.max(highest, entry.record.laneSequence),
      0,
    );
    const record: LaneEventRecord = {
      ...input.envelope,
      laneSequence: laneHigh + 1,
      recordedAt: options.now().toISOString(),
    };
    entries.push({
      record,
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      laneId: input.laneId,
    });

    if (input.agentStatus !== undefined) {
      await options.lanes.setLaneAgentStatus(
        input.workspaceId,
        input.laneId,
        input.agentStatus,
        record.recordedAt,
      );
    }
    return { status: "appended", laneSequence: record.laneSequence, recordedAt: record.recordedAt };
  };

  const replay = async (input: {
    readonly workspaceId: WorkspaceId;
    readonly laneId: LaneId;
    readonly after: number;
    readonly limit: number;
  }): Promise<LaneEventPage> => {
    const laneEntries = forLane(input.workspaceId, input.laneId);
    const latest = laneEntries.reduce(
      (highest, entry) => Math.max(highest, entry.record.laneSequence),
      0,
    );
    const events = laneEntries
      .map((entry) => entry.record)
      .filter((record) => record.laneSequence > input.after)
      .sort((left, right) => left.laneSequence - right.laneSequence)
      .slice(0, input.limit);
    return { events, latest };
  };

  /**
   * The notification read, mirroring the SQL exactly: the same `recorded_at >
   * after` filter, the same inner join on the lane (so a row whose lane is gone
   * is not announced), and the same `recorded_at, lane_id, lane_sequence` order
   * before the limit. A memory adapter that sorted or filtered differently would
   * make the route tests prove a query Postgres does not run.
   */
  const changedAfter = async (input: {
    readonly workspaceId: WorkspaceId;
    readonly after: string;
    readonly limit: number;
  }): Promise<readonly LaneEventChange[]> => {
    const after = Date.parse(input.after);
    const changed: {
      readonly entry: Entry;
      readonly agentStatus: LaneEventChange["agentStatus"];
    }[] = [];
    for (const entry of entries) {
      const lane = options.lanes.lanes.get(entry.laneId);
      if (
        entry.workspaceId !== input.workspaceId ||
        lane === undefined ||
        lane.workspaceId !== entry.workspaceId ||
        Date.parse(entry.record.recordedAt) <= after
      ) {
        continue;
      }
      changed.push({ entry, agentStatus: lane.agentStatus });
    }
    changed.sort((left, right) => {
      const byRecorded =
        Date.parse(left.entry.record.recordedAt) - Date.parse(right.entry.record.recordedAt);
      if (byRecorded !== 0) {
        return byRecorded;
      }
      if (left.entry.laneId !== right.entry.laneId) {
        return left.entry.laneId.localeCompare(right.entry.laneId);
      }
      return left.entry.record.laneSequence - right.entry.record.laneSequence;
    });
    return changed.slice(0, input.limit).map(({ entry, agentStatus }) => ({
      laneId: entry.laneId,
      agentStatus,
      event: entry.record,
    }));
  };

  return {
    get events() {
      return entries.map((entry) => entry.record);
    },
    append,
    replay,
    changedAfter,
  };
};
