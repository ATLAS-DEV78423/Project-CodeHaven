import type { Pool, PoolClient } from "pg";

/**
 * The session settings the row-level security policies read.
 *
 * A closed union rather than a `string`, because the name is interpolated into
 * the statement instead of bound as a parameter: `set_config(name, value,
 * true)` accepts the name as a bind parameter, but then the emitted SQL is
 * `set_config($1, $2, true)` and every recorded-statement test in this package
 * would have to match a shape no human wrote. Keeping the name a literal from
 * this union keeps the statement readable and the interpolation safe — nothing
 * here can carry caller input.
 *
 * `workspace_id` is the tenant boundary migration 0005 established. The other
 * two are the pre-membership lookups migration 0007 adds; see its header for
 * why they are policies rather than `security definer` functions.
 */
export type ContextSetting =
  | "codehaven.workspace_id"
  | "codehaven.user_id"
  | "codehaven.invitation_token_hash";

/**
 * Run a statement with one context setting applied, in one transaction on one
 * pooled client.
 *
 * `set_config(..., true)` is transaction-local, so it has to travel in the same
 * transaction as the statement that depends on it. Two autocommit calls on a
 * pooled connection are not guaranteed to reach the same backend, and even when
 * they do, a session-scoped setting would leak to whichever caller borrows that
 * connection next. One transaction, one client.
 *
 * Without the setting the policies match no rows, so an operation that forgets
 * it denies access rather than granting it — the intended fail-closed
 * behaviour, and the reason every policy-gated statement goes through here.
 */
export const withSetting = async <T>(
  pool: Pool,
  setting: ContextSetting,
  value: string,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`select set_config('${setting}', $1, true)`, [value]);
    const result = await run(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
};

/** Run with `codehaven.workspace_id` set: the tenant boundary. */
export const inWorkspace = <T>(
  pool: Pool,
  workspaceId: string,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => withSetting(pool, "codehaven.workspace_id", workspaceId, run);

/**
 * Run with `codehaven.user_id` set: the caller's own membership rows.
 *
 * Used by the one query that spans workspaces — the workspace list — which no
 * single workspace context can serve.
 */
export const asUser = <T>(
  pool: Pool,
  userId: string,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => withSetting(pool, "codehaven.user_id", userId, run);

/**
 * Run with `codehaven.invitation_token_hash` set: the one invitation the
 * presented token names.
 *
 * Both halves of the invitation flow that run before membership go through
 * here — the preview read and the atomic accept — because neither can name a
 * workspace until it has read the row.
 */
export const withInvitationToken = <T>(
  pool: Pool,
  tokenHash: string,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => withSetting(pool, "codehaven.invitation_token_hash", tokenHash, run);

/**
 * Run several statements as one transaction, with no context setting.
 *
 * The account-side tables carry no policy — they are the authentication path,
 * read before a workspace exists — so they need no setting, but they do need
 * atomicity: issuing a challenge is a delete of the superseded rows plus the
 * insert of the new one, and a reader between the two would see no live code.
 */
export const inTransaction = async <T>(
  pool: Pool,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await run(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
};
