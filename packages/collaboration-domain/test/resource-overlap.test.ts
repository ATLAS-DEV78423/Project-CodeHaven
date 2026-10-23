import assert from "node:assert/strict";
import test from "node:test";
import type { CoordinationResource } from "@codehaven/contracts";
import {
  operationsConflict,
  resourcesConflict,
  resourcesOverlap,
} from "../src/resource-overlap.ts";

const file = (
  key: string,
  operation: CoordinationResource["operation"] = "write",
): CoordinationResource => ({
  kind: "file",
  key,
  operation,
  mode: operation === "read" ? "shared" : "exclusive",
});

const directory = (
  key: string,
  operation: CoordinationResource["operation"] = "write",
): CoordinationResource => ({
  kind: "directory",
  key,
  operation,
  mode: operation === "read" ? "shared" : "exclusive",
});

const exact = (
  kind: CoordinationResource["kind"],
  key: string,
  operation: CoordinationResource["operation"] = "write",
  mode: CoordinationResource["mode"] = "exclusive",
): CoordinationResource => ({ kind, key, operation, mode });

test("file and directory resources overlap only on the same path or a directory descendant", () => {
  assert.equal(resourcesOverlap(file("src/index.ts"), file("src/index.ts")), true);
  assert.equal(resourcesOverlap(file("src/index.ts"), file("src/other.ts")), false);
  assert.equal(resourcesOverlap(directory("src"), file("src/index.ts")), true);
  assert.equal(resourcesOverlap(file("src/index.ts"), directory("src")), true);
  assert.equal(resourcesOverlap(directory("src"), directory("src/nested")), true);
  assert.equal(resourcesOverlap(directory("src"), file("test/index.ts")), false);
  assert.equal(resourcesOverlap(file("src/app.ts"), directory("src/app")), false);
});

test("non-path resources overlap only when their canonical kind and key match", () => {
  assert.equal(resourcesOverlap(exact("dependency", "zod"), exact("dependency", "zod")), true);
  assert.equal(
    resourcesOverlap(exact("dependency", "zod"), exact("dependency", "typescript")),
    false,
  );
  assert.equal(resourcesOverlap(exact("dependency", "zod"), exact("config", "zod")), false);
  assert.equal(resourcesOverlap(exact("process", "build"), exact("port", "build")), false);
  assert.equal(resourcesOverlap(exact("git", "commit"), exact("git", "commit")), true);
});

test("shared reads coexist while writes and execution conflict with reads", () => {
  const read = file("src/index.ts", "read");
  assert.equal(operationsConflict(read, file("src/index.ts", "read")), false);
  assert.equal(resourcesConflict(read, file("src/index.ts", "write")), true);
  assert.equal(resourcesConflict(file("src/index.ts", "write"), directory("src", "read")), true);
  assert.equal(
    resourcesConflict(
      exact("dependency", "zod", "read", "shared"),
      exact("dependency", "zod", "read", "shared"),
    ),
    false,
  );
  assert.equal(
    resourcesConflict(
      exact("dependency", "zod", "read", "shared"),
      exact("dependency", "zod", "execute"),
    ),
    true,
  );
});
