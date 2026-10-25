import assert from "node:assert/strict";
import test from "node:test";
import { reconcile } from "../src/reconcile.ts";
import type { IndexedFile } from "../src/scan.ts";

const file = (path: string, contentHash: string, size = 10, modifiedAt = 1): IndexedFile => ({
  path,
  contentHash,
  size,
  modifiedAt,
});

test("a new file is added, a changed one is modified, a gone one is removed", () => {
  const plan = reconcile(
    [
      file("kept.ts", "a".repeat(64)),
      file("changed.ts", "a".repeat(64)),
      file("gone.ts", "c".repeat(64)),
    ],
    [
      file("kept.ts", "a".repeat(64)),
      file("changed.ts", "b".repeat(64)),
      file("new.ts", "d".repeat(64)),
    ],
  );

  assert.deepEqual(
    plan.added.map((entry) => entry.path),
    ["new.ts"],
  );
  assert.deepEqual(
    plan.modified.map((entry) => entry.path),
    ["changed.ts"],
  );
  assert.deepEqual(plan.removed, ["gone.ts"]);
  assert.equal(plan.unchanged, 1);
});

test("a touched file with identical content is not a modification", () => {
  // The mtime moved; the bytes did not. Comparing mtimes would rewrite the row and,
  // once retrieval exists, invalidate chunks that nobody changed.
  const plan = reconcile(
    [file("a.ts", "a".repeat(64), 10, 1_000)],
    [file("a.ts", "a".repeat(64), 10, 2_000)],
  );
  assert.deepEqual(plan.modified, []);
  assert.deepEqual(plan.added, []);
  assert.deepEqual(plan.removed, []);
  assert.equal(plan.unchanged, 1);
});

test("an unchanged tree produces an empty plan", () => {
  const files = [file("a.ts", "a".repeat(64)), file("b.ts", "b".repeat(64))];
  assert.deepEqual(reconcile(files, files), {
    added: [],
    modified: [],
    removed: [],
    unchanged: 2,
  });
});

test("the plan is deterministic and removals are sorted", () => {
  const plan = reconcile(
    [file("z.ts", "a".repeat(64)), file("y.ts", "a".repeat(64)), file("x.ts", "a".repeat(64))],
    [],
  );
  assert.deepEqual(plan.removed, ["x.ts", "y.ts", "z.ts"]);
});

test("an empty index and an empty tree agree about nothing having happened", () => {
  assert.deepEqual(reconcile([], []), { added: [], modified: [], removed: [], unchanged: 0 });
});
