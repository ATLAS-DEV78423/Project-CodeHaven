### Task 8: Public surface, cross-package round-trip, and full verification

**Files:**
- Modify: `packages/contracts/src/index.ts` (replace the placeholder)
- Create: `packages/contracts/test/index.test.ts`
- Modify: `tests/integration/smoke.test.ts` (replace the placeholder with the round-trip assertion)

**Interfaces:**
- Consumes: every schema and helper from Tasks 2–7.
- Produces: the package's public API — the single import surface for every later package.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/index.test.ts`:

- Import every public name from `../src/index.ts` and assert each is defined: `uuidSchema`, `userIdSchema`, `deviceIdSchema`, `workspaceIdSchema`, `sessionIdSchema`, `laneIdSchema`, `planStepIdSchema`, `eventIdSchema`, `snapshotIdSchema`, `repoRelativePathSchema`, `workspaceIdentitySchema`, `workspaceRoleSchema`, `sessionLifecycleSchema`, `indexHitSchema`, `contextManifestSchema`, `snapshotMetadataSchema`, `isoTimestampSchema`, `eventTypeSchema`, `eventSchemaVersionSchema`, `durableEventSchema`, `eventCursorSchema`, `EVENT_PAYLOAD_MAX_BYTES`, `EVENT_PAYLOAD_MAX_KEYS`, `errorCodeSchema`, `errorEnvelopeSchema`, `ContractValidationError`, `parseContract`, `providerIdSchema`, `agentCapabilitiesSchema`, `agentCapabilityManifestSchema`, `agentStateSchema`, `agentEventSchema`, `REDACTED`, `redactText`, `redactValue`, `createLogger`.
- A round-trip: parse a full `durableEventSchema` fixture, `JSON.stringify` it, parse the JSON text again, and assert the two results are deep-equal.

`tests/integration/smoke.test.ts` (replace the placeholder body):

- Import `durableEventSchema`, `parseContract`, and `agentCapabilityManifestSchema` from `@codehaven/contracts`.
- Parse a valid event fixture and a valid capability manifest through the package's public entry point.
- Assert `parseContract(durableEventSchema, invalidEvent)` throws an error whose `name` is `"ContractValidationError"`.
- Assert the imported package exposes `durableEventSchema` as a function (zod schema).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test packages/contracts/test/index.test.ts && node --test tests/integration/smoke.test.ts`

Expected: FAIL — `packages/contracts/src/index.ts` still contains `export {};`, so the named imports are missing.

- [ ] **Step 3: Implement `packages/contracts/src/index.ts`**

Replace the placeholder with explicit re-exports of every public name listed in Step 1, one `export { ... } from "./<file>.ts";` block per source file:

```ts
export {
  deviceIdSchema,
  eventIdSchema,
  laneIdSchema,
  planStepIdSchema,
  repoRelativePathSchema,
  sessionIdSchema,
  snapshotIdSchema,
  userIdSchema,
  uuidSchema,
  workspaceIdSchema,
  workspaceIdentitySchema,
} from "./ids.ts";
export {
  contextManifestSchema,
  indexHitSchema,
  isoTimestampSchema,
  sessionLifecycleSchema,
  snapshotMetadataSchema,
  workspaceRoleSchema,
} from "./schemas.ts";
export {
  EVENT_PAYLOAD_MAX_BYTES,
  EVENT_PAYLOAD_MAX_KEYS,
  durableEventSchema,
  eventCursorSchema,
  eventSchemaVersionSchema,
  eventTypeSchema,
} from "./events.ts";
export {
  ContractValidationError,
  errorCodeSchema,
  errorEnvelopeSchema,
  parseContract,
} from "./errors.ts";
export {
  agentCapabilitiesSchema,
  agentCapabilityManifestSchema,
  agentEventSchema,
  agentStateSchema,
  providerIdSchema,
} from "./capabilities.ts";
export { REDACTED, createLogger, redactText, redactValue } from "./logging.ts";
```

Also export the inferred types so consumers can type their own payloads:

```ts
export type {
  DeviceId,
  EventId,
  LaneId,
  PlanStepId,
  SessionId,
  SnapshotId,
  UserId,
  WorkspaceId,
} from "./ids.ts";
export type {
  ContextManifest,
  IndexHit,
  SessionLifecycle,
  SnapshotMetadata,
  WorkspaceRole,
} from "./schemas.ts";
export type { DurableEvent, EventCursor } from "./events.ts";
export type { ErrorCode, ErrorEnvelope } from "./errors.ts";
export type {
  AgentCapabilities,
  AgentCapabilityManifest,
  AgentEvent,
  AgentState,
  ProviderId,
} from "./capabilities.ts";
```

Every type named above must exist in its source file as `export type X = z.infer<typeof xSchema>;` — Tasks 2–7 already declare them. If one is missing, add it to that source file in this task.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test packages/contracts/test/index.test.ts && node --test tests/integration/smoke.test.ts`

Expected: PASS.

- [ ] **Step 5: Run the full check set**

Run: `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e && pnpm build`

Expected: every command exits 0. `pnpm build` must emit `packages/contracts/dist/index.js` and `packages/contracts/dist/index.d.ts`.

- [ ] **Step 6: Verify the workspace boundary holds**

Run: `grep -rn "from \"@codehaven" packages/contracts/src || true`

Expected: no output — the contracts package imports nothing from other workspace packages.

- [ ] **Step 7: Commit**

```bash
git add packages/contracts/src/index.ts packages/contracts/src/errors.ts packages/contracts/src/schemas.ts packages/contracts/src/events.ts packages/contracts/src/capabilities.ts packages/contracts/src/ids.ts packages/contracts/test/index.test.ts tests/integration/smoke.test.ts
git commit -m "feat(contracts): expose the public contract surface and round-trip fixture"
```

---

## Exit Criteria for This Plan

- [ ] `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, and `pnpm build` all exit 0 from a clean checkout after `pnpm install --frozen-lockfile`.
- [ ] Malformed identifiers, escaping paths, illegal roles and states, unknown event versions, unknown event types, undeclared envelope keys, and oversized payloads are all rejected with a typed error.
- [ ] No secret, prompt, source excerpt, environment value, or token can appear in a log line, a contract error message, or a contract issue list.
- [ ] `packages/contracts` imports nothing but `zod`.
- [ ] `pnpm-lock.yaml` is committed and CI installs with `--frozen-lockfile`.

## Follow-on Plans (not part of this plan)

1. **CP1.3 + CP1.4 — Extension shell and local bridge handshake.** Consumes `@codehaven/contracts` for the handshake envelope, workspace binding, and version negotiation. Carries the CP1.2 exit assertion "a valid fixture round-trips through extension, bridge, and API contract packages", which this plan cannot satisfy because those consumers do not exist yet.
2. **CP1.5 — Fork integration seam.** Pins the editor build, installs the extension artifact in CI, and records the fork patch inventory.
