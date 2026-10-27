import assert from "node:assert/strict";
import test from "node:test";
import {
  ContractValidationError,
  errorCodeSchema,
  errorEnvelopeSchema,
  gitErrorCodeSchema,
  parseContract,
} from "../src/errors.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

test("errorEnvelopeSchema accepts a forbidden envelope with a correlation id", () => {
  const envelope = errorEnvelopeSchema.parse({
    code: "forbidden",
    message: "not a member of this workspace",
    correlationId: UUID,
  });
  assert.equal(envelope.code, "forbidden");
  assert.equal(envelope.message, "not a member of this workspace");
  assert.equal(envelope.correlationId, UUID);
});

test("errorCodeSchema rejects codes outside the enum", () => {
  assert.equal(errorCodeSchema.safeParse("not_a_code").success, false);
  assert.equal(errorCodeSchema.safeParse("forbidden").success, true);
  assert.equal(errorEnvelopeSchema.safeParse({ code: "not_a_code", message: "x" }).success, false);
  assert.equal(gitErrorCodeSchema.safeParse("git_dirty").success, true);
  assert.equal(gitErrorCodeSchema.safeParse("git_recovery_required").success, true);
});

test("errorEnvelopeSchema requires a message", () => {
  assert.equal(errorEnvelopeSchema.safeParse({ code: "forbidden" }).success, false);
});

test("errorEnvelopeSchema caps the message at 500 characters", () => {
  assert.equal(
    errorEnvelopeSchema.safeParse({ code: "forbidden", message: "x".repeat(501) }).success,
    false,
  );
  assert.equal(
    errorEnvelopeSchema.safeParse({ code: "forbidden", message: "x".repeat(500) }).success,
    true,
  );
});

test("errorEnvelopeSchema rejects undeclared keys", () => {
  assert.equal(
    errorEnvelopeSchema.safeParse({ code: "forbidden", message: "x", extra: 1 }).success,
    false,
  );
});

test("errorEnvelopeSchema accepts a small details object", () => {
  const envelope = errorEnvelopeSchema.parse({
    code: "conflict",
    message: "version mismatch",
    details: { expected: 1, actual: 2 },
  });
  assert.deepEqual(envelope.details, { expected: 1, actual: 2 });
});

test("errorEnvelopeSchema rejects details with too many keys", () => {
  const details = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, 1]));
  assert.equal(
    errorEnvelopeSchema.safeParse({ code: "conflict", message: "x", details }).success,
    false,
  );
});

test("errorEnvelopeSchema rejects details over the byte cap", () => {
  const details = { blob: "x".repeat(5000) };
  assert.equal(
    errorEnvelopeSchema.safeParse({ code: "conflict", message: "x", details }).success,
    false,
  );
});

test("errorEnvelopeSchema rejects details that cannot be serialized", () => {
  const cyclic: Record<string, unknown> = { count: 1 };
  cyclic.self = cyclic;
  assert.equal(
    errorEnvelopeSchema.safeParse({ code: "conflict", message: "x", details: cyclic }).success,
    false,
  );
  assert.equal(
    errorEnvelopeSchema.safeParse({
      code: "conflict",
      message: "x",
      details: { size: 1n },
    }).success,
    false,
  );
});

test("parseContract returns the parsed value", () => {
  assert.deepEqual(
    parseContract(errorEnvelopeSchema, { code: "conflict", message: "version mismatch" }),
    { code: "conflict", message: "version mismatch" },
  );
});

test("parseContract throws ContractValidationError with path and message issues", () => {
  assert.throws(
    () => parseContract(errorEnvelopeSchema, { code: "conflict" }),
    (error: unknown) => {
      assert.ok(error instanceof ContractValidationError);
      assert.equal(error.message, "contract validation failed");
      assert.ok(error.issues.length > 0);
      for (const issue of error.issues) {
        assert.equal(typeof issue.path, "string");
        assert.equal(typeof issue.message, "string");
      }
      return true;
    },
  );
});

test("parseContract does not echo the rejected value", () => {
  assert.throws(
    () =>
      parseContract(errorEnvelopeSchema, {
        code: "nope",
        message: "token sk-abcdefghijklmnopqrstuvwxyz012345",
      }),
    (error: unknown) => {
      assert.ok(error instanceof ContractValidationError);
      const serialized = JSON.stringify(error.issues);
      assert.equal(serialized.includes("sk-abcdefghijklmnopqrstuvwxyz012345"), false);
      assert.equal(serialized.includes("nope"), false);
      return true;
    },
  );
});
