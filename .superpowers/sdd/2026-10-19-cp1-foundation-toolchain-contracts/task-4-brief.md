### Task 4: Durable event envelope (`packages/contracts/src/events.ts`)

**Files:**
- Create: `packages/contracts/src/events.ts`
- Create: `packages/contracts/test/events.test.ts`

**Interfaces:**
- Consumes: `eventIdSchema`, `workspaceIdSchema`, `sessionIdSchema`, `userIdSchema` from `../src/ids.ts`; `isoTimestampSchema` from `../src/schemas.ts`.
- Produces: `eventTypeSchema`, `eventSchemaVersionSchema`, `durableEventSchema`, `eventCursorSchema`, `EVENT_PAYLOAD_MAX_BYTES`, and the `DurableEvent`/`EventCursor` types.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/events.test.ts` covers:

- `durableEventSchema.parse({ eventId: <uuid>, workspaceId: <uuid>, sessionId: <uuid>, sequence: 42, type: "snapshot.published", schemaVersion: 1, actorId: <uuid>, occurredAt: "2026-10-19T10:00:00.000Z", payload: { ref: "refs/cosession/x" } })` succeeds.
- The same envelope without `sessionId` succeeds (session scope is optional).
- `durableEventSchema.safeParse({ ...envelope, schemaVersion: 2 }).success` is `false` (unknown version rejected).
- `durableEventSchema.safeParse({ ...envelope, schemaVersion: "1" }).success` is `false` (string version rejected).
- `durableEventSchema.safeParse({ ...envelope, type: "Snapshot.Published" }).success` is `false` (event types are lowercase dotted).
- `durableEventSchema.safeParse({ ...envelope, type: "notdotted" }).success` is `false`.
- `durableEventSchema.safeParse({ ...envelope, sequence: -1 }).success` is `false`.
- `durableEventSchema.safeParse({ ...envelope, sequence: 1.5 }).success` is `false`.
- `durableEventSchema.safeParse({ ...envelope, extra: true }).success` is `false` (strict envelope rejects undeclared keys).
- `durableEventSchema.safeParse({ ...envelope, payload: { blob: "x".repeat(70000) } }).success` is `false` (payload byte cap).
- `durableEventSchema.safeParse({ ...envelope, payload: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, 1])) }).success` is `false` (payload key cap).
- `durableEventSchema.safeParse({ ...envelope, occurredAt: "2026-10-19T10:00:00+02:00" }).success` is `false` (timestamps are UTC `Z` only).
- `eventCursorSchema.parse({ workspaceId: <uuid>, lastSequence: 41 })` succeeds; `eventCursorSchema.safeParse({ workspaceId: <uuid>, lastSequence: -1 }).success` is `false`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/events.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/events.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/events.ts`**

Exactly:

- `export const EVENT_PAYLOAD_MAX_BYTES = 65_536;` (64 KiB)
- `export const EVENT_PAYLOAD_MAX_KEYS = 64;`
- `export const eventSchemaVersionSchema = z.literal(1);` — the only supported version. A future version bumps this constant and the schema; it never widens silently.
- `export const eventTypeSchema = z.string().min(1).max(64).regex(/^[a-z]+(?:\.[a-z_]+)+$/, "must be a lowercase dotted event type");`
- `durableEventSchema` = `z.strictObject({ eventId: eventIdSchema, workspaceId: workspaceIdSchema, sessionId: sessionIdSchema.optional(), sequence: z.number().int().nonnegative(), type: eventTypeSchema, schemaVersion: eventSchemaVersionSchema, actorId: userIdSchema, occurredAt: isoTimestampSchema, payload: z.record(z.string(), z.unknown()) }).refine((event) => Object.keys(event.payload).length <= EVENT_PAYLOAD_MAX_KEYS, "payload has too many keys").refine((event) => Buffer.byteLength(JSON.stringify(event.payload), "utf8") <= EVENT_PAYLOAD_MAX_BYTES, "payload is too large")`
  - The byte cap uses `Buffer.byteLength(JSON.stringify(...), "utf8")`. If `Buffer` typing is unavailable in the package's tsconfig, use `new TextEncoder().encode(JSON.stringify(...)).length` — but `@types/node` is a dev dependency of the package, so `Buffer` is available.
  - `payload` defaults to `{}` when absent: declare it `z.record(z.string(), z.unknown()).default({})`.
- `export const eventCursorSchema = z.strictObject({ workspaceId: workspaceIdSchema, lastSequence: z.number().int().nonnegative() });`
- Export the inferred types `DurableEvent` and `EventCursor`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/events.test.ts`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/events.ts packages/contracts/test/events.test.ts
git commit -m "feat(contracts): add durable event envelope and cursor schemas"
```

---

