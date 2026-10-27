// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so the details byte cap can use Buffer.byteLength.
/// <reference types="node" />
import { z } from "zod";
import { uuidSchema } from "./ids.ts";

export const errorCodeSchema = z.enum([
  "unauthorized",
  "forbidden",
  "not_found",
  "invalid_request",
  "conflict",
  "rate_limited",
  "unsupported",
  "internal",
]);

/** Local bridge classifications that are mapped to a generic wire error by dispatch. */
export const gitErrorCodeSchema = z.enum([
  "git_dirty",
  "git_missing",
  "git_stale",
  "git_unsafe",
  "git_recovery_required",
]);

/** Maximum number of keys an error envelope's `details` may carry. */
const MAX_DETAILS_KEYS = 32;

/** Maximum serialized size of an error envelope's `details`, in bytes. */
const MAX_DETAILS_BYTES = 4096;

/**
 * True when `details` stays inside its key and byte caps.
 *
 * A `details` value that cannot be serialized fails closed: it is rejected
 * rather than allowed to throw out of the schema.
 */
const detailsWithinLimits = (details: Record<string, unknown> | undefined): boolean => {
  if (details === undefined) {
    return true;
  }
  if (Object.keys(details).length > MAX_DETAILS_KEYS) {
    return false;
  }
  try {
    return Buffer.byteLength(JSON.stringify(details), "utf8") <= MAX_DETAILS_BYTES;
  } catch {
    return false;
  }
};

export const errorEnvelopeSchema = z
  .strictObject({
    code: errorCodeSchema,
    message: z.string().min(1).max(500),
    correlationId: uuidSchema.optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((envelope) => detailsWithinLimits(envelope.details), "details is too large");

/**
 * Raised when a payload fails contract validation.
 *
 * The message and the issue list carry only the failing path and the schema's own
 * static message, never the rejected value, so repository source, prompts, and
 * secrets cannot leak through a validation failure.
 */
export class ContractValidationError extends Error {
  readonly issues: ReadonlyArray<{ path: string; message: string }>;

  constructor(issues: ReadonlyArray<{ path: string; message: string }>) {
    super("contract validation failed");
    this.name = "ContractValidationError";
    this.issues = issues;
  }
}

/** Validates `value` against `schema`, throwing {@link ContractValidationError} on failure. */
export function parseContract<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }
  throw new ContractValidationError(
    result.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    })),
  );
}

export type ErrorCode = z.infer<typeof errorCodeSchema>;
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;
export type GitErrorCode = z.infer<typeof gitErrorCodeSchema>;
