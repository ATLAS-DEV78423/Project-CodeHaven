import { z } from "zod";
import { repoRelativePathSchema, sessionIdSchema, userIdSchema } from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

/**
 * Presence: a LEASE, not a record.
 *
 * WHAT MAKES PRESENCE DIFFERENT FROM EVERYTHING ELSE IN THIS CODEBASE
 *
 * Every other durable thing here is history. An activity event is a fact that
 * happened; a plan step is intent; a comment is something somebody said. Presence
 * is none of those. It is the claim "this person is here now", and it is only
 * true while it is being renewed.
 *
 * So a presence row is a lease with an expiry, and three rules follow from that:
 *
 * 1. **It expires by predicate, not by a job.** A read filters
 *    `expires_at > now`, so a process that crashed mid-session leaves no ghost
 *    member: its row simply stops matching. A sweeper would be housekeeping, not
 *    correctness, and nothing depends on one running.
 * 2. **Nothing may require it.** No decision — authorization, conflict
 *    resolution, plan ordering — consults presence. If every presence row
 *    vanished between two requests, the product would lose a coloured dot and
 *    nothing else.
 * 3. **It is never appended to the activity log.** Presence changes on a
 *    heartbeat; the log changes on a decision. Writing heartbeats into a durable
 *    log would turn the cheapest, most frequent signal in the system into
 *    history, and the log's cursor would advance for a reason nobody cares
 *    about. The two are separate stores on purpose.
 *
 * WHAT A LEASE MAY CARRY, AND WHAT IT MAY NOT
 *
 * Identifiers only: a user, a session, and a repository-relative path. Not a
 * prompt, not a task description, not a diff, not a transcript — the roadmap is
 * explicit that identifiers plus a refetch are enough, and a path is an
 * identifier.
 *
 * There is deliberately no free-text field on this type. A `note` or a
 * `summary` would be the obvious place for a caller to put a task description,
 * and the next reader would find a private transcript in the presence table.
 */

/** How long one heartbeat is good for. Short, because presence is cheap to renew. */
export const PRESENCE_TTL_MS = 30_000;

/**
 * The longest lease a client may ask for.
 *
 * A client that asked for an hour would be asking presence to be durable, which
 * is the one thing it must not be. The ceiling is the design, not a limit.
 */
export const PRESENCE_MAX_TTL_MS = 300_000;

/** The shortest useful lease: below this, a heartbeat is a poll. */
export const PRESENCE_MIN_TTL_MS = 1_000;

/** How many leases one read will return. A workspace has people, not millions. */
export const PRESENCE_MAX_LEASES = 500;

/**
 * One live lease, as a reader sees it.
 *
 * `expiresAt` is on the wire rather than implied by the server's clock, so a
 * client can render "last seen 20s ago" without a second request and without
 * assuming its clock agrees with the server's.
 */
export const presenceLeaseSchema = z.strictObject({
  userId: userIdSchema,
  sessionId: sessionIdSchema.optional(),
  /** The repository-relative file the person is looking at, when they say. */
  path: repoRelativePathSchema.optional(),
  seenAt: isoTimestampSchema,
  expiresAt: isoTimestampSchema,
});

export type PresenceLease = z.infer<typeof presenceLeaseSchema>;

/**
 * What a heartbeat may assert.
 *
 * `ttlMs` is clamped by the service rather than rejected: a client asking for a
 * lease longer than `PRESENCE_MAX_TTL_MS` gets the ceiling, because the answer to
 * "keep me here for an hour" is "you are here for five minutes, renew it" — not
 * a validation error about a number the client has no way to know.
 */
export const presencePublishSchema = z.strictObject({
  sessionId: sessionIdSchema.optional(),
  path: repoRelativePathSchema.optional(),
  ttlMs: z.number().int().positive().optional(),
});

export type PresencePublish = z.infer<typeof presencePublishSchema>;
