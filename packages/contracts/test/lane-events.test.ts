import assert from "node:assert/strict";
import test from "node:test";
import { agentEventSchema } from "../src/capabilities.ts";
import {
  LANE_EVENT_PAGE_LIMIT,
  laneEventConflictSchema,
  laneEventEnvelopeSchema,
  laneEventRecordSchema,
  laneEventReplaySchema,
  type RunId,
  runIdSchema,
} from "../src/lane-events.ts";

const EVENT = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const RUN = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const OCCURRED_AT = "2026-10-27T10:00:00.000Z";
const RECORDED_AT = "2026-10-27T10:00:02.000Z";

const envelope = {
  eventId: EVENT,
  runId: RUN,
  runSequence: 1,
  type: "session_started",
  agentState: "running",
  occurredAt: OCCURRED_AT,
} as const;

const record = { ...envelope, laneSequence: 1, recordedAt: RECORDED_AT } as const;

const rejects = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success === false;

test("laneEventEnvelopeSchema accepts a normalized envelope", () => {
  const parsed = laneEventEnvelopeSchema.parse({
    ...envelope,
    detail: "started",
    changedPaths: ["src/index.ts"],
  });
  assert.equal(parsed.runId, RUN);
  assert.equal(parsed.runSequence, 1);
  assert.deepEqual(parsed.changedPaths, ["src/index.ts"]);
});

test("the envelope wraps agentEventSchema instead of redefining its fields", () => {
  // Reference equality, not shape equality: the envelope must carry the very
  // schemas `agentEventSchema` declares, so a field added there arrives here
  // without a second declaration to keep in step.
  for (const field of ["type", "agentState", "occurredAt", "detail", "changedPaths"] as const) {
    assert.equal(
      laneEventEnvelopeSchema.shape[field],
      agentEventSchema.shape[field],
      `${field} must be agentEventSchema's own schema`,
    );
  }
});

test("the envelope adds no free-text field of its own", () => {
  // The allow-list, asserted structurally: an envelope that grew a `prompt` or
  // `transcript` field would change this set, and every such field is exactly
  // what ADR-0009 §6 forbids.
  assert.deepEqual(Object.keys(laneEventEnvelopeSchema.shape).sort(), [
    "agentState",
    "browserActivity",
    "changedPaths",
    "detail",
    "eventId",
    "occurredAt",
    "runId",
    "runSequence",
    "type",
  ]);
  for (const browserActivity of ["started", "finished"]) {
    assert.equal(
      laneEventEnvelopeSchema.safeParse({ ...envelope, type: "browser_activity", browserActivity })
        .success,
      true,
    );
  }
  assert.ok(
    rejects(laneEventEnvelopeSchema, {
      ...envelope,
      type: "browser_activity",
      browserActivity: "https://example.test",
    }),
  );
});

test("runIdSchema is an opaque uuid, not a provider session id", () => {
  assert.equal(runIdSchema.parse(RUN), RUN);
  // A provider session id is free-form text; it cannot be parsed as this id.
  assert.equal(runIdSchema.safeParse("ses_01JABCDEF").success, false);
  assert.equal(runIdSchema.safeParse(RUN.toUpperCase()).success, false);
  const opaque: RunId = runIdSchema.parse(RUN);
  assert.equal(opaque, RUN);
});

test("runSequence must be a positive integer", () => {
  for (const runSequence of [0, -1, 1.5, Number.NaN]) {
    assert.ok(
      rejects(laneEventEnvelopeSchema, { ...envelope, runSequence }),
      `${String(runSequence)} must be refused`,
    );
  }
  assert.equal(rejects(laneEventEnvelopeSchema, { ...envelope, runSequence: "1" }), true);
});

test("an unknown envelope key is rejected, including the fields a caller must not select", () => {
  // actorId, workspaceId, sessionId, laneId and role are the fields the route
  // takes from the path and the session, never from the body.
  for (const key of [
    "actorId",
    "workspaceId",
    "sessionId",
    "laneId",
    "role",
    "laneSequence",
    "recordedAt",
    "prompt",
    "transcript",
    "toolOutput",
    "stderr",
    "providerSessionId",
  ]) {
    assert.ok(
      rejects(laneEventEnvelopeSchema, { ...envelope, [key]: "x" }),
      `an envelope carrying "${key}" must be refused`,
    );
  }
});

test("the envelope refuses an absolute path, a provider transcript, or a prompt as content", () => {
  assert.ok(
    rejects(laneEventEnvelopeSchema, {
      ...envelope,
      type: "files_changed",
      changedPaths: ["/home/dev/repo/src/index.ts"],
    }),
  );
  assert.ok(
    rejects(laneEventEnvelopeSchema, {
      ...envelope,
      type: "files_changed",
      changedPaths: ["C:\\repo\\src\\index.ts"],
    }),
  );
  assert.ok(
    rejects(laneEventEnvelopeSchema, {
      ...envelope,
      type: "files_changed",
      changedPaths: ["../escape.ts"],
    }),
  );
  // `detail` is a status line, not a transcript: 500 characters is the ceiling.
  assert.ok(rejects(laneEventEnvelopeSchema, { ...envelope, detail: "x".repeat(501) }));
  assert.equal(rejects(laneEventEnvelopeSchema, { ...envelope, detail: "x".repeat(500) }), false);
});

test("laneEventRecordSchema adds the server's lane cursor and recording time", () => {
  const parsed = laneEventRecordSchema.parse(record);
  assert.equal(parsed.laneSequence, 1);
  assert.equal(parsed.recordedAt, RECORDED_AT);
  assert.ok(rejects(laneEventRecordSchema, { ...envelope, recordedAt: RECORDED_AT }));
  assert.ok(rejects(laneEventRecordSchema, { ...record, laneSequence: 0 }));
  assert.ok(rejects(laneEventRecordSchema, { ...record, laneSequence: 1.5 }));
  assert.ok(rejects(laneEventRecordSchema, { ...record, recordedAt: "yesterday" }));
  assert.ok(rejects(laneEventRecordSchema, { ...record, extra: true }));
});

test("laneEventReplaySchema bounds the page and carries the cursor vocabulary", () => {
  const parsed = laneEventReplaySchema.parse({
    events: [record],
    nextCursor: 1,
    latest: 1,
    caughtUp: true,
  });
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.nextCursor, 1);

  // An empty lane is a valid replay: the cursor stays where the client was.
  assert.equal(
    laneEventReplaySchema.safeParse({ events: [], nextCursor: 0, latest: 0, caughtUp: true })
      .success,
    true,
  );
  assert.ok(
    rejects(laneEventReplaySchema, {
      events: Array.from({ length: LANE_EVENT_PAGE_LIMIT + 1 }, () => record),
      nextCursor: 1,
      latest: 1,
      caughtUp: true,
    }),
  );
  assert.ok(
    rejects(laneEventReplaySchema, { events: [record], nextCursor: -1, latest: 1, caughtUp: true }),
  );
  assert.ok(rejects(laneEventReplaySchema, { events: [record], nextCursor: 1, latest: 1 }));
  assert.ok(
    rejects(laneEventReplaySchema, { events: [record], nextCursor: 1, latest: 1, caughtUp: "yes" }),
  );
});

test("laneEventConflictSchema is the closed set of append conflicts", () => {
  assert.deepEqual(laneEventConflictSchema.options, [
    "event_id_reused",
    "run_sequence_conflict",
    "lane_left",
  ]);
  assert.equal(laneEventConflictSchema.safeParse("duplicate").success, false);
  assert.equal(laneEventConflictSchema.safeParse("conflict").success, false);
});
