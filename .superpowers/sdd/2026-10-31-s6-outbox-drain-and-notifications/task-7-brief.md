### Task 7: The routes, and the isolation that only a query can give

**Files:**
- Modify: `apps/api/src/server.ts` (route tails, dispatch, two cases)
- Modify: `apps/api/src/audit.ts` (`AuditAction`)
- Modify: `apps/api/src/main.ts` (compose the notification ports)
- Modify: `apps/api/src/adapters/postgres.ts` (return the new port in `PostgresPorts`)
- Test: `apps/api/test/notification-routes.test.ts` (create), `apps/api/test/composition.test.ts`

**Interfaces:**
- Consumes: Task 6's `createNotificationService`.
- Produces: `GET /v1/workspaces/:id/notifications`, `POST /v1/workspaces/:id/notifications/:notificationId/read`.

- [ ] **Step 1: Write the failing test**

Create `apps/api/test/notification-routes.test.ts` by copying `snapshot-routes.test.ts`'s harness — that file is the shape, and it has no `startTestApi`: it builds `createApiServer` over memory ports, calls `server.listen(0)`, and signs in through the identity-header seam to get a token per person. There is no `as(user).get(...)` helper anywhere in this repo; write the same `get`/`post` helpers that file has, taking a token.

```ts
// Seeded through the real producer, not by writing the queue by hand. Task 5b
// made `POST …/memories` enqueue a `memory.proposed` activity event, so posting
// a proposal is what puts work on the queue — and this test then proves the
// whole chain: proposal → queue → drain → notification → list. Hand-seeding the
// outbox would have skipped the two links that were missing until 5b.
//
// The body is the memory route's, which is NOT the event payload: the server
// derives `status`, `revision` and `actor` itself, and the request carries only
// the content. `memory-routes.test.ts`'s `content()` helper is the reference.
const propose = async (baseUrl: string, token: string, proposer: UserId) =>
  post(
    `${baseUrl}/v1/workspaces/${WORKSPACE}/memories`,
    {
      memoryId: MEMORY,
      scope: "workspace_shared",
      kind: "decision",
      statement: "the deploy runs from main",
      claims: [],
      anchors: [{ kind: "file", path: "apps/api/src/server.ts", contentHash: HASH }],
      sourceRefs: [{ kind: "user_confirmed", refId: "ref-1", capturedAt: START }],
      confidence: 0.6,
      reasonCode: "user_confirmed",
    },
    token,
  );

test("the list drains the workspace and returns only the caller's rows", async (t) => {
  const { baseUrl, notificationsUrl, get, signInAs } = await startApi(t);
  const proposer = await signInAs(PROPOSER, "owner");
  assert.equal((await propose(baseUrl, proposer.token, PROPOSER)).status, 201);
  const owner = await signInAs(OWNER, "owner");

  const response = await get(notificationsUrl, owner.token);
  assert.equal(response.status, 200);
  const body = notificationListResultSchema.parse(response.body);
  assert.equal(body.notifications.length, 1);
  assert.equal(body.notifications[0]?.kind, "memory.review");

  // The proposer is an owner too, and is not notified about their own proposal.
  const theirs = await get(notificationsUrl, proposer.token);
  assert.deepEqual(notificationListResultSchema.parse(theirs.body).notifications, []);
});
```

`startApi` therefore needs more than the notification ports: `memoryPorts: { memory, memberships, activity }` (Task 5b made `activity` a member), the notification service, and the same `activity` instance shared between them — one instance, or the proposal lands in a queue the drain does not read. The proposer must be `editor` or above and the memory `workspace_shared`, or the propose route refuses and the test fails at the `201`.

The other three tests follow the same shape: a same-tenant editor sees an empty list (the policies isolate tenants, not people — this is the query's guarantee and the test is what makes it one); the recipient's own `POST …/read` answers 200 with a non-null `readAt` while an editor's answers 404, because a row they cannot see is indistinguishable from one that does not exist; and a caller with no membership is refused 403.

- [ ] **Step 2: Run it to watch it fail**

```bash
node --test apps/api/test/notification-routes.test.ts
```

Expected: FAIL — 404, because no case matches the route.

- [ ] **Step 3: Add the route tails and cases**

In `apps/api/src/server.ts`, beside the other tails:

```ts
const WORKSPACE_NOTIFICATION_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/notifications(?:/(${UUID_SEGMENT})/read)?$`,
);
```

Add the two cases. The list drains first and ignores a drain failure:

```ts
        case "GET /v1/workspaces/:id/notifications": {
          const caller = await notificationCaller(request, matched);
          if (!caller.ok) {
            sendError(response, caller.response);
            return;
          }
          // The drain is the delivery, and it is best-effort by design: the
          // person asked for their list, and a failed delivery is already
          // recorded on the queue row. A throw here would cost them the list.
          await caller.service.drain({ workspaceId: caller.workspaceId, limit: DRAIN_LIMIT });
          const result = await caller.service.list({
            recipientId: caller.actorUserId,
            workspaceId: caller.workspaceId,
            limit: NOTIFICATION_PAGE_LIMIT,
          });
          sendJson(response, 200, notificationListResultSchema.parse({ notifications: result }));
          return;
        }
```

`notificationCaller` authenticates, resolves the workspace id from `matched`, and calls `authorize` with **`"activity.read"`** and `kind: "activity"`.

Do not invent a `"notification.read"` action or a `"notification"` resource kind. `authorize` validates the kind against `AUTHORIZABLE_RESOURCE_KINDS`, and the contracts derive `resourceKinds` from the schema options rather than from a hand-written list — so a new kind is a contracts change with a wider blast radius than this route needs. `activity.read` is `ALL_ROLES` and says the true thing: a notification is delivered from this workspace's activity log, and the question the route asks is "may this person read this workspace's activity", which is membership. The per-person narrowing is not the matrix's job and must not be pushed into it: it is the recipient predicate in the query and in the table's policies, and the second route test is what holds it.

- [ ] **Step 4: Add the audit action**

In `apps/api/src/audit.ts`, extend the union with `"notification.read"`, and record `{ kind }` only — never the subject's content.

- [ ] **Step 5: Compose it**

In `apps/api/src/adapters/postgres.ts`, construct `createPostgresNotificationPort(pool)` once and return it as `notifications` on `PostgresPorts`; in `apps/api/src/main.ts`, build the service with `{ notifications, activity, memberships }` and pass it to `createApiServer`.

- [ ] **Step 6: Run the tests**

```bash
node --test apps/api/test/notification-routes.test.ts apps/api/test/composition.test.ts
node --test "apps/api/test/**/*.test.ts"
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node node_modules/typescript/bin/tsc --build
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

Expected: pass, both typechecks 0, biome 0. `composition.test.ts` asserts the port wiring; add the new port to its assertions.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/server.ts apps/api/src/audit.ts apps/api/src/main.ts apps/api/src/adapters/postgres.ts apps/api/test/notification-routes.test.ts apps/api/test/composition.test.ts
git commit -m "feat(api): a person can read their notifications, and only their own"
```

---

