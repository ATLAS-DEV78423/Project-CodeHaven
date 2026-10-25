import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import type { DeviceId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import { Pool } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresPorts } from "../../src/adapters/postgres.ts";
import { createTokenService } from "../../src/auth/tokens.ts";
import type { StoredDevice } from "../../src/ports.ts";

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../../packages/db/migrations");

let pool: Pool | undefined;
let schema: string | undefined;

/** The working pool, which only exists when the gated setup ran. */
const db = (): Pool => {
  if (pool === undefined) {
    throw new Error("the DATABASE_URL-gated setup did not run");
  }
  return pool;
};

const admin = (): Pool => {
  if (DATABASE_URL === undefined) {
    throw new Error("DATABASE_URL is not set");
  }
  return new Pool({ connectionString: DATABASE_URL });
};

const hash = (): string => randomBytes(32).toString("hex");

const rawToken = (): string => randomBytes(32).toString("base64url");

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  // A uniquely named schema per run: the whole file works inside it and drops
  // it afterwards, so nothing outlives the test.
  schema = `api_e3_6_${randomUUID().replaceAll("-", "")}`;
  const bootstrap = admin();
  await bootstrap.query(`create schema ${schema}`);
  await bootstrap.end();

  pool = new Pool({ connectionString: DATABASE_URL, options: `-c search_path=${schema}` });
  await applyMigrations({
    migrationsDir: MIGRATIONS_DIR,
    execute: async (sql) => {
      await db().query(sql);
    },
    readApplied: async () => {
      const result = await db().query<{ version: string }>(
        "select version from schema_migrations order by version",
      );
      return result.rows.map((row) => row.version);
    },
  });
});

after(async () => {
  if (pool !== undefined) {
    await pool.end();
    pool = undefined;
  }
  if (schema !== undefined && DATABASE_URL !== undefined) {
    const teardown = admin();
    await teardown.query(`drop schema if exists ${schema} cascade`);
    await teardown.end();
    schema = undefined;
  }
});

/**
 * Run statements with the tenant context set.
 *
 * `memberships` is policed by migration 0005 with `force row level security`, so
 * a fixture insert on the pool is refused with 42501 for the non-superuser role
 * CI uses — and would silently succeed for a superuser, which is the worse
 * failure: the suite would pass while proving nothing. Every fixture write into
 * a policed table goes through here.
 */
const inWorkspace = async <T>(
  workspaceId: WorkspaceId,
  run: (client: import("pg").PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await db().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('codehaven.workspace_id', $1, true)", [workspaceId]);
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

/** A user, a workspace and one membership, all with fresh ids. */
const seed = async (options: {
  readonly userId: UserId;
  readonly workspaceId: WorkspaceId;
  readonly role: WorkspaceRole;
  readonly removedAt?: string;
}): Promise<void> => {
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    options.userId,
    `${options.userId}@example.test`,
    "Test User",
  ]);
  await db().query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    options.workspaceId,
    "Test Workspace",
    options.userId,
  ]);
  await inWorkspace(options.workspaceId, (client) =>
    client.query(
      `insert into memberships (id, workspace_id, user_id, role, removed_at)
       values ($1, $2, $3, $4, $5)`,
      [randomUUID(), options.workspaceId, options.userId, options.role, options.removedAt ?? null],
    ),
  );
};

const storedDevice = (options: {
  readonly deviceId: DeviceId;
  readonly userId: UserId;
  readonly workspaceId: WorkspaceId;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly role?: WorkspaceRole;
}): StoredDevice => {
  const at = new Date().toISOString();
  return {
    deviceId: options.deviceId,
    userId: options.userId,
    workspaceId: options.workspaceId,
    role: options.role ?? "editor",
    tokenHash: hashOf(options.accessToken),
    refreshHash: hashOf(options.refreshToken),
    accessExpiresAt: at,
    refreshExpiresAt: at,
  };
};

const hashOf = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");

test(
  "a saved device round-trips and is found by access hash and by refresh hash",
  { skip: SKIP_REASON },
  async () => {
    const userId = randomUUID() as UserId;
    const workspaceId = randomUUID() as WorkspaceId;
    await seed({ userId, workspaceId, role: "editor" });

    const device = storedDevice({
      deviceId: randomUUID() as DeviceId,
      userId,
      workspaceId,
      accessToken: rawToken(),
      refreshToken: rawToken(),
    });
    const { devices } = createPostgresPorts({ pool: db() });
    await devices.saveDevice(device);

    assert.deepEqual(await devices.findDeviceByAccessHash(device.tokenHash), device);
    assert.deepEqual(await devices.findDeviceByRefreshHash(device.refreshHash), device);
    assert.equal(await devices.findDeviceByAccessHash(hash()), undefined);
  },
);

test(
  "rotateDevice is a compare-and-swap: two concurrent rotations, one winner",
  { skip: SKIP_REASON },
  async () => {
    const userId = randomUUID() as UserId;
    const workspaceId = randomUUID() as WorkspaceId;
    await seed({ userId, workspaceId, role: "editor" });

    const device = storedDevice({
      deviceId: randomUUID() as DeviceId,
      userId,
      workspaceId,
      accessToken: rawToken(),
      refreshToken: rawToken(),
    });
    const { devices } = createPostgresPorts({ pool: db() });
    await devices.saveDevice(device);

    const first = { ...device, tokenHash: hash(), refreshHash: hash() };
    const second = { ...device, tokenHash: hash(), refreshHash: hash() };

    // Both updates race on the same row; the second blocks on the row lock,
    // then re-evaluates `refresh_hash = $6` against the rotated row and
    // matches nothing. Exactly one pair is ever minted from one token.
    const results = await Promise.all([
      devices.rotateDevice(first, { refreshHash: device.refreshHash }),
      devices.rotateDevice(second, { refreshHash: device.refreshHash }),
    ]);

    assert.equal(
      results.filter((ok) => ok).length,
      1,
      "exactly one of two concurrent rotations may win",
    );
    const winner = results[0] === true ? first : second;
    assert.deepEqual(await devices.findDeviceByRefreshHash(winner.refreshHash), winner);

    // The presented refresh token is spent: it neither rotates nor resolves.
    assert.equal(await devices.findDeviceByRefreshHash(device.refreshHash), undefined);
    assert.equal(await devices.rotateDevice(second, { refreshHash: device.refreshHash }), false);
  },
);

test(
  "a revoked device is still findable; the service layer refuses it",
  { skip: SKIP_REASON },
  async () => {
    const userId = randomUUID() as UserId;
    const workspaceId = randomUUID() as WorkspaceId;
    await seed({ userId, workspaceId, role: "editor" });

    const accessToken = rawToken();
    const device = storedDevice({
      deviceId: randomUUID() as DeviceId,
      userId,
      workspaceId,
      accessToken,
      refreshToken: rawToken(),
    });
    const ports = createPostgresPorts({ pool: db() });
    await ports.devices.saveDevice(device);

    await ports.devices.revokeDevice(device.deviceId, new Date().toISOString());

    // The port still returns the row; refusing it is the token service's job.
    const found = await ports.devices.findDeviceByAccessHash(device.tokenHash);
    assert.ok(found !== undefined);
    assert.ok(found.revokedAt !== undefined);

    const tokens = createTokenService({ port: ports.devices, now: () => new Date() });
    assert.equal(await tokens.verifyAccess(accessToken), undefined);
  },
);

test(
  "a device whose membership was removed surfaces removedAt",
  { skip: SKIP_REASON },
  async () => {
    const userId = randomUUID() as UserId;
    const workspaceId = randomUUID() as WorkspaceId;
    const removedAt = new Date().toISOString();
    await seed({ userId, workspaceId, role: "editor", removedAt });

    const accessToken = rawToken();
    const device = storedDevice({
      deviceId: randomUUID() as DeviceId,
      userId,
      workspaceId,
      accessToken,
      refreshToken: rawToken(),
    });
    const ports = createPostgresPorts({ pool: db() });
    await ports.devices.saveDevice(device);

    const found = await ports.devices.findDeviceByAccessHash(device.tokenHash);
    assert.ok(found !== undefined);
    assert.equal(found.removedAt, removedAt);

    const tokens = createTokenService({ port: ports.devices, now: () => new Date() });
    assert.equal(await tokens.verifyAccess(accessToken), undefined);
  },
);

test(
  "findMembership cannot tell an unknown workspace from a non-member",
  { skip: SKIP_REASON },
  async () => {
    const userId = randomUUID() as UserId;
    const workspaceId = randomUUID() as WorkspaceId;
    await seed({ userId, workspaceId, role: "editor" });
    const { memberships } = createPostgresPorts({ pool: db() });

    const unknown = await memberships.findMembership(userId, randomUUID() as WorkspaceId);
    const nonMember = await memberships.findMembership(randomUUID() as UserId, workspaceId);
    assert.equal(unknown, undefined);
    assert.equal(nonMember, undefined);
    assert.deepEqual(unknown, nonMember);

    const member = await memberships.findMembership(userId, workspaceId);
    assert.ok(member !== undefined);
    assert.equal(member.role, "editor");
    assert.equal(member.removedAt, undefined);
  },
);

test(
  "refresh rotates through the adapter and the spent token stops working",
  { skip: SKIP_REASON },
  async () => {
    const userId = randomUUID() as UserId;
    const workspaceId = randomUUID() as WorkspaceId;
    await seed({ userId, workspaceId, role: "editor" });

    const ports = createPostgresPorts({ pool: db() });
    const tokens = createTokenService({ port: ports.devices, now: () => new Date() });
    const issued = await tokens.issue({
      deviceId: randomUUID() as DeviceId,
      userId,
      workspaceId,
      role: "editor",
    });

    const rotated = await tokens.refresh(issued.refreshToken);
    assert.ok(rotated !== undefined);
    assert.equal(rotated.device.deviceId, issued.device.deviceId);
    assert.ok(await tokens.verifyAccess(rotated.accessToken));

    assert.equal(await tokens.refresh(issued.refreshToken), undefined);
  },
);
