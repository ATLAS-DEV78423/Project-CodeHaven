// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so process and Buffer resolve.
/// <reference types="node" />
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { createPostgresPorts } from "./adapters/postgres.ts";
import {
  createFileEmailPort,
  createRecordingEmailPort,
  createResendEmailPort,
  type EmailDeliveryPort,
} from "./credentials/email.ts";
import { DevelopmentSeedRefused, seedDevelopment } from "./dev-seed.ts";
import { federationKeyOf, identityPortsOf } from "./identity.ts";
import { migrateDatabase } from "./migrate.ts";
import { createNotificationService } from "./notifications.ts";
import { createApiServer } from "./server.ts";

/**
 * The composition root.
 *
 * Everything the API needs to be a running process lives here: the database
 * URL, the schema it must have before it listens, the pool every port shares,
 * and the one place the pool and the http server are torn down. `server.ts`
 * composes routes from ports; this file decides which ports exist.
 *
 * It refuses to be vacuous. A server started without a database would answer
 * `unsupported` for every route it cannot persist and `unauthorized` for
 * everything else, which passes a smoke test and proves nothing. So the
 * absence of `DATABASE_URL` is a startup failure, not a degraded mode, and
 * there is no memory-port fallback and no flag to turn one on: a memory-port
 * server is exactly the server this checkpoint exists to refuse.
 */

/** The port a deployment gets when it does not name one. */
const DEFAULT_PORT = 8080;

/**
 * The interface a deployment gets when it does not name one.
 *
 * Loopback, not every interface. This process serves a database of a person's
 * repository source and prompts, and its route table contains endpoints that
 * deliberately skip `authorize` (invite acceptance) next to the credential
 * endpoints, so a wildcard bind would put a password oracle and an invite-token
 * endpoint on whatever network the machine happens to be on. A LAN deployment
 * names `HOST` explicitly; it is not a default.
 */
const DEFAULT_HOST = "127.0.0.1";

/**
 * Thrown when the environment does not say enough to start.
 *
 * It carries the NAME of the variable and never its value. A connection string
 * is a credential, so an error that quoted the thing it refused would put a
 * password into a log the moment the process failed to start.
 */
export class MissingConfigurationError extends Error {
  readonly variable: string;

  constructor(variable: string) {
    super(`the ${variable} environment variable is required`);
    this.name = "MissingConfigurationError";
    this.variable = variable;
  }
}

/** A required variable, refused when it is absent or blank. */
const required = (env: Readonly<Record<string, string | undefined>>, name: string): string => {
  const value = env[name];
  if (value === undefined || value.trim() === "") {
    throw new MissingConfigurationError(name);
  }
  return value;
};

/**
 * The port to listen on.
 *
 * `0` is allowed and means "any free port", which is what the composition test
 * uses. An unparseable value is refused here rather than inside `listen`, so
 * the failure names the variable the operator set. The value is not echoed: it
 * is not a secret, but a message that repeats rejected input is a habit that
 * becomes a leak the first time the input is a credential.
 */
const portOf = (env: Readonly<Record<string, string | undefined>>): number => {
  const raw = env.PORT;
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_PORT;
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("the PORT environment variable is not a port number");
  }
  return port;
};

/** The interface to bind. Blank is absent, and the absent default is loopback. */
const hostOf = (env: Readonly<Record<string, string | undefined>>): string => {
  const raw = env.HOST;
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_HOST;
  }
  return raw.trim();
};

/**
 * The realtime signing key, or nothing at all.
 *
 * Blank is absent, not a key: `CODEHAVEN_REALTIME_SECRET=` in a shell profile
 * would otherwise reach the server as `""`, and an HMAC under a key everyone
 * knows signs tickets anyone can forge. The server already treats an absent
 * secret as an absent feature — the ticket route answers `unsupported` — so
 * the honest composition is to omit it, never to substitute a default key.
 */
const realtimeSecretOf = (
  env: Readonly<Record<string, string | undefined>>,
): { readonly realtimeSecret?: string } => {
  const secret = env.CODEHAVEN_REALTIME_SECRET;
  return secret === undefined || secret.trim() === "" ? {} : { realtimeSecret: secret };
};

/**
 * The delivery port, chosen by the environment.
 *
 * Three channels, in order of what a deployment actually wants:
 *
 * 1. A provider, when `RESEND_API_KEY` and `CODEHAVEN_MAIL_FROM` are both set.
 *    This is the only one `identityPortsOf` will accept in production.
 * 2. A directory of files, when `CODEHAVEN_MAIL_DIR` is set. A developer reads
 *    the code out of `0001.txt`; it is a real channel, not a log.
 * 3. The in-memory recorder, which is the default and reaches nobody. It is
 *    enough for the seed, and for a process whose codes are never read.
 *
 * The order matters: a deployment that sets a provider key and forgets the
 * sender gets the recorder rather than a half-configured provider, because a
 * provider with no `from` is a message every recipient's server rejects.
 */
const emailPortOf = (env: Readonly<Record<string, string | undefined>>): EmailDeliveryPort => {
  const apiKey = env.RESEND_API_KEY;
  const from = env.CODEHAVEN_MAIL_FROM;
  if (apiKey !== undefined && apiKey.trim() !== "" && from !== undefined && from.trim() !== "") {
    return createResendEmailPort({ apiKey, from });
  }
  const dir = env.CODEHAVEN_MAIL_DIR;
  // File port carries a `sent` array, which `identityPortsOf` refuses in
  // production. Picking it here in prod would fail later with a confusing
  // message, so fall through to the recorder and let that refusal fire.
  if (dir !== undefined && dir.trim() !== "" && env.NODE_ENV !== "production") {
    return createFileEmailPort({ dir });
  }
  return createRecordingEmailPort();
};

/**
 * Thrown when a production deployment connects as a role that ignores
 * row-level security.
 *
 * It names the property, never the role. A role name is not a credential, but it
 * is still input from a database this process is refusing, and an error that
 * repeats the other side's data is the habit that becomes a leak.
 */
export class PrivilegedDatabaseRoleError extends Error {
  constructor() {
    super("the database role bypasses row-level security");
    this.name = "PrivilegedDatabaseRoleError";
  }
}

/**
 * Whether this start must be served by a role that enforces RLS.
 *
 * Only a production deployment. A developer's local or embedded Postgres is
 * routinely a superuser, and the guard's subject is the silent production
 * failure — a tenant-isolation policy that reads green but does nothing — not
 * a convenience anyone chose on their own laptop. This is the same production
 * gate the dev seed and the identity ports already refuse on, so a local test
 * run does not become the thing the guard forbids.
 */
const mustEnforceRowLevelSecurity = (
  env: Readonly<Record<string, string | undefined>>,
): boolean => env.NODE_ENV === "production";

/**
 * Refuse to serve when the connected role voids every policy.
 *
 * RLS is the whole tenancy model — every tenant table has a policy, and the
 * routes deliberately reuse one pool. A superuser or a `BYPASSRLS` role ignores
 * those policies unconditionally (ADR and `ci.yml`: even under `FORCE ROW LEVEL
 * SECURITY`, a superuser bypasses), so a production `DATABASE_URL` that
 * connects as one turns every "the policy rejected this read" test into a
 * green lie. The check runs once, at startup, before the server listens: a
 * deployment must fail to boot rather than serve cross-tenant reads.
 *
 * The one-row query is deliberately independent of `current_user` being listed
 * in `pg_roles`: `is_superuser` is the effective setting and `EXISTS` degrades
 * to `false` rather than to zero rows, so a role name the catalog does not list
 * never reads back as "safe" by accident.
 */
export const assertRoleEnforcesRowLevelSecurity = async (
  query: (
    sql: string,
  ) => Promise<
    { readonly rows: ReadonlyArray<{ readonly superuser: boolean; readonly bypassrls: boolean }> }
  >,
): Promise<void> => {
  const { rows } = await query(
    "SELECT (SELECT current_setting('is_superuser') = 'on') AS superuser, " +
      "EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolbypassrls) AS bypassrls",
  );
  const role = rows[0];
  if (role === undefined || role.superuser || role.bypassrls) {
    throw new PrivilegedDatabaseRoleError();
  }
};

/** A running API, and the one way to stop it. */
export type StartedApi = {
  readonly url: string;
  /** Stops accepting, drops open connections, closes the pool. Idempotent. */
  readonly close: () => Promise<void>;
};

/**
 * The development seed, when and only when it is asked for.
 *
 * Two gates, and both are load-bearing:
 *
 * 1. `CODEHAVEN_DEV_SEED=1`. Nothing else turns it on — not a profile, not a
 *    database that happens to be empty, not a missing flag. A seed that ran by
 *    default would be a known password on every deployment.
 * 2. Production refuses even with the flag set, before the password is read, so
 *    the refusal cannot be about a value and cannot leak one. The same rule as
 *    the absent realtime secret: an unset variable must never resolve to a
 *    working default.
 *
 * The password is required rather than defaulted. A default would be a
 * credential in this file, printed nowhere and equal for everyone; naming the
 * variable in a refusal is the honest alternative, and `required` names it
 * without echoing it. The address is fixed (`DEVELOPMENT_SEED_EMAIL`) and is
 * documented in the runbook, because a log line is not where a runbook lives.
 *
 * The delivery port is the in-process recorder, for the reason the seed gives:
 * there is no provider yet, and the code never leaves this process. What is
 * logged is ids and counts — a workspace id, a session id — never the address,
 * the password or the one-time code.
 */
const seedIfAsked = async (
  env: Readonly<Record<string, string | undefined>>,
  ports: ReturnType<typeof createPostgresPorts>,
): Promise<void> => {
  if (env.CODEHAVEN_DEV_SEED !== "1") {
    return;
  }
  if (env.NODE_ENV === "production") {
    throw new DevelopmentSeedRefused();
  }
  const password = required(env, "CODEHAVEN_DEV_SEED_PASSWORD");
  // Optional, because a placeholder base commit is still a session: it just
  // refuses at the first lane. A person who wants a run passes their HEAD.
  const baseCommit = env.CODEHAVEN_DEV_SEED_BASE_COMMIT;
  const seeded = await seedDevelopment({
    ports: {
      accounts: ports.accounts,
      credentials: ports.credentials,
      challenges: ports.challenges,
      workspaces: ports.workspaces,
      membershipWrites: ports.membershipWrites,
      memberships: ports.memberships,
      repositoryLinks: ports.repositoryLinks,
      sessions: ports.collaboration.sessions,
      lanes: ports.collaboration.lanes,
      audit: ports.audit,
    },
    email: createRecordingEmailPort(),
    password,
    ...(baseCommit === undefined ? {} : { baseCommit }),
  });
  process.stdout.write(
    `codehaven development seed: workspace ${seeded.workspaceId} session ${seeded.sessionId} lane ${seeded.laneId}\n`,
  );
};

/**
 * Start the API against `env`.
 *
 * The order is the contract: configuration is refused first, so a refusal
 * leaves nothing to close; then the schema is applied, because a server that
 * listens against a database without its tables fails every route with an
 * error that reads like a code defect; then the ports, then the listener.
 *
 * The pool is created here rather than by `createPostgresPortsFromUrl` for one
 * reason: that factory builds a pool it does not return, so nothing could
 * close it, and a composition root that cannot close its own pool leaks a
 * handle on every start. It calls the same `createPostgresPorts` — there is no
 * second adapter factory.
 */
export const startApi = async (
  env: Readonly<Record<string, string | undefined>>,
): Promise<StartedApi> => {
  const databaseUrl = required(env, "DATABASE_URL");
  const port = portOf(env);
  const host = hostOf(env);

  const pool = new Pool({ connectionString: databaseUrl });

  // The delivery port is built once and handed to the identity group. Which one
  // it is depends on the environment; see `emailPortOf`. In production a port
  // that only records is refused by `identityPortsOf` before anything listens.
  const email = emailPortOf(env);

  let ports: ReturnType<typeof createPostgresPorts>;
  let accountPorts: ReturnType<typeof identityPortsOf>;
  let federationKey: string | undefined;
  try {
    await migrateDatabase(pool);
    // A production role that bypasses RLS would serve every tenant table with
    // its policies silently off. Refuse to boot rather than read green. The
    // migration ran first, so a connection is already open and this query costs
    // no new pool checkout; a refusal closes the pool with every other failure.
    if (mustEnforceRowLevelSecurity(env)) {
      await assertRoleEnforcesRowLevelSecurity((sql) => pool.query(sql));
    }
    ports = createPostgresPorts({ pool });
    // The identity group, from the same three credential stores the seed and
    // the routes use. A refusal here — a short key, or the recorder named in
    // production — happens before the seed writes and before anything listens,
    // and the catch below closes the pool.
    accountPorts = identityPortsOf({
      env,
      credentials: {
        accounts: ports.accounts,
        credentials: ports.credentials,
        challenges: ports.challenges,
      },
      email,
    });
    // The peer key, read in the same block so a short one refuses at startup
    // rather than leaving the federated route silently open to nothing.
    federationKey = federationKeyOf(env);
    // The seed writes through the same ports the routes serve from, and a
    // refusal here closes the pool with every other failure in this block: a
    // half-seeded database must not become a listening server.
    await seedIfAsked(env, ports);
  } catch (error) {
    // Nothing was listening yet, but the pool is already open. Leaving it open
    // would keep the process alive after a failed start.
    await pool.end();
    throw error;
  }

  // One instance of each shared port: `membershipWrites` and `audit` are the
  // same rows seen by the invitation and workspace surfaces, and a second copy
  // would read them through a different pool.
  //
  // The notification consumer is built here, not inside `createApiServer`,
  // because its `activity` must be the SAME instance the memory route publishes
  // through: two instances would drain a queue nobody fills, and the list would
  // be empty for a reason no test of the drain could see.
  const notificationService = createNotificationService({
    notifications: ports.notifications,
    activity: ports.activity,
    memberships: ports.memberships,
  });
  const server = createApiServer({
    ports: { devices: ports.devices, memberships: ports.memberships },
    invitationPorts: {
      invitations: ports.invitations,
      membershipWrites: ports.membershipWrites,
      audit: ports.audit,
      repositoryLinks: ports.repositoryLinks,
    },
    workspacePorts: {
      workspaces: ports.workspaces,
      membershipWrites: ports.membershipWrites,
      audit: ports.audit,
      repositoryLinks: ports.repositoryLinks,
    },
    sessionPorts: ports.collaboration,
    // The lane-event route's four ports: the durable log plus the three reads
    // that authorize it. Same instances as the rest of the surface, so a lane
    // this route accepts is the lane the coordination surface sees.
    laneEventPorts: {
      laneEvents: ports.laneEvents,
      sessions: ports.collaboration.sessions,
      lanes: ports.collaboration.lanes,
      memberships: ports.memberships,
    },
    // The snapshot surface's store and the three reads that scope it. Same
    // instances as the rest: a lane this route accepts is the lane the
    // coordination surface sees, and the audit rows land in the one table.
    snapshotPorts: {
      snapshots: ports.snapshots,
      sessions: ports.collaboration.sessions,
      lanes: ports.collaboration.lanes,
      memberships: ports.memberships,
      audit: ports.audit,
    },
    commentPorts: ports.commentPorts,
    presencePorts: ports.presencePorts,
    memoryPorts: { memory: ports.memory, memberships: ports.memberships, activity: ports.activity },
    // The consumer over the queue the memory route fills, and the audit trail an
    // acknowledgement lands in. `service` is the instance built above, so the
    // drain and the producer share one activity port.
    notificationPorts: { service: notificationService, audit: ports.audit },
    // The message surface's store and the reads that scope it. The service is
    // built inside `createApiServer` — it signs lane capabilities with the
    // realtime key, so the composition root passes ports, not a service. Same
    // instances as the rest of the surface: the lane a capability names is the
    // lane the coordination routes see, and the announcement of a send rides
    // the one activity log the notification drain reads.
    messagePorts: {
      messages: ports.messages,
      sessions: ports.collaboration.sessions,
      lanes: ports.collaboration.lanes,
      memberships: ports.memberships,
      activity: ports.activity,
    },
    // Absent means the auth routes answer `unsupported`, which is the server's
    // own rule: an account with no credential store, or a code with no key,
    // must not half-register.
    ...(accountPorts === undefined ? {} : { accountPorts }),
    // Absent means the federated route answers `unsupported`: without the key
    // the server has no way to tell a peer from anyone else, and minting a
    // session on an unauthenticated assertion is account takeover (ADR-0010).
    ...(federationKey === undefined ? {} : { federationKey }),
    // Absent means the realtime routes answer `unsupported`, which is the
    // server's own rule: an unsigned ticket would be a forgeable one.
    ...realtimeSecretOf(env),
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = (): void => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, host);
    });
  } catch (error) {
    await pool.end();
    throw error;
  }

  // The advertised address is read back from the socket, not restated: a url
  // that names a host other than the bound one is a false claim about who can
  // reach this server, which is the one thing a smoke test trusts.
  const address = server.address();
  const boundPort = typeof address === "object" && address !== null ? address.port : port;
  const boundHost = typeof address === "object" && address !== null ? address.address : host;
  const urlHost = boundHost.includes(":") ? `[${boundHost}]` : boundHost;

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    try {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
        // A keep-alive socket from a request that just finished would otherwise
        // hold `close` open until the client gave up.
        server.closeAllConnections();
      });
    } finally {
      // The pool is closed even when the listener refused to close, because a
      // half-torn-down server that still owns connections is worse than an
      // error the caller can see.
      await pool.end();
    }
  };

  return { url: `http://${urlHost}:${boundPort}`, close };
};

/** Run the API until a signal asks it to stop. */
const main = async (): Promise<void> => {
  const started = await startApi(process.env);
  // The url is not a secret: it names a loopback port, not a credential.
  process.stdout.write(`codehaven api listening on ${started.url}\n`);

  const stop = (): void => {
    void started.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
};

const isEntryPoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  await main().catch((error: unknown) => {
    // The name and message only. `MissingConfigurationError` names a variable;
    // a driver error names a host at most, never the connection string.
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
    process.stderr.write(`the api did not start: ${detail}\n`);
    process.exit(1);
  });
}
