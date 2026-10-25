import assert from "node:assert/strict";
import test from "node:test";
import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import type { Pool, PoolClient, QueryResult } from "pg";
import { createPostgresPorts } from "../../src/adapters/postgres.ts";

/**
 * The workspace-context transaction, proved without a database.
 *
 * `findMembership` reads `memberships`, which migration 0005 puts under
 * row-level security behind a policy that reads `codehaven.workspace_id`. The
 * setting is transaction-local, so it must share a transaction with the
 * statement that depends on it, on the same client.
 *
 * A real Postgres is not running on this machine, so the ordering is proved
 * against a recording fake instead: the sequence of calls is the contract, and
 * a future edit that issues the query on `pool.query` again would fail here
 * rather than silently returning zero rows in production.
 */

const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;

type Call = { readonly sql: string; readonly values?: readonly unknown[] };

/** A client that records every statement it is handed. */
const createRecordingClient = (options?: {
  readonly rows?: readonly unknown[];
  readonly failOn?: string;
}): { readonly client: PoolClient; readonly calls: Call[]; readonly released: () => boolean } => {
  const calls: Call[] = [];
  let released = false;

  const query = async (sql: string, values?: readonly unknown[]): Promise<QueryResult> => {
    calls.push({ sql, ...(values === undefined ? {} : { values }) });
    if (options?.failOn !== undefined && sql.includes(options.failOn)) {
      throw new Error("the statement failed");
    }
    return {
      command: "",
      rowCount: options?.rows?.length ?? 0,
      oid: 0,
      fields: [],
      rows: [...(options?.rows ?? [])],
    } as unknown as QueryResult;
  };

  const client = {
    query,
    release: () => {
      released = true;
    },
  } as unknown as PoolClient;

  return { client, calls, released: () => released };
};

const poolOf = (client: PoolClient): Pool =>
  ({
    connect: async () => client,
  }) as unknown as Pool;

const row = {
  user_id: USER,
  workspace_id: WORKSPACE,
  role: "editor" as WorkspaceRole,
  removed_at: null,
};

test("findMembership sets the workspace context before the query, in one transaction", async () => {
  const recorder = createRecordingClient({ rows: [row] });
  const ports = createPostgresPorts({ pool: poolOf(recorder.client) });

  const membership = await ports.memberships.findMembership(USER, WORKSPACE);

  assert.equal(membership?.role, "editor");

  const sequence = recorder.calls.map((call) => call.sql.trim().split(/\s+/).slice(0, 3).join(" "));
  assert.deepEqual(sequence, [
    "begin",
    "select set_config('codehaven.workspace_id', $1,",
    "select user_id, workspace_id,",
    "commit",
  ]);

  // The setting carries the workspace being read, transaction-locally.
  const setConfig = recorder.calls[1];
  assert.ok(setConfig !== undefined);
  assert.match(setConfig.sql, /set_config\('codehaven\.workspace_id', \$1, true\)/);
  assert.deepEqual(setConfig.values, [WORKSPACE]);

  // The client goes back to the pool.
  assert.equal(recorder.released(), true);
});

test("a failing statement rolls back and still releases the client", async () => {
  const recorder = createRecordingClient({ failOn: "from memberships" });
  const ports = createPostgresPorts({ pool: poolOf(recorder.client) });

  await assert.rejects(ports.memberships.findMembership(USER, WORKSPACE), /the statement failed/);

  const last = recorder.calls.at(-1);
  assert.ok(last !== undefined);
  assert.match(last.sql, /^rollback$/);
  assert.equal(recorder.released(), true);
});

test("an empty result is undefined, not a throw", async () => {
  const recorder = createRecordingClient({ rows: [] });
  const ports = createPostgresPorts({ pool: poolOf(recorder.client) });

  assert.equal(await ports.memberships.findMembership(USER, WORKSPACE), undefined);
  assert.equal(recorder.released(), true);
});
