import assert from "node:assert/strict";
import test from "node:test";
import {
  type AgentEvent,
  type EventId,
  laneEventEnvelopeSchema,
  type RunId,
} from "@codehaven/contracts";
import { toLaneEventEnvelopes } from "../src/session/lane-events-producer.ts";

const RUN_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d" as RunId;
const EVENT_ID = "0192f0c4-0000-7000-8000-000000000001" as EventId;
const OCCURRED_AT = "2026-10-27T10:00:00.000Z";

const eventId = (): EventId => EVENT_ID;

const started: AgentEvent = {
  type: "session_started",
  agentState: "running",
  occurredAt: OCCURRED_AT,
  detail: "started",
};

const progress: AgentEvent = {
  type: "progress_summary",
  agentState: "running",
  occurredAt: OCCURRED_AT,
  detail: "reading the plan",
};

const files: AgentEvent = {
  type: "files_changed",
  agentState: "running",
  occurredAt: OCCURRED_AT,
  changedPaths: ["packages/contracts/src/lane-events.ts"],
};

const approval: AgentEvent = {
  type: "approval_waiting",
  agentState: "waiting-approval",
  occurredAt: OCCURRED_AT,
  detail: "waiting for approval",
};

const finishedOk: AgentEvent = {
  type: "session_finished",
  agentState: "completed",
  occurredAt: OCCURRED_AT,
  detail: "completed",
};

const failed: AgentEvent = {
  type: "session_error",
  agentState: "failed",
  occurredAt: OCCURRED_AT,
  detail: "provider exited with code 1",
};

const cancelled: AgentEvent = {
  type: "session_finished",
  agentState: "cancelled",
  occurredAt: OCCURRED_AT,
  detail: "stopped by a person",
};

test("seven normalized events become seven envelopes, sequenced from one", () => {
  const events = [started, progress, files, approval, finishedOk, failed, cancelled];
  const envelopes = toLaneEventEnvelopes({
    runId: RUN_ID,
    events,
    eventId: () => EVENT_ID,
  });

  assert.equal(envelopes.length, 7);
  assert.deepEqual(
    envelopes.map((event) => event.runSequence),
    [1, 2, 3, 4, 5, 6, 7],
  );
  for (const envelope of envelopes) {
    assert.equal(laneEventEnvelopeSchema.safeParse(envelope).success, true);
  }
});

test("a prompt or a transcript cannot ride along", () => {
  const envelope = toLaneEventEnvelopes({ runId: RUN_ID, events: [progress], eventId }).at(0);
  const keys = Object.keys(envelope ?? {});
  assert.deepEqual(keys.sort(), [
    "agentState",
    "detail",
    "eventId",
    "occurredAt",
    "runId",
    "runSequence",
    "type",
  ]);
  assert.equal(JSON.stringify(envelope).includes("renderedInstructions"), false);
});
