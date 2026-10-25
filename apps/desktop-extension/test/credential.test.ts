import assert from "node:assert/strict";
import test from "node:test";
import type { ApiSession } from "../src/session/api-client.ts";
import {
  CREDENTIAL_KEY,
  createCredentialStore,
  isExpired,
  needsRefresh,
  type SecretStore,
} from "../src/session/credential.ts";

/**
 * The credential store, against an in-memory keychain.
 *
 * The seam is three methods wide on purpose: the tests never touch the editor, and
 * the shell never touches the keychain.
 */

const createFakeSecrets = (): SecretStore & { readonly values: Map<string, string> } => {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key) => values.get(key),
    store: async (key, value) => {
      values.set(key, value);
    },
    delete: async (key) => {
      values.delete(key);
    },
  };
};

const SESSION: ApiSession = {
  deviceId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  workspaceId: null,
  role: null,
  accessToken: "access-token-value",
  refreshToken: "refresh-token-value",
  accessExpiresAt: "2026-10-24T16:00:00.000Z",
  refreshExpiresAt: "2026-11-23T15:00:00.000Z",
};

test("a written session reads back whole", async () => {
  const secrets = createFakeSecrets();
  const store = createCredentialStore(secrets);

  await store.write(SESSION);

  assert.deepEqual(await store.read(), SESSION);
  // The whole session, because the refresh token is what makes the next launch
  // silent and the expiry is what tells the client when to use it.
  assert.equal(secrets.values.has(CREDENTIAL_KEY), true);
});

test("clearing forgets the session, and clearing nothing is not an error", async () => {
  const store = createCredentialStore(createFakeSecrets());

  await store.clear();
  assert.equal(await store.read(), undefined);

  await store.write(SESSION);
  await store.clear();
  assert.equal(await store.read(), undefined);
});

test("a stored value that is not JSON is deleted, not reported as a broken credential", async () => {
  const secrets = createFakeSecrets();
  secrets.values.set(CREDENTIAL_KEY, "{not json");
  const store = createCredentialStore(secrets);

  assert.equal(await store.read(), undefined);
  // Reading cleans up after itself: leaving it means every activation reads
  // garbage and reports a failure that is not the user's.
  assert.equal(secrets.values.has(CREDENTIAL_KEY), false);
});

test("a stored session missing a field is deleted", async () => {
  const secrets = createFakeSecrets();
  const { refreshToken: _dropped, ...partial } = SESSION;
  secrets.values.set(CREDENTIAL_KEY, JSON.stringify(partial));
  const store = createCredentialStore(secrets);

  assert.equal(await store.read(), undefined);
  assert.equal(secrets.values.has(CREDENTIAL_KEY), false);
});

test("an unselected workspace reads as null, not as absent", async () => {
  const store = createCredentialStore(createFakeSecrets());

  await store.write({ ...SESSION, workspaceId: null, role: null });
  const read = await store.read();

  assert.equal(read?.workspaceId, null);
  assert.equal(read?.role, null);
});

test("a selected workspace keeps its role", async () => {
  const store = createCredentialStore(createFakeSecrets());

  await store.write({
    ...SESSION,
    workspaceId: "44444444-4444-4444-8444-444444444444",
    role: "editor",
  });
  const read = await store.read();

  assert.equal(read?.workspaceId, "44444444-4444-4444-8444-444444444444");
  assert.equal(read?.role, "editor");
});

test("an access token is refreshed before it expires, with a skew", () => {
  const at = (iso: string): Date => new Date(iso);

  // Expires at 16:00. With a 60s skew, a request at 15:59 would arrive after the
  // expiry, so the token is refreshed first; one at 15:58:59 has a minute left.
  assert.equal(needsRefresh(SESSION, at("2026-10-24T15:59:00.000Z")), true);
  assert.equal(needsRefresh(SESSION, at("2026-10-24T15:59:30.000Z")), true);
  assert.equal(needsRefresh(SESSION, at("2026-10-24T15:58:59.000Z")), false);
  assert.equal(needsRefresh(SESSION, at("2026-10-24T15:00:00.000Z")), false);
});

test("a passed refresh expiry is expired however fresh the access token looks", () => {
  const late = new Date("2026-11-23T15:00:01.000Z");

  assert.equal(isExpired(SESSION, late), true);
  assert.equal(needsRefresh(SESSION, late), true);
  assert.equal(isExpired(SESSION, new Date("2026-10-24T15:00:00.000Z")), false);
});

test("an unreadable expiry is treated as expired, never as valid", () => {
  const broken: ApiSession = { ...SESSION, accessExpiresAt: "not a date" };

  assert.equal(needsRefresh(broken, new Date("2026-10-24T15:00:00.000Z")), true);
  assert.equal(
    isExpired({ ...SESSION, refreshExpiresAt: "not a date" }, new Date("2026-10-24T15:00:00.000Z")),
    true,
  );
});
