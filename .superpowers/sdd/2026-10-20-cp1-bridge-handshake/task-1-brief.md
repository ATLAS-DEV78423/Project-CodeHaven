### Task 1: Bridge protocol contracts

**Files:**
- Create: `packages/contracts/src/bridge.ts`
- Create: `packages/contracts/test/bridge.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/contracts/src/logging.ts` (allow-list suffix additions)
- Modify: `packages/contracts/test/logging.test.ts` (if the allow-list change affects it)

**Interfaces:**
- Consumes: `workspaceIdSchema`, `uuidSchema` from `./ids.ts`; `isoTimestampSchema` from `./schemas.ts`; `errorEnvelopeSchema` from `./errors.ts`.
- Produces: `BRIDGE_PROTOCOL_VERSION`, `bridgeCommandSchema`, `bridgeWorkspaceSchema`, `bridgeApprovalSchema`, `bridgeRequestSchema`, `bridgeResponseSchema`, `bridgeSessionFileSchema`, `handshakePayloadSchema`, `handshakeResultSchema`, `workspaceListResultSchema`, `processLaunchPayloadSchema`, `processLaunchResultSchema`, `processStopPayloadSchema`, `processStopResultSchema`, `gitStatusPayloadSchema`, `gitStatusResultSchema`, and their inferred types. Later tasks import these from `@codehaven/contracts` and from `../src/bridge.ts`.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/bridge.test.ts` covers:

- `BRIDGE_PROTOCOL_VERSION` equals `1`.
- `bridgeCommandSchema.parse("handshake")` succeeds; `"process.run"` is rejected; `"HANDshake"` is rejected.
- `bridgeRequestSchema.parse({ id: "r1", command: "handshake", payload: { token: "0123456789abcdef0123456789abcdef", protocolVersion: 1, clientVersion: "1.0.0" } })` succeeds.
- The same request with `token` of 15 characters is rejected; with `protocolVersion: 2` is rejected; with `clientVersion: ""` is rejected.
- A request with an undeclared top-level key is rejected.
- A request with a payload that does not match its command is rejected — e.g. `command: "process.launch"` with a handshake payload.
- A request with `command: "not.a.command"` is rejected (the discriminated union has no such member).
- `bridgeRequestSchema.safeParse({ id: "r1", command: "workspace.list", payload: { extra: 1 } }).success` is `false` (the payload is a strict object with no fields).
- `processLaunchPayloadSchema` accepts `{ workspaceId: <uuid>, executable: "/bin/echo", args: ["a", "b"], cwd: "/tmp/ws", approval: { approvedAt: "2026-10-20T10:00:00.000Z", approvedBy: "user" } }`.
- The same payload without `approval` is rejected; with `approval.approvedBy: "system"` is rejected; with an extra `env` field is rejected (no environment pass-through in this checkpoint).
- `processLaunchPayloadSchema.safeParse({ ...valid, args: ["x".repeat(4097)] }).success` is `false`.
- `bridgeResponseSchema.parse({ id: "r1", status: "ok", payload: { any: "thing" } })` succeeds; `{ id: "r1", status: "error", error: { code: "unauthorized", message: "bad token" } }` succeeds; `{ id: "r1", status: "ok", payload: {}, error: {...} }` is rejected (a response is either ok or an error, never both).
- `bridgeSessionFileSchema.parse({ socketPath: "/tmp/x/bridge.sock", token: "0123456789abcdef0123456789abcdef", protocolVersion: 1, bridgeVersion: "0.1.0", pid: 4242, workspaces: [{ workspaceId: <uuid>, root: "/tmp/ws" }] })` succeeds; a session file with a missing `workspaces` field is rejected.
- `handshakeResultSchema` accepts `{ protocolVersion: 1, bridgeVersion: "0.1.0", workspaces: [{ workspaceId: <uuid>, root: "/tmp/ws" }] }` and rejects `protocolVersion: 2`.
- `gitStatusResultSchema` accepts `{ workspaceId: <uuid>, repositoryRoot: "/tmp/ws", branch: "main", head: "<40 hex>" }` and rejects `branch: ""`, and rejects a `head` that is not 40 lowercase hex.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/bridge.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/bridge.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/bridge.ts`**

Exactly:

- `export const BRIDGE_PROTOCOL_VERSION = 1;`
- `export const BRIDGE_MAX_MESSAGE_BYTES = 65_536;` — the maximum length of one frame line on the wire.
- `export const bridgeCommandSchema = z.enum(["handshake", "workspace.list", "process.launch", "process.stop", "git.status"]);`
- `export const bridgeWorkspaceSchema = z.strictObject({ workspaceId: workspaceIdSchema, root: z.string().min(1).max(4096) });`
- `export const bridgeApprovalSchema = z.strictObject({ approvedAt: isoTimestampSchema, approvedBy: z.literal("user") });`
- `export const handshakePayloadSchema = z.strictObject({ token: z.string().min(16).max(256), protocolVersion: z.literal(BRIDGE_PROTOCOL_VERSION), clientVersion: z.string().min(1).max(64) });`
- `export const handshakeResultSchema = z.strictObject({ protocolVersion: z.literal(BRIDGE_PROTOCOL_VERSION), bridgeVersion: z.string().min(1).max(64), workspaces: z.array(bridgeWorkspaceSchema).max(64) });`
- `export const workspaceListResultSchema = z.strictObject({ workspaces: z.array(bridgeWorkspaceSchema).max(64) });`
- `export const processLaunchPayloadSchema = z.strictObject({ workspaceId: workspaceIdSchema, executable: z.string().min(1).max(4096), args: z.array(z.string().max(4096)).max(256), cwd: z.string().min(1).max(4096), approval: bridgeApprovalSchema });`
- `export const processLaunchResultSchema = z.strictObject({ processId: z.string().min(1).max(64), pid: z.number().int().positive(), startedAt: isoTimestampSchema });`
- `export const processStopPayloadSchema = z.strictObject({ processId: z.string().min(1).max(64) });`
- `export const processStopResultSchema = z.strictObject({ processId: z.string().min(1).max(64), exitCode: z.number().int().nullable(), signal: z.string().max(32).nullable() });`
- `export const gitStatusPayloadSchema = z.strictObject({ workspaceId: workspaceIdSchema });`
- `export const gitStatusResultSchema = z.strictObject({ workspaceId: workspaceIdSchema, repositoryRoot: z.string().min(1).max(4096), branch: z.string().min(1).max(255).nullable(), head: z.string().regex(/^[0-9a-f]{40}$/).nullable() });`
- `export const bridgeRequestSchema = z.discriminatedUnion("command", [ ...one member per command... ])` where each member is `z.strictObject({ id: z.string().min(1).max(64), command: z.literal("<command>"), payload: <that command's payload schema> })` and the `workspace.list` payload is `z.strictObject({})`.
- `export const bridgeResponseSchema = z.strictObject({ id: z.string().min(1).max(64), status: z.enum(["ok", "error"]), payload: z.record(z.string(), z.unknown()).optional(), error: errorEnvelopeSchema.optional() }).refine((response) => (response.status === "ok") !== (response.error !== undefined), "a response is either ok or an error");`
- `export const bridgeSessionFileSchema = z.strictObject({ socketPath: z.string().min(1).max(4096), token: z.string().min(16).max(256), protocolVersion: z.literal(BRIDGE_PROTOCOL_VERSION), bridgeVersion: z.string().min(1).max(64), pid: z.number().int().positive(), workspaces: z.array(bridgeWorkspaceSchema).min(1).max(64) });`
- Export the inferred types for every schema above.

- [ ] **Step 4: Extend the logging allow list**

In `packages/contracts/src/logging.ts`, add these suffix rules to the allow list so a bridge can log result codes, durations, and timestamps: a key ending in `Code` (e.g. `exitCode`), `Ms` (e.g. `durationMs` — already exact, but `latencyMs` and friends), `At` (e.g. `startedAt`), or `Bytes` (e.g. `payloadBytes`). Keep the exact-key list unchanged. Do not add any rule that would allow a path, a command line, or free text: `executable`, `cwd`, `args`, `stdout`, and `stderr` must stay redacted.

Add a test in `packages/contracts/test/logging.test.ts`: `exitCode` passes through, `latencyMs` passes through, `executable` is redacted, `cwd` is redacted, `stderr` is redacted.

- [ ] **Step 5: Export the bridge shapes from the barrel**

Add to `packages/contracts/src/index.ts` a value block re-exporting `BRIDGE_PROTOCOL_VERSION`, `BRIDGE_MAX_MESSAGE_BYTES`, `bridgeCommandSchema`, `bridgeWorkspaceSchema`, `bridgeApprovalSchema`, `bridgeRequestSchema`, `bridgeResponseSchema`, `bridgeSessionFileSchema`, `handshakePayloadSchema`, `handshakeResultSchema`, `workspaceListResultSchema`, `processLaunchPayloadSchema`, `processLaunchResultSchema`, `processStopPayloadSchema`, `processStopResultSchema`, `gitStatusPayloadSchema`, `gitStatusResultSchema` from `./bridge.ts`, and a matching `export type { ... }` block for their inferred types.

Update `packages/contracts/test/index.test.ts`'s expected export list to include the new names (it compares the exported key set against one list, so a missing entry here fails the test).

- [ ] **Step 6: Run the checks**

Run: `node --test packages/contracts/test/bridge.test.ts && node --test packages/contracts/test/logging.test.ts && node --test packages/contracts/test/index.test.ts && pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: everything exits 0.

- [ ] **Step 7: Commit**

```bash
git add packages/contracts/src/bridge.ts packages/contracts/src/index.ts packages/contracts/src/logging.ts packages/contracts/test/bridge.test.ts packages/contracts/test/logging.test.ts packages/contracts/test/index.test.ts
git commit -m "feat(contracts): add the local bridge protocol shapes"
```

---

