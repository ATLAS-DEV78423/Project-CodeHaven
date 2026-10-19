import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";

test("zod is resolvable and validates", () => {
  assert.equal(z.string().parse("ok"), "ok");
});
