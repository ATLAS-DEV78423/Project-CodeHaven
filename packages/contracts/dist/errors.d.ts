import { z } from "zod";
export declare const errorCodeSchema: z.ZodEnum<{
    unauthorized: "unauthorized";
    forbidden: "forbidden";
    not_found: "not_found";
    invalid_request: "invalid_request";
    conflict: "conflict";
    rate_limited: "rate_limited";
    unsupported: "unsupported";
    internal: "internal";
}>;
export declare const errorEnvelopeSchema: z.ZodObject<{
    code: z.ZodEnum<{
        unauthorized: "unauthorized";
        forbidden: "forbidden";
        not_found: "not_found";
        invalid_request: "invalid_request";
        conflict: "conflict";
        rate_limited: "rate_limited";
        unsupported: "unsupported";
        internal: "internal";
    }>;
    message: z.ZodString;
    correlationId: z.ZodOptional<z.ZodString>;
    details: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
}, z.core.$strict>;
/**
 * Raised when a payload fails contract validation.
 *
 * The message and the issue list carry only the failing path and the schema's own
 * static message, never the rejected value, so repository source, prompts, and
 * secrets cannot leak through a validation failure.
 */
export declare class ContractValidationError extends Error {
    readonly issues: ReadonlyArray<{
        path: string;
        message: string;
    }>;
    constructor(issues: ReadonlyArray<{
        path: string;
        message: string;
    }>);
}
/** Validates `value` against `schema`, throwing {@link ContractValidationError} on failure. */
export declare function parseContract<T>(schema: z.ZodType<T>, value: unknown): T;
export type ErrorCode = z.infer<typeof errorCodeSchema>;
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;
//# sourceMappingURL=errors.d.ts.map