import assert from "node:assert/strict";
import test from "node:test";
import {
  PRESENCE_MAX_TTL_MS,
  PRESENCE_MIN_TTL_MS,
  PRESENCE_TTL_MS,
  presenceLeaseSchema,
  presencePublishSchema,
} from "../src/index.ts";

/**
 * The presence contracts.
 *
 * The important assertion in this file is the one about what presence CANNOT
 * carry. The roadmap says presence may publish identifiers and must not publish
 * prompts, task descriptions, diffs, source or transcripts — and the way to
 * enforce that is not a review, it is a `strictObject` with no free-text field.
 * A caller that tries to attach a note gets a validation error, not a table
 * nobody reads until it is too late.
 */

const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-01T00:00:30.000Z";

test("a lease carries identifiers and nothing else", () => {
  const parsed = presenceLeaseSchema.safeParse({
    userId: USER,
    sessionId: SESSION,
    path: "src/index.ts",
    seenAt: NOW,
    expiresAt: LATER,
  });
  assert.equal(parsed.success, true);
});

test("a lease refuses a free-text field", () => {
  // The failure this prevents: somebody adds `note` for a status line, a client
  // puts a task description in it, and a private sentence ends up in a table
  // every member can read. There is no field for it to go in.
  for (const extra of [
    { note: "reviewing the auth refactor" },
    { summary: "the whole task description" },
    { diff: "@@ -1 +1 @@" },
    { transcript: "…" },
  ]) {
    const parsed = presenceLeaseSchema.safeParse({
      userId: USER,
      seenAt: NOW,
      expiresAt: LATER,
      ...extra,
    });
    assert.equal(parsed.success, false, `${Object.keys(extra)[0]} must be refused`);
  }
});

test("a lease path is repository-relative or absent", () => {
  for (const path of ["/etc/passwd", "../outside.ts", "C:/Windows", "a\\b.ts"]) {
    assert.equal(
      presenceLeaseSchema.safeParse({ userId: USER, path, seenAt: NOW, expiresAt: LATER }).success,
      false,
      `${path} must be refused`,
    );
  }
});

test("a heartbeat may ask for a session, a path, a ttl, or none of them", () => {
  assert.equal(presencePublishSchema.safeParse({}).success, true);
  assert.equal(presencePublishSchema.safeParse({ sessionId: SESSION }).success, true);
  assert.equal(presencePublishSchema.safeParse({ path: "src/index.ts" }).success, true);
  assert.equal(presencePublishSchema.safeParse({ ttlMs: 5_000 }).success, true);
});

test("a heartbeat refuses a ttl that is not a positive whole number of milliseconds", () => {
  // Clamping is the service's job — a client asking for an hour gets the
  // ceiling rather than an error about a number it cannot know. A zero or a
  // negative is different: it is not a lease at all.
  assert.equal(presencePublishSchema.safeParse({ ttlMs: 0 }).success, false);
  assert.equal(presencePublishSchema.safeParse({ ttlMs: -1 }).success, false);
  assert.equal(presencePublishSchema.safeParse({ ttlMs: 1.5 }).success, false);
});

test("a heartbeat refuses an unknown field", () => {
  assert.equal(presencePublishSchema.safeParse({ note: "hello" }).success, false);
  assert.equal(presencePublishSchema.safeParse({ path: "/absolute" }).success, false);
});

test("the ttl constants are ordered, and the default is not the ceiling", () => {
  assert.ok(PRESENCE_MIN_TTL_MS < PRESENCE_TTL_MS);
  assert.ok(PRESENCE_TTL_MS < PRESENCE_MAX_TTL_MS);
  // A default equal to the maximum would make every client's lease the longest
  // one allowed, which is how a lease quietly becomes a session.
  assert.ok(PRESENCE_TTL_MS * 2 <= PRESENCE_MAX_TTL_MS);
});
