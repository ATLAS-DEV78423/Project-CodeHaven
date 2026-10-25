import assert from "node:assert/strict";
import test from "node:test";
import { createRateLimiter } from "../src/ratelimit.ts";

const WINDOW_MS = 60_000;

const setup = (limit = 2) => {
  let nowMs = 0;
  const limiter = createRateLimiter({ windowMs: WINDOW_MS, limit, now: () => nowMs });
  return {
    limiter,
    advance: (ms: number): void => {
      nowMs += ms;
    },
  };
};

test("the limit allows exactly limit attempts inside the window", () => {
  const { limiter } = setup(2);

  assert.equal(limiter.check("actor"), true);
  assert.equal(limiter.check("actor"), true);
  assert.equal(limiter.check("actor"), false);
  assert.equal(limiter.check("actor"), false);
});

test("the window resets deterministically when the injected clock passes it", () => {
  const { limiter, advance } = setup(2);

  assert.equal(limiter.check("actor"), true);
  assert.equal(limiter.check("actor"), true);
  assert.equal(limiter.check("actor"), false);

  // Just short of the window: still the same budget.
  advance(WINDOW_MS - 1);
  assert.equal(limiter.check("actor"), false);

  // The far side of the window: a fresh budget.
  advance(1);
  assert.equal(limiter.check("actor"), true);
  assert.equal(limiter.check("actor"), true);
  assert.equal(limiter.check("actor"), false);
});

test("a denied attempt still records against the window", () => {
  const { limiter, advance } = setup(2);

  limiter.check("actor");
  limiter.check("actor");
  assert.equal(limiter.check("actor"), false);

  // The denied attempt counted, so the window that opens next starts from
  // zero only after the full window elapses — never early.
  advance(WINDOW_MS / 2);
  assert.equal(limiter.check("actor"), false);
  advance(WINDOW_MS / 2);
  assert.equal(limiter.check("actor"), true);
});

test("keys are independent: one actor's spend never touches another's", () => {
  const { limiter } = setup(1);

  assert.equal(limiter.check("invite.create alice"), true);
  assert.equal(limiter.check("invite.create alice"), false);
  assert.equal(limiter.check("invite.create bob"), true);
  assert.equal(limiter.check("invite.accept alice"), true);
  assert.equal(limiter.check("invite.create bob"), false);
});

test("a limit of one makes the second attempt in a window fail", () => {
  const { limiter, advance } = setup(1);

  assert.equal(limiter.check("actor"), true);
  assert.equal(limiter.check("actor"), false);
  advance(WINDOW_MS);
  assert.equal(limiter.check("actor"), true);
});
