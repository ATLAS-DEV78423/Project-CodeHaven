import assert from "node:assert/strict";
import test from "node:test";
import { COMMENT_MAX_BODY, commentAnchorSchema, commentBodySchema } from "../src/index.ts";

/**
 * The comment contracts.
 *
 * Two things are load-bearing here and both are about what a comment must NOT
 * be able to say:
 *
 * 1. **A plan-step anchor carries the version it was written against.** Without
 *    one, "this step is wrong" would read as a claim about whatever the step
 *    says now — which is the staleness the field exists to prevent.
 * 2. **A path anchor is repository-relative and versioned.** An absolute path or
 *    a `../` segment would describe a file outside the repository, and a path
 *    with no commit could not be marked outdated when the file moves.
 *
 * The body rules are the third: a comment may span lines, and may not carry the
 * control characters that make one client render a line another client does not.
 */

const STEP = "11111111-1111-4111-8111-111111111111";
const EVENT = "22222222-2222-4222-8222-222222222222";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";

test("a plan-step anchor carries the version it was written against", () => {
  const parsed = commentAnchorSchema.safeParse({
    kind: "plan_step",
    stepId: STEP,
    stepVersion: 3,
  });
  assert.equal(parsed.success, true);

  // The version is required, not defaulted: a default would silently assert
  // "this applies to whatever the step says now".
  assert.equal(commentAnchorSchema.safeParse({ kind: "plan_step", stepId: STEP }).success, false);
  assert.equal(
    commentAnchorSchema.safeParse({ kind: "plan_step", stepId: STEP, stepVersion: 0 }).success,
    false,
  );
});

test("an anchor rejects a field that belongs to another kind", () => {
  // `strictObject` on every variant: a plan-step anchor carrying a `commit` is a
  // client that has misunderstood the shape, and accepting it would store an
  // anchor whose state could never be computed correctly.
  assert.equal(
    commentAnchorSchema.safeParse({
      kind: "plan_step",
      stepId: STEP,
      stepVersion: 1,
      commit: COMMIT,
    }).success,
    false,
  );
});

test("an activity anchor names one event and nothing else", () => {
  assert.equal(commentAnchorSchema.safeParse({ kind: "activity", eventId: EVENT }).success, true);
  // Brands are compile-time only, so a plan-step uuid parses as an event id at
  // runtime — that is why the anchor kinds are separate variants rather than one
  // shape with a `targetId`: the discriminant is the only thing that stops a
  // caller storing an event id as a step id.
  assert.equal(
    commentAnchorSchema.safeParse({ kind: "activity", eventId: "not-a-uuid" }).success,
    false,
  );
});

test("a path anchor is repository-relative and versioned", () => {
  assert.equal(
    commentAnchorSchema.safeParse({ kind: "path", path: "src/index.ts", commit: COMMIT }).success,
    true,
  );

  for (const path of [
    "/etc/passwd",
    "../outside.ts",
    "src/../../escape.ts",
    "C:/Windows",
    "a\\b.ts",
  ]) {
    assert.equal(
      commentAnchorSchema.safeParse({ kind: "path", path, commit: COMMIT }).success,
      false,
      `${path} must be refused`,
    );
  }

  // No commit, no anchor: an unversioned path comment could not be marked
  // outdated when the file changes.
  assert.equal(
    commentAnchorSchema.safeParse({ kind: "path", path: "src/index.ts" }).success,
    false,
  );
});

test("an unknown anchor kind is refused rather than coerced", () => {
  assert.equal(
    commentAnchorSchema.safeParse({ kind: "diff", patch: "@@ -1 +1 @@" }).success,
    false,
  );
});

test("a body is trimmed, and a body of whitespace is not a comment", () => {
  const parsed = commentBodySchema.safeParse("  this line is wrong  ");
  assert.equal(parsed.success, true);
  assert.equal(parsed.success ? parsed.data : undefined, "this line is wrong");

  assert.equal(commentBodySchema.safeParse("   \n\t ").success, false);
  assert.equal(commentBodySchema.safeParse("").success, false);
});

test("a body may span lines and may not carry other control characters", () => {
  // Newlines and tabs are how a comment is written. An escape, a NUL or a bare
  // carriage return is how a terminal or a line-splitter is smuggled in.
  assert.equal(commentBodySchema.safeParse("first line\nsecond\tline").success, true);
  assert.equal(commentBodySchema.safeParse("bell\u0007").success, false);
  assert.equal(commentBodySchema.safeParse("nul\u0000").success, false);
  assert.equal(commentBodySchema.safeParse("carriage\rreturn").success, false);
});

test("a body is bounded", () => {
  assert.equal(commentBodySchema.safeParse("x".repeat(COMMENT_MAX_BODY)).success, true);
  assert.equal(commentBodySchema.safeParse("x".repeat(COMMENT_MAX_BODY + 1)).success, false);
});
