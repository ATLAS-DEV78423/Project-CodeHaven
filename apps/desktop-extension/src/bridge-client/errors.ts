import type { ErrorCode } from "@codehaven/contracts";

/**
 * A failure the bridge client reports.
 *
 * The code is the bridge's own error code, so a caller can branch on it
 * without reading the message. The message never carries the token, a path,
 * or any other value the bridge refused to log.
 */
export class BridgeError extends Error {
  readonly code: ErrorCode;
  readonly correlationId?: string;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(
    code: ErrorCode,
    message: string,
    correlationId?: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    if (correlationId !== undefined) {
      this.correlationId = correlationId;
    }
    if (details !== undefined) {
      this.details = details;
    }
  }
}
