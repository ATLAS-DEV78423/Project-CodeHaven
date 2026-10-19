import assert from "node:assert/strict";
import test from "node:test";
import { ContractValidationError, parseContract } from "../src/errors.ts";
import {
  durableEventSchema,
  EVENT_PAYLOAD_MAX_BYTES,
  EVENT_PAYLOAD_MAX_KEYS,
  eventCursorSchema,
  eventSchemaVersionSchema,
  eventTypeSchema,
} from "../src/events.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

const envelope = {
  eventId: UUID,
  workspaceId: UUID,
  sessionId: UUID,
  sequence: 42,
  type: "snapshot.published",
  schemaVersion: 1,
  actorId: UUID,
  occurredAt: "2026-10-19T10:00:00.000Z",
  payload: { ref: "refs/cosession/x" },
};

test("durableEventSchema accepts a durable event envelope", () => {
  const event = durableEventSchema.parse(envelope);
  assert.equal(event.sequence, 42);
  assert.equal(event.type, "snapshot.published");
  assert.equal(event.payload.ref, "refs/cosession/x");
});

test("durableEventSchema accepts an event without a session scope", () => {
  const { sessionId: _sessionId, ...workspaceScoped } = envelope;
  assert.equal(durableEventSchema.safeParse(workspaceScoped).success, true);
});

test("durableEventSchema defaults an absent payload to an empty object", () => {
  const { payload: _payload, ...withoutPayload } = envelope;
  assert.deepEqual(durableEventSchema.parse(withoutPayload).payload, {});
});

test("durableEventSchema rejects unknown schema versions", () => {
  assert.equal(durableEventSchema.safeParse({ ...envelope, schemaVersion: 2 }).success, false);
  assert.equal(durableEventSchema.safeParse({ ...envelope, schemaVersion: "1" }).success, false);
});

test("durableEventSchema rejects event types that are not lowercase dotted", () => {
  assert.equal(
    durableEventSchema.safeParse({ ...envelope, type: "Snapshot.Published" }).success,
    false,
  );
  assert.equal(durableEventSchema.safeParse({ ...envelope, type: "notdotted" }).success, false);
});

test("durableEventSchema rejects non-integer or negative sequences", () => {
  assert.equal(durableEventSchema.safeParse({ ...envelope, sequence: -1 }).success, false);
  assert.equal(durableEventSchema.safeParse({ ...envelope, sequence: 1.5 }).success, false);
});

test("durableEventSchema rejects undeclared envelope keys", () => {
  assert.equal(durableEventSchema.safeParse({ ...envelope, extra: true }).success, false);
});

test("durableEventSchema rejects payloads over the byte cap", () => {
  assert.equal(
    durableEventSchema.safeParse({ ...envelope, payload: { blob: "x".repeat(70_000) } }).success,
    false,
  );
});

test("durableEventSchema accepts a payload exactly at the byte cap", () => {
  const payload = { blob: "x".repeat(EVENT_PAYLOAD_MAX_BYTES) };
  const size = Buffer.byteLength(JSON.stringify(payload), "utf8");
  assert.equal(size > EVENT_PAYLOAD_MAX_BYTES, true);
  const exact = { blob: "x".repeat(EVENT_PAYLOAD_MAX_BYTES - (size - EVENT_PAYLOAD_MAX_BYTES)) };
  assert.equal(Buffer.byteLength(JSON.stringify(exact), "utf8"), EVENT_PAYLOAD_MAX_BYTES);
  assert.equal(durableEventSchema.safeParse({ ...envelope, payload: exact }).success, true);
});

test("durableEventSchema rejects a cyclic payload with a typed error", () => {
  const payload: Record<string, unknown> = { count: 1 };
  payload.self = payload;

  assert.throws(
    () => parseContract(durableEventSchema, { ...envelope, payload }),
    (error: unknown) => {
      assert.ok(error instanceof ContractValidationError);
      return true;
    },
  );
});

test("durableEventSchema rejects a BigInt payload with a typed error", () => {
  const payload = { size: 1n };

  assert.throws(
    () => parseContract(durableEventSchema, { ...envelope, payload }),
    (error: unknown) => {
      assert.ok(error instanceof ContractValidationError);
      return true;
    },
  );
});

test("durableEventSchema rejects payloads over the key cap", () => {
  const payload = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, 1]));
  assert.equal(durableEventSchema.safeParse({ ...envelope, payload }).success, false);
});

test("durableEventSchema accepts a payload exactly at the key cap", () => {
  const payload = Object.fromEntries(
    Array.from({ length: EVENT_PAYLOAD_MAX_KEYS }, (_, i) => [`k${i}`, 1]),
  );
  assert.equal(durableEventSchema.safeParse({ ...envelope, payload }).success, true);
});

test("durableEventSchema rejects timestamps that are not UTC", () => {
  assert.equal(
    durableEventSchema.safeParse({ ...envelope, occurredAt: "2026-10-19T10:00:00+02:00" }).success,
    false,
  );
});

test("eventSchemaVersionSchema accepts only version 1", () => {
  assert.equal(eventSchemaVersionSchema.parse(1), 1);
  assert.equal(eventSchemaVersionSchema.safeParse(2).success, false);
});

test("eventTypeSchema accepts lowercase dotted types", () => {
  assert.equal(eventTypeSchema.parse("snapshot.published"), "snapshot.published");
  assert.equal(eventTypeSchema.safeParse("notdotted").success, false);
});

test("eventCursorSchema accepts a cursor and rejects a negative sequence", () => {
  assert.equal(eventCursorSchema.parse({ workspaceId: UUID, lastSequence: 41 }).lastSequence, 41);
  assert.equal(eventCursorSchema.safeParse({ workspaceId: UUID, lastSequence: -1 }).success, false);
});

test("payload caps are the documented limits", () => {
  assert.equal(EVENT_PAYLOAD_MAX_BYTES, 65_536);
  assert.equal(EVENT_PAYLOAD_MAX_KEYS, 64);
});
