### Task 6: Agent capability manifest and normalized events (`packages/contracts/src/capabilities.ts`)

**Files:**
- Create: `packages/contracts/src/capabilities.ts`
- Create: `packages/contracts/test/capabilities.test.ts`

**Interfaces:**
- Consumes: `zod`; `isoTimestampSchema` from `../src/schemas.ts`; `repoRelativePathSchema` from `../src/ids.ts`.
- Produces: `providerIdSchema`, `agentCapabilitiesSchema`, `agentCapabilityManifestSchema`, `agentStateSchema`, `agentEventSchema`, and their inferred types.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/capabilities.test.ts` covers:

- `providerIdSchema.parse("opencode")`, `"codex"`, `"claude-code"`, `"generic"` succeed; `"chatgpt"` is rejected.
- `agentCapabilitiesSchema.parse({ structuredEvents: true, approvals: true, cancellation: true, resume: false, hooks: false, modelSelection: false, transcriptExport: false, localOnly: true })` succeeds.
- `agentCapabilitiesSchema.safeParse({ ...same, localOnly: false }).success` is `false` — a cloud agent is not in the MVP contract.
- `agentCapabilityManifestSchema.parse({ providerId: "opencode", providerVersion: "1.2.3", capabilities: <capabilities>, detectedAt: "2026-10-19T10:00:00.000Z" })` succeeds.
- `agentCapabilityManifestSchema.safeParse({ ...manifest, providerVersion: "" }).success` is `false`.
- `agentStateSchema.parse("waiting-approval")` succeeds; `"waiting_approval"` and `"waiting approval"` are rejected (the roadmap's spelling is hyphenated).
- `agentStateSchema.parse` succeeds for `"queued"`, `"running"`, `"blocked"`, `"completed"`, `"failed"`.
- `agentEventSchema.parse({ type: "approval_waiting", agentState: "waiting-approval", occurredAt: "2026-10-19T10:00:00.000Z", detail: "tool approval requested" })` succeeds.
- `agentEventSchema.parse({ type: "files_changed", agentState: "running", occurredAt: "2026-10-19T10:00:00.000Z", changedPaths: ["src/index.ts"] })` succeeds; `changedPaths: ["../escape.ts"]` is rejected.
- `agentEventSchema.safeParse({ type: "totally_made_up", agentState: "running", occurredAt: "2026-10-19T10:00:00.000Z" }).success` is `false` — unknown event types are rejected, not ignored.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/capabilities.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/capabilities.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/capabilities.ts`**

Exactly:

- `export const providerIdSchema = z.enum(["opencode", "codex", "claude-code", "generic"]);`
- `export const agentCapabilitiesSchema = z.strictObject({ structuredEvents: z.boolean(), approvals: z.boolean(), cancellation: z.boolean(), resume: z.boolean(), hooks: z.boolean(), modelSelection: z.boolean(), transcriptExport: z.boolean(), localOnly: z.literal(true) });`
- `export const agentCapabilityManifestSchema = z.strictObject({ providerId: providerIdSchema, providerVersion: z.string().min(1).max(64), capabilities: agentCapabilitiesSchema, detectedAt: isoTimestampSchema });`
- `export const agentStateSchema = z.enum(["queued", "running", "waiting-approval", "blocked", "completed", "failed"]);`
- `export const agentEventSchema = z.strictObject({ type: z.enum(["session_started", "status_changed", "progress_summary", "approval_waiting", "files_changed", "session_finished", "session_error"]), agentState: agentStateSchema, occurredAt: isoTimestampSchema, detail: z.string().max(500).optional(), changedPaths: z.array(repoRelativePathSchema).max(200).optional() });`
  - `detail` is a short, non-transcript status line. A provider's native transcript text must never be carried here.
- Export the inferred types from this file: `ProviderId`, `AgentCapabilities`, `AgentCapabilityManifest`, `AgentState`, `AgentEvent` (each `z.infer<typeof ...Schema>`).

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/capabilities.test.ts`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/capabilities.ts packages/contracts/test/capabilities.test.ts
git commit -m "feat(contracts): add agent capability manifest and normalized events"
```

---

