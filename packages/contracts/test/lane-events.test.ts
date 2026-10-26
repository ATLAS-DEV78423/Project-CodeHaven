import assert from "node:assert/strict";
import test from "node:test";
import { LANE_AGENT_EVENTS_MAX, laneAgentEventsBodySchema } from "../src/lane-events.ts";

const EVENT = {
  type: "progress_summary" as const,
  agentState: "running" as const,
  occurredAt: "2026-10-26T10:00:00.000Z",
  detail: "read a file",
};

const body = (count: number) => ({
  events: Array.from({ length: count }, (_, index) => ({
    eventId: `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    event: EVENT,
  })),
});

test("a well-formed batch parses and keeps the event verbatim", () => {
  const parsed = laneAgentEventsBodySchema.parse(body(2));
  assert.equal(parsed.events.length, 2);
  assert.deepEqual(parsed.events[0]?.event, EVENT);
});

test("an empty batch is refused — a request that appends nothing is a bug, not a no-op", () => {
  assert.equal(laneAgentEventsBodySchema.safeParse({ events: [] }).success, false);
});

test("a batch over the count cap is refused", () => {
  assert.equal(LANE_AGENT_EVENTS_MAX, 20);
  assert.equal(laneAgentEventsBodySchema.safeParse(body(20)).success, true);
  assert.equal(laneAgentEventsBodySchema.safeParse(body(21)).success, false);
});

test("a batch that is legal by count and too large by bytes is refused", () => {
  const paths = Array.from({ length: 200 }, (_, index) => `src/a-very-long-directory-${index}/f.ts`);
  const large = {
    events: Array.from({ length: 20 }, (_, index) => ({
      eventId: `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
      event: { ...EVENT, changedPaths: paths },
    })),
  };
  assert.equal(laneAgentEventsBodySchema.safeParse(large).success, false, "the byte budget is missing");
});

test("a free-form event is refused — the route accepts exactly AgentEvent", () => {
  const freeForm = {
    events: [
      {
        eventId: "00000000-0000-4000-8000-000000000001",
        event: { type: "agent.transcript", text: "the provider's reasoning", agentState: "running" },
      },
    ],
  };
  assert.equal(laneAgentEventsBodySchema.safeParse(freeForm).success, false);
});

test("an event id is required and must be a uuid", () => {
  const missing = { events: [{ event: EVENT }] };
  assert.equal(laneAgentEventsBodySchema.safeParse(missing).success, false);
  const notUuid = { events: [{ eventId: "batch-1", event: EVENT }] };
  assert.equal(laneAgentEventsBodySchema.safeParse(notUuid).success, false);
});

test("an unknown top-level key is refused, not dropped", () => {
  assert.equal(laneAgentEventsBodySchema.safeParse({ ...body(1), laneId: "x" }).success, false);
});
