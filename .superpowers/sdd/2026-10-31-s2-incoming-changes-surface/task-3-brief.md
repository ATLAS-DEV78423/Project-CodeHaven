### Task 3: The client can read, review and record an apply

The extension has no snapshot client at all: `api-client.ts` never mentions a snapshot, so no code
in the product can call the four routes CP6.7 landed.

**Files:**
- Modify: `apps/desktop-extension/src/session/api-client.ts` (interface near `:187-277`, implementation beside `readLaneEvents`)
- Test: `apps/desktop-extension/test/api-client.test.ts`

**Interfaces:**
- Consumes: the routes `GET`/`POST …/snapshots`, `POST …/snapshots/:id/review`,
  `POST …/snapshots/:id/apply` (`apps/api/src/server.ts:3864-3910`).
- Produces:
  ```ts
  readSnapshots(accessToken: string, workspaceId: string, sessionId: string, laneId: string):
    Promise<ApiResult<readonly SnapshotMetadata[]>>;
  reviewSnapshot(accessToken: string, workspaceId: string, sessionId: string, laneId: string,
    snapshotId: string): Promise<ApiResult<SnapshotMetadata>>;
  recordSnapshotApply(accessToken: string, workspaceId: string, sessionId: string,
    sourceLaneId: string, snapshotId: string,
    body: { targetLaneId: string; resultCode: "ok" | "conflicted"; conflictedPaths: readonly string[] }):
    Promise<ApiResult<SnapshotMetadata>>;
  ```

- [ ] **Step 1: Write the failing test**

In `apps/desktop-extension/test/api-client.test.ts`, following the file's existing fake-server
pattern (copy the helper that serves one route and records the request):

```ts
test("a snapshot list is parsed, and its evidence survives the wire", async () => {
  // The three fields the surface needs to tell "applied to my lane" from
  // "applied elsewhere". A client that dropped them would compile and lie.
  const { client, requests } = await withRoute(
    "GET",
    `/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${LANE}/snapshots`,
    {
      status: 200,
      body: {
        snapshots: [
          {
            snapshotId: SNAPSHOT,
            workspaceId: WORKSPACE,
            sessionId: SESSION,
            laneId: LANE,
            baseCommit: BASE_COMMIT,
            commit: SNAPSHOT_COMMIT,
            tree: BASE_COMMIT,
            ref: `refs/cosession/${SESSION}/${LANE}/${SNAPSHOT}`,
            authorId: AUTHOR,
            deviceId: DEVICE,
            idempotencyKey: "idem-1",
            createdAt: "2026-10-31T10:00:00.000Z",
            state: "applied",
            reviewedBy: REVIEWER,
            appliedLaneId: OTHER_LANE,
            appliedResult: "ok",
          },
        ],
      },
    },
  );

  const result = await client.readSnapshots("token", WORKSPACE, SESSION, LANE);
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.value[0]?.appliedLaneId, OTHER_LANE);
  assert.equal(result.ok && result.value[0]?.reviewedBy, REVIEWER);
  // The route's own default page size: asking for a number here would be a
  // second clamp that can drift from the server's.
  assert.equal(requests[0]?.url, `/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${LANE}/snapshots`);
});

test("review and apply are POSTs whose body is the apply record, not a claim", async () => {
  const { client, requests } = await withRoute(
    "POST",
    `/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${LANE}/snapshots/${SNAPSHOT}/review`,
    { status: 200, body: { snapshot: reviewedSnapshot() } },
  );
  const reviewed = await client.reviewSnapshot("token", WORKSPACE, SESSION, LANE, SNAPSHOT);
  assert.equal(reviewed.ok, true);
  assert.equal(requests[0]?.method, "POST");
});
```

Use the file's real fixture names; if `withRoute` does not exist, use whatever the file already uses
to stand up a fake server and copy its shape — **do not invent a second harness**.

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test apps/desktop-extension/test/api-client.test.ts`
Expected: FAIL — `client.readSnapshots is not a function`.

- [ ] **Step 3: Implement the three verbs**

In `api-client.ts`, add to the interface beside `readLaneEvents`, and to the implementation beside
it:

```ts
  const readSnapshots = async (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
  ): Promise<ApiResult<readonly SnapshotMetadata[]>> => {
    const read = await get(
      accessToken,
      `${workspacePath(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/snapshots`,
    );
    if (!read.ok) {
      return read;
    }
    const parsed = snapshotListResultSchema.safeParse(read.value);
    return parsed.success
      ? { ok: true, value: parsed.data.snapshots }
      : { ok: false, failure: malformed() };
  };

  const reviewSnapshot = async (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
    snapshotId: string,
  ): Promise<ApiResult<SnapshotMetadata>> =>
    postSnapshot(
      accessToken,
      `${workspacePath(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/snapshots/${encodeURIComponent(snapshotId)}/review`,
    );

  const recordSnapshotApply = async (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    sourceLaneId: string,
    snapshotId: string,
    body: SnapshotApplyRecordPayload,
  ): Promise<ApiResult<SnapshotMetadata>> =>
    postSnapshot(
      accessToken,
      `${workspacePath(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(sourceLaneId)}/snapshots/${encodeURIComponent(snapshotId)}/apply`,
      body,
    );
```

with one private helper shared by the two POSTs — the body is optional because `review` takes none:

```ts
  /** A snapshot verb: both answer `{ snapshot }` and both refuse with a reason. */
  const postSnapshot = async (
    accessToken: string,
    route: string,
    body?: unknown,
  ): Promise<ApiResult<SnapshotMetadata>> => {
    const written = await send(accessToken, "POST", route, body);
    if (!written.ok) {
      return written;
    }
    const parsed = snapshotResultSchema.safeParse(written.value);
    return parsed.success
      ? { ok: true, value: parsed.data.snapshot }
      : { ok: false, failure: malformed() };
  };
```

Match the existing file's names for `get`, `send`, `workspacePath` and `malformed` — they are the
helpers already in the file; if the POST helper is named differently, use that name. The URL shape
is the server's: `apps/api/src/server.ts:1288-1291`.

- [ ] **Step 4: Run the test, then the whole app suite**

```bash
node --test apps/desktop-extension/test/api-client.test.ts
node --test "apps/desktop-extension/test/**/*.test.ts"
```

Expected: green except the documented Windows baseline (`bridge-client/client.test.ts`).

- [ ] **Step 5: Format and commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/desktop-extension/src/session/api-client.ts apps/desktop-extension/test/api-client.test.ts
git add apps/desktop-extension/src/session/api-client.ts apps/desktop-extension/test/api-client.test.ts
git commit -m "feat(extension): the client can read, review and record an apply"
```

---

