/**
 * One message on its way out.
 *
 * `to` is already normalized — the service normalizes before it builds
 * the message, so no adapter ever sees a second form of an address.
 * `body` is the one place a one-time code is allowed to exist outside
 * the delivery channel itself; it is never a log line, an audit
 * payload, a URL, or a telemetry field.
 */
export type OutgoingEmail = {
  readonly to: string;
  readonly subject: string;
  readonly body: string;
};

/**
 * Email delivery.
 *
 * The identity rules own the port; the provider is a deployment choice.
 * Swapping SMTP for an API must not touch the account service, and a
 * test never needs a real provider — it records.
 */
export type EmailDeliveryPort = {
  readonly send: (message: OutgoingEmail) => Promise<void>;
};

/**
 * The ONE email normalization function: trim, then lowercase.
 *
 * Every path runs an address through exactly this function before it is
 * stored, looked up, challenged, or delivered: registration, sign-in,
 * verification, password reset, and the case-insensitive uniqueness the
 * database enforces. It lives in one module and is imported everywhere
 * — re-implementing it per call site is how "Alice@Example.com" and
 * "alice@example.com" silently become two accounts.
 */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

/** A delivery port that keeps every message, in order, for assertions. */
export type RecordingEmailPort = EmailDeliveryPort & {
  readonly sent: readonly OutgoingEmail[];
};

/**
 * The in-memory delivery adapter: append to one array.
 *
 * It is what tests assert against — the recipient, the subject, and
 * that the body carried the code the challenge issued — and it doubles
 * as the development strategy until a real provider is chosen.
 */
export const createRecordingEmailPort = (): RecordingEmailPort => {
  const sent: OutgoingEmail[] = [];
  return {
    sent,
    send: async (message) => {
      sent.push(message);
    },
  };
};
