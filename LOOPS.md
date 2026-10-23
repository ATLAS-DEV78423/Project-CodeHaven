# Project loops

## Plan → implement → review → verify

One bounded pass over one task of the current implementation plan.

Prompt:
> Implement exactly one task from the plan in this repository. Run the plan's narrow test, then the full check set (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`), fix what fails, and commit with a conventional commit message. Review the diff for secrets, source uploads, authorization gaps, and unsafe process execution. Stop when the task's tests pass and the commit exists, or when the same failure survives three attempts — then report the blocker instead of guessing.
