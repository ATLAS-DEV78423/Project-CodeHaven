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

/**
 * The real channel: one HTTPS POST to a mail provider.
 *
 * This is the adapter that may run in production, and it is the only one:
 * `identityPortsOf` refuses anything carrying a `sent` array, and this port has
 * none because there is nothing here to assert against — the provider either
 * accepted the message or answered with a status.
 *
 * It throws on a refusal rather than swallowing one. A `send` that quietly
 * failed would let `POST /v1/auth/register` answer `201` while no code was ever
 * issued, and the person would wait for an email that does not exist. A failure
 * here is a failed registration, which is what it is.
 */
export type ResendOptions = {
  readonly apiKey: string;
  /** The verified sender. A provider rejects anything else, so it is not defaulted. */
  readonly from: string;
  /** Injected so a test never touches the network. */
  readonly fetch?: typeof globalThis.fetch;
};

export const createResendEmailPort = ({
  apiKey,
  from,
  fetch: fetchImpl,
}: ResendOptions): EmailDeliveryPort => {
  const doFetch = fetchImpl ?? globalThis.fetch;
  return {
    send: async (message) => {
      const response = await doFetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [message.to],
          subject: message.subject,
          // `text`, not `html`: the body is a plain sentence with a six-digit
          // code in it. Markup would be a place for a code to end up in a
          // rendered link, and there is no link to render.
          text: message.body,
        }),
      });
      if (!response.ok) {
        // The status, never the key and never the body: a provider error can echo
        // the request, and the request carries a one-time code.
        throw new Error(`the mail provider refused the message with ${response.status}`);
      }
    },
  };
};

/**
 * The development channel: one file per message, appended to a directory.
 *
 * It exists because a code that lands in an array is a code nobody can read.
 * The recorder is enough for a test, which has the array in hand; it is not
 * enough for a person at a keyboard, who needs to see what would have been
 * mailed in order to type it. This is the same thing written down.
 *
 * It keeps `sent`, and that is load-bearing rather than convenient:
 * `identityPortsOf` refuses any port that has one when `NODE_ENV` is
 * `production`, so this adapter is refused there for exactly the reason the
 * recorder is. A file on the server's disk is not an inbox, and an adapter that
 * dodged that check would be the failure the check exists to prevent.
 *
 * One file per message rather than one growing log, because the body is the one
 * place a one-time code is allowed to exist outside the delivery channel: a
 * single append-only file would become a log of every code ever issued.
 */
export type FileEmailPort = RecordingEmailPort & {
  /** Where the messages are written. */
  readonly dir: string;
};

export const createFileEmailPort = (options: { readonly dir: string }): FileEmailPort => {
  const sent: OutgoingEmail[] = [];
  let counter = 0;
  return {
    sent,
    dir: options.dir,
    send: async (message) => {
      sent.push(message);
      counter += 1;
      const { mkdir, writeFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      await mkdir(options.dir, { recursive: true });
      // The index keeps two messages to one address from overwriting each other,
      // and the address is not in the filename: a directory listing of a
      // deployment's mail directory should not also be a list of its users.
      const name = `${String(counter).padStart(4, "0")}.txt`;
      await writeFile(
        join(options.dir, name),
        `To: ${message.to}\nSubject: ${message.subject}\n\n${message.body}\n`,
        "utf8",
      );
    },
  };
};
