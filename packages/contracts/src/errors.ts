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

export const errorEnvelopeSchema = z.strictObject({
  code: errorCodeSchema,
  message: z.string().min(1).max(500),
  correlationId: uuidSchema.optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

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
