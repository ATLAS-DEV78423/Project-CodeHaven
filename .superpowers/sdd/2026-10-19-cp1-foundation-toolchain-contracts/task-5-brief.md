### Task 5: Error envelope and contract validation error (`packages/contracts/src/errors.ts`)

**Files:**
- Create: `packages/contracts/src/errors.ts`
- Create: `packages/contracts/test/errors.test.ts`

**Interfaces:**
- Consumes: `zod`; `uuidSchema` from `../src/ids.ts`.
- Produces: `errorCodeSchema`, `errorEnvelopeSchema`, `ContractValidationError`, `parseContract`.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/errors.test.ts` covers:

- `errorEnvelopeSchema.parse({ code: "forbidden", message: "not a member of this workspace", correlationId: <uuid> })` succeeds.
- `errorEnvelopeSchema.safeParse({ code: "not_a_code", message: "x" }).success` is `false`.
- `errorEnvelopeSchema.safeParse({ code: "forbidden" }).success` is `false` (message required).
- `errorEnvelopeSchema.safeParse({ code: "forbidden", message: "x".repeat(501) }).success` is `false` (message capped at 500).
- `errorEnvelopeSchema.safeParse({ code: "forbidden", message: "x", extra: 1 }).success` is `false` (strict).
- `parseContract(errorEnvelopeSchema, { code: "conflict", message: "version mismatch" })` returns the parsed value.
- `parseContract(errorEnvelopeSchema, { code: "conflict" })` throws a `ContractValidationError` whose `issues` is a non-empty array of `{ path, message }` objects.
- The thrown error does NOT echo the rejected value: `parseContract(errorEnvelopeSchema, { code: "nope", message: "token sk-abcdefghijklmnopqrstuvwxyz012345" })` throws, and `JSON.stringify(error.issues)` does NOT contain `"sk-abcdefghijklmnopqrstuvwxyz012345"` and does not contain `"nope"`.
- `parseContract` throws `ContractValidationError`, not a raw `ZodError`: assert `error instanceof ContractValidationError`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/errors.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/errors.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/errors.ts`**

Exactly:

- `export const errorCodeSchema = z.enum(["unauthorized", "forbidden", "not_found", "invalid_request", "conflict", "rate_limited", "unsupported", "internal"]);`
- `export const errorEnvelopeSchema = z.strictObject({ code: errorCodeSchema, message: z.string().min(1).max(500), correlationId: uuidSchema.optional(), details: z.record(z.string(), z.unknown()).optional() });`
- `export class ContractValidationError extends Error` with:
  - `readonly issues: ReadonlyArray<{ path: string; message: string }>;`
  - constructor takes `issues: ReadonlyArray<{ path: string; message: string }>` and calls `super("contract validation failed")` — the message never embeds the rejected value.
- `export function parseContract<T>(schema: z.ZodType<T>, value: unknown): T` — calls `schema.safeParse(value)`; on success returns `result.data`; on failure throws `new ContractValidationError(result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })))`.
  - `issue.message` comes from the schema's own messages; the rejected value is not included. zod's default messages never embed the received value; the schema messages in this package are all static strings.
- Export the inferred types: `export type ErrorCode = z.infer<typeof errorCodeSchema>;` and `export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/errors.test.ts`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/errors.ts packages/contracts/test/errors.test.ts
git commit -m "feat(contracts): add error envelope and typed validation error"
```

---

