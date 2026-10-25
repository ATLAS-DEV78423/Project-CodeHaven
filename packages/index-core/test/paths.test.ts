/// <reference types="node" />
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { absolutePathOf, isUnder, repoRelativeOf } from "../src/paths.ts";

const ROOT = path.resolve("/repo/checkout");

test("a file inside the checkout becomes a forward-slash relative path", () => {
  const result = repoRelativeOf(ROOT, path.join(ROOT, "src", "server.ts"));
  assert.deepEqual(result, { ok: true, path: "src/server.ts" });
});

test("a path outside the checkout is refused", () => {
  const outside = path.resolve(ROOT, "..", "elsewhere", "secret.txt");
  assert.deepEqual(repoRelativeOf(ROOT, outside), { ok: false, reason: "outside_root" });
});

test("the root itself is not a file path", () => {
  assert.deepEqual(repoRelativeOf(ROOT, ROOT), { ok: false, reason: "empty" });
});

test("a traversal segment is refused even when it would resolve inside", () => {
  // `repoRelativeOf` resolves first, so `..` never survives it — but a caller
  // handing a relative path straight to the absolute helper does not get that
  // normalisation, and `src/../index.ts` stays inside the checkout while still
  // being a path the contract refuses. Both refusals matter; this is the second.
  assert.equal(absolutePathOf(ROOT, "src/../index.ts"), undefined);
});

test("a relative path round-trips through the absolute helper", () => {
  const absolute = path.join(ROOT, "packages", "index-core", "src", "index.ts");
  const relative = repoRelativeOf(ROOT, absolute);
  assert.equal(relative.ok, true);
  if (!relative.ok) {
    return;
  }
  assert.equal(absolutePathOf(ROOT, relative.path), absolute);
});

test("the absolute helper refuses to leave the checkout", () => {
  assert.equal(absolutePathOf(ROOT, "../outside.txt"), undefined);
  assert.equal(absolutePathOf(ROOT, "src/../../outside.txt"), undefined);
  assert.equal(absolutePathOf(ROOT, "/etc/passwd"), undefined);
  assert.equal(absolutePathOf(ROOT, ""), undefined);
});

test("a nested path is under its directory and a sibling is not", () => {
  assert.equal(isUnder("src", "src/server.ts"), true);
  assert.equal(isUnder("src", "src"), true);
  assert.equal(isUnder("src", "srcx/server.ts"), false);
  assert.equal(isUnder("src", "test/server.ts"), false);
});
