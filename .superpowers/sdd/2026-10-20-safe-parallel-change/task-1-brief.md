# Task 1 — Add strict coordination contracts

Read the full approved requirements in `docs/superpowers/plans/2026-10-20-safe-parallel-change.md`, especially Task 1 and the Global Constraints, before editing.

Implement only Task 1:

- Create `packages/contracts/src/coordination.ts`.
- Modify `packages/contracts/src/index.ts`.
- Create `packages/contracts/test/coordination.test.ts`.

Use the existing branded lowercase UUIDs, repository-relative path schema,
timestamp schema, provider IDs, zod strict objects, exact schema version 1,
explicit `.ts` imports, and Node’s built-in test runner. Add branded
`IntentId`, `ClaimId`, `HandoffId`, and `CheckpointId` schemas. Implement the
resource, intent, claim, handoff, checkpoint, decision, and strict event DTOs
and their inferred types exactly as described in the plan. The accepted
resource kinds, operations, claim modes, lane/claim states, check results,
checkpoint decisions, and event types are fixed by the plan.

Write tests first and run them failing before implementation, then run the
focused test green. Cover unknown fields/version, invalid resource paths,
bounds, valid fixtures, and rejection of private-context keys such as prompt,
transcript, stdout, credential, and source. Do not add runtime dependencies,
do not change other packages, do not touch `vscode/`, and do not commit.

Return only a short status, changed files, focused test commands/results, and
any concerns. Do not dispatch subagents.
