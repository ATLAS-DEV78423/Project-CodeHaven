import type { EmailDeliveryPort, RecordingEmailPort } from "./credentials/email.ts";
import type { AccountPorts } from "./ports.ts";

/**
 * The identity group's composition, in one place.
 *
 * `server.ts` composes the auth routes from `AccountPorts`; this module decides
 * whether that group exists at all, from the environment and the three
 * credential stores the composition root already holds. It constructs nothing
 * that owns a resource — no pool, no hasher — so it can be asserted on without
 * a database.
 *
 * The HMAC key is the deployment's, never this file's. There is no default, no
 * per-boot random and no literal: the absence of the variable leaves the group
 * undefined, and the auth routes answer `unsupported` exactly as they do today.
 * A key is not a port — it is a secret the keyed OTP hash is keyed with — so it
 * must never reach a store, a log, an audit payload or a response, and no
 * message here echoes it.
 */

/**
 * HMAC-SHA256 takes a 32-byte key; shorter keys weaken the hash of a 6-digit
 * code far more than the code's own 10^6 space already does.
 */
const MIN_HMAC_KEY_LENGTH = 32;

/** The variable a deployment must set before anyone can sign in. */
const HMAC_KEY_VARIABLE = "CODEHAVEN_AUTH_HMAC_KEY";

/**
 * The three credential stores, taken as a group.
 *
 * Derived from `AccountPorts` rather than declared again: it is the same
 * `accounts`/`credentials`/`challenges` triple the seed and the routes use, so
 * there is no second shape to drift.
 */
export type CredentialStores = Pick<AccountPorts, "accounts" | "credentials" | "challenges">;

/**
 * Thrown when the environment and the wiring disagree.
 *
 * The messages are fixed constants: the short-key refusal names the variable,
 * never the value, and the production refusal names what is missing (a
 * provider), never a key or a code.
 */
export class IdentityConfigurationRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityConfigurationRefused";
  }
}

const SHORT_KEY_MESSAGE = `the ${HMAC_KEY_VARIABLE} environment variable must be at least ${MIN_HMAC_KEY_LENGTH} characters`;

/** The variable the trusted peer presents on `POST /v1/auth/federated` (ADR-0010). */
const FEDERATION_KEY_VARIABLE = "CODEHAVEN_FEDERATION_KEY";

/** A compared secret gets the same floor as a hashed one; see `federationKeyOf`. */
const MIN_FEDERATION_KEY_LENGTH = 32;

const SHORT_FEDERATION_KEY_MESSAGE = `the ${FEDERATION_KEY_VARIABLE} environment variable must be at least ${MIN_FEDERATION_KEY_LENGTH} characters`;

/**
 * The recorder is the only delivery port in this tree, and it is a lie outside
 * development: a code it "sends" lands in an array and nowhere else. Wiring it
 * in production would issue codes to nobody while telling the caller `ok`.
 */
const RECORDER_IN_PRODUCTION_MESSAGE =
  "the identity surface is wired with the recording email port and no email provider is configured: a one-time code would be recorded and never delivered";

/**
 * Whether this port is the recorder.
 *
 * `sent` is the array the recorder keeps and nothing else in this tree has;
 * a real provider therefore passes the production gate without editing this
 * file, which is the point — the refusal is about the lie, not about wiring.
 */
const isRecordingEmailPort = (email: EmailDeliveryPort): boolean =>
  (email as Partial<RecordingEmailPort>).sent !== undefined;

/**
 * The identity group, or nothing.
 *
 * Blank is absent, not a key: `CODEHAVEN_AUTH_HMAC_KEY=` in a shell profile
 * would otherwise become an empty HMAC key that anyone can reproduce. This is
 * the same convention as `realtimeSecretOf` in the composition root, and the
 * same outcome — the routes answer `unsupported` rather than half-registering
 * an account with a credential nothing can verify.
 */
export const identityPortsOf = (options: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly credentials: CredentialStores;
  readonly email: EmailDeliveryPort;
}): AccountPorts | undefined => {
  const hmacKey = options.env[HMAC_KEY_VARIABLE];
  if (hmacKey === undefined || hmacKey.trim() === "") {
    return undefined;
  }
  if (hmacKey.length < MIN_HMAC_KEY_LENGTH) {
    throw new IdentityConfigurationRefused(SHORT_KEY_MESSAGE);
  }
  if (options.env.NODE_ENV === "production" && isRecordingEmailPort(options.email)) {
    throw new IdentityConfigurationRefused(RECORDER_IN_PRODUCTION_MESSAGE);
  }
  // The three stores are returned as given: the seed writes through them, so a
  // second set here would be a second map and a different answer.
  return {
    accounts: options.credentials.accounts,
    credentials: options.credentials.credentials,
    challenges: options.credentials.challenges,
    email: options.email,
    hmacKey,
  };
};

/**
 * The key a trusted peer presents to mint a session (ADR-0010).
 *
 * Same three rules as the HMAC key, for the same reasons: blank is absent (the
 * federated route answers `unsupported`), short is a refusal rather than a
 * weaker secret, and no message here ever echoes the value. The length floor is
 * the same 32 because the key is compared, not hashed: a short one is not
 * brute-forced, it is simply not a secret worth the name.
 *
 * This key is the whole authorization on `POST /v1/auth/federated` — a peer
 * holding it can mint a session for any address — so it must live only in the
 * environment of the process that legitimately needs it.
 */
export const federationKeyOf = (
  env: Readonly<Record<string, string | undefined>>,
): string | undefined => {
  const key = env[FEDERATION_KEY_VARIABLE];
  if (key === undefined || key.trim() === "") {
    return undefined;
  }
  if (key.length < MIN_FEDERATION_KEY_LENGTH) {
    throw new IdentityConfigurationRefused(SHORT_FEDERATION_KEY_MESSAGE);
  }
  return key;
};
