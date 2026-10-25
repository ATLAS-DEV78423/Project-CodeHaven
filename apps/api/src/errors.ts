import type { ErrorCode, ErrorEnvelope } from "@codehaven/contracts";

/** A contracts error envelope together with the HTTP status it travels under. */
export type ApiError = {
  readonly status: number;
  readonly body: ErrorEnvelope;
};

/**
 * The status for every code the contracts define.
 *
 * `unsupported` is not in the route table's mapping; 501 is the honest answer
 * for a capability the server knows about but does not implement, and keeping
 * the record total means a new code cannot compile without a status.
 */
const STATUS_BY_CODE: Record<ErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  invalid_request: 400,
  conflict: 409,
  rate_limited: 429,
  unsupported: 501,
  internal: 500,
};

export const httpStatusFor = (code: ErrorCode): number => STATUS_BY_CODE[code];

/**
 * Build an envelope.
 *
 * `code` and `message` are always set. `details` is optional and carries
 * machine-readable context for the one case that needs it: a lost optimistic
 * write returns the row that won, so a client can merge instead of re-reading
 * blind. The contracts schema caps `details` at 32 keys and 4 KiB, which is why
 * only a single plan step is ever put there.
 *
 * Two failures of the same code with no details are still byte-identical, so a
 * caller cannot tell an unknown workspace from one it is not a member of.
 */
export const apiError = (
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): ApiError => ({
  status: httpStatusFor(code),
  body: { code, message, ...(details === undefined ? {} : { details }) },
});

/** The one message every failed authentication produces. */
export const UNAUTHORIZED_MESSAGE = "authentication is required";

export const unauthorized = (): ApiError => apiError("unauthorized", UNAUTHORIZED_MESSAGE);
