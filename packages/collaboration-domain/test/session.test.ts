import assert from "node:assert/strict";
import test from "node:test";
import type { SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import {
  closeSession,
  createSession,
  GOAL_MAX_LENGTH,
  isSessionPrincipal,
  type SessionInput,
  type SessionPrincipal,
  type SessionRecord,
  type SessionRejectionCode,
  type SessionResult,
  sessionPrincipal,
} from "../src/session.ts";

const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "10000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "10000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "10000000-0000-4000-8000-000000000004" as UserId;
const REVIEWER = "10000000-0000-4000-8000-000000000005" as UserId;

const BASE_COMMIT_40 = "0123456789abcdef0123456789abcdef01234567";
const BASE_COMMIT_64 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const CREATED_AT = "2026-10-23T09:00:00.000Z";
const CLOSED_AT = "2026-10-23T10:00:00.000Z";

const PRIVATE_WORDS = ["prompt", "transcript", "stdout", "credential", "secret", "source"];

const assertNoPrivateWords = (value: unknown): void => {
  const serialized = JSON.stringify(value);
  for (const word of PRIVATE_WORDS) {
    assert.equal(serialized.includes(word), false, `private word leaked: ${word}`);
  }
};

const clock =
  (stamp: string): (() => string) =>
  () =>
    stamp;

const principal = (
  userId: UserId,
  role: SessionPrincipal["role"] = "editor",
): SessionPrincipal => ({
  userId,
  role,
});

const input = (overrides: Partial<SessionInput> = {}): SessionInput => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  goal: "coordinate two lanes over one shared contract",
  baseCommit: BASE_COMMIT_40,
  principals: [principal(ALEX), principal(PRIYA)],
  ...overrides,
});

const open = (overrides: Partial<SessionInput> = {}): SessionRecord => {
  const result = createSession(input(overrides), clock(CREATED_AT));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") throw new Error("session fixture did not open");
  return result.value;
};

const expectRejection = (
  result: SessionResult<SessionRecord>,
  code: SessionRejectionCode,
): void => {
  assert.equal(result.status, "rejected");
  if (result.status === "rejected") assert.equal(result.code, code);
};

test("rejects an input that is not an object", () => {
  for (const candidate of [null, undefined, "session", 42, []]) {
    expectRejection(
      createSession(candidate as unknown as SessionInput, clock(CREATED_AT)),
      "invalid-session",
    );
  }
});

test("rejects a workspace id the contracts schema refuses", () => {
  expectRejection(
    createSession(input({ workspaceId: "not-a-uuid" as WorkspaceId }), clock(CREATED_AT)),
    "invalid-session",
  );
});

test("rejects a session id the contracts schema refuses", () => {
  expectRejection(
    createSession(input({ sessionId: "NOT-A-UUID" as SessionId }), clock(CREATED_AT)),
    "invalid-session",
  );
});

test("reports invalid-session before every other rule", () => {
  const result = createSession(
    {
      workspaceId: "not-a-uuid" as WorkspaceId,
      sessionId: SESSION,
      goal: "",
      baseCommit: "zzzz",
      principals: [],
    } as unknown as SessionInput,
    clock(CREATED_AT),
  );
  expectRejection(result, "invalid-session");
});

test("rejects an empty principal list", () => {
  expectRejection(createSession(input({ principals: [] }), clock(CREATED_AT)), "empty-principals");
});

test("rejects a principal list that is not an array", () => {
  for (const principals of [undefined, {}, "alex", 7]) {
    expectRejection(
      createSession(
        input({ principals: principals as unknown as readonly SessionPrincipal[] }),
        clock(CREATED_AT),
      ),
      "invalid-session",
    );
  }
});

test("reports empty-principals before an invalid goal", () => {
  expectRejection(
    createSession(input({ principals: [], goal: "" }), clock(CREATED_AT)),
    "empty-principals",
  );
});

test("rejects a repeated principal userId", () => {
  expectRejection(
    createSession(
      input({ principals: [principal(ALEX), principal(ALEX, "owner")] }),
      clock(CREATED_AT),
    ),
    "duplicate-principal",
  );
});

test("reports duplicate-principal before an invalid goal", () => {
  expectRejection(
    createSession(
      input({
        principals: [principal(ALEX), principal(ALEX)],
        goal: "x".repeat(GOAL_MAX_LENGTH + 1),
      }),
      clock(CREATED_AT),
    ),
    "duplicate-principal",
  );
});

test("rejects a principal whose userId or role the contracts schemas refuse", () => {
  expectRejection(
    createSession(input({ principals: [principal("nope" as UserId)] }), clock(CREATED_AT)),
    "invalid-session",
  );
  expectRejection(
    createSession(
      input({
        principals: [{ userId: ALEX, role: "wizard" } as unknown as SessionPrincipal],
      }),
      clock(CREATED_AT),
    ),
    "invalid-session",
  );
});

test("rejects a goal that is not a non-empty string", () => {
  expectRejection(createSession(input({ goal: "" }), clock(CREATED_AT)), "invalid-goal");
  expectRejection(
    createSession(input({ goal: undefined as unknown as string }), clock(CREATED_AT)),
    "invalid-goal",
  );
});

test("rejects a goal longer than GOAL_MAX_LENGTH characters", () => {
  expectRejection(
    createSession(input({ goal: "x".repeat(GOAL_MAX_LENGTH + 1) }), clock(CREATED_AT)),
    "invalid-goal",
  );
});

test("accepts a goal of exactly GOAL_MAX_LENGTH characters", () => {
  const goal = "x".repeat(GOAL_MAX_LENGTH);
  const record = open({ goal });
  assert.equal(record.goal.length, GOAL_MAX_LENGTH);
});

test("reports invalid-goal before an invalid base commit", () => {
  expectRejection(
    createSession(input({ goal: "", baseCommit: "zzzz" }), clock(CREATED_AT)),
    "invalid-goal",
  );
});

test("rejects a base commit that is not 40 or 64 lowercase hex characters", () => {
  for (const baseCommit of [
    "",
    "zzzz",
    BASE_COMMIT_40.slice(0, 39),
    `${BASE_COMMIT_40.slice(0, 39)}z`,
    BASE_COMMIT_40.toUpperCase(),
    `${BASE_COMMIT_40}0`,
    ` ${BASE_COMMIT_40}`,
  ]) {
    expectRejection(createSession(input({ baseCommit }), clock(CREATED_AT)), "invalid-base-commit");
  }
});

test("accepts a 64-character base commit", () => {
  assert.equal(open({ baseCommit: BASE_COMMIT_64 }).baseCommit, BASE_COMMIT_64);
});

test("opens a session from the injected clock", () => {
  const record = open();
  assert.equal(record.state, "open");
  assert.equal(record.createdAt, CREATED_AT);
  assert.deepEqual(record.principals, [principal(ALEX), principal(PRIYA)]);
  assert.equal(record.workspaceId, WORKSPACE);
  assert.equal(record.sessionId, SESSION);
  assert.equal(record.baseCommit, BASE_COMMIT_40);
});

test("produces deep-equal records for the same input and a fixed clock", () => {
  const first = createSession(input(), clock(CREATED_AT));
  const second = createSession(input(), clock(CREATED_AT));
  assert.equal(first.status, "ok");
  assert.equal(second.status, "ok");
  if (first.status !== "ok" || second.status !== "ok") return;
  assert.deepEqual(first.value, second.value);
});

test("copies the principal list into the record", () => {
  const principals = [principal(ALEX)];
  const record = open({ principals });
  assert.notEqual(record.principals, principals);
  assert.deepEqual(record.principals, principals);
});

test("closes an open session and leaves every other field alone", () => {
  const record = open();
  const result = closeSession(record, clock(CLOSED_AT));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.value.state, "closed");
  assert.equal(result.value.createdAt, CREATED_AT);
  assert.deepEqual(result.value, { ...record, state: "closed" });
});

test("closing a closed session is idempotent", () => {
  const record = open();
  const closed = closeSession(record, clock(CLOSED_AT));
  assert.equal(closed.status, "ok");
  if (closed.status !== "ok") return;
  const again = closeSession(closed.value, clock("2026-10-23T11:00:00.000Z"));
  assert.equal(again.status, "ok");
  if (again.status !== "ok") return;
  assert.deepEqual(again.value, closed.value);
});

test("closeSession does not mutate its argument", () => {
  const record = open();
  const before = JSON.stringify(record);
  const result = closeSession(record, clock(CLOSED_AT));
  assert.equal(result.status, "ok");
  assert.equal(JSON.stringify(record), before);
  assert.equal(record.state, "open");
});

test("isSessionPrincipal answers membership only", () => {
  const record = open();
  assert.equal(isSessionPrincipal(record, ALEX), true);
  assert.equal(isSessionPrincipal(record, PRIYA), true);
  assert.equal(isSessionPrincipal(record, REVIEWER), false);
  assert.deepEqual(record, open());
});

test("sessionPrincipal returns the principal record or undefined", () => {
  const record = open();
  assert.deepEqual(sessionPrincipal(record, PRIYA), principal(PRIYA));
  assert.equal(sessionPrincipal(record, REVIEWER), undefined);
  assert.deepEqual(record, open());
});

test("neither predicate mutates the record", () => {
  const record = open();
  const before = JSON.stringify(record);
  isSessionPrincipal(record, ALEX);
  sessionPrincipal(record, ALEX);
  assert.equal(JSON.stringify(record), before);
});

test("a created record and its closed form carry none of the private words", () => {
  const record = open();
  assertNoPrivateWords(record);
  const closed = closeSession(record, clock(CLOSED_AT));
  assert.equal(closed.status, "ok");
  if (closed.status === "ok") assertNoPrivateWords(closed.value);
});
