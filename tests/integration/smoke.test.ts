import assert from "node:assert/strict";
import test from "node:test";
import * as contracts from "@codehaven/contracts";

test("the contracts package resolves across the workspace boundary", () => {
  assert.ok(contracts);
});
