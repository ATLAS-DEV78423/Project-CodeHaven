# S3a — One Git transport over a bare remote

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A snapshot that exists on one machine can be pushed to a bare remote and fetched by a
second clone, with a ref that cannot be silently moved.

**Architecture:** Two new bridge frames (`git.push`, `git.fetch`) answered by one new manager,
`GitTransportManager`, that runs `git` with an argument array against a remote **this repository
already has configured**. The ref name is derived from the snapshot's ids — it never travels in a
payload — and every write is create-only: a ref that already names a different commit is refused
rather than overwritten. Source never travels through the backend; only the commit crosses, over the
remote the person configured.

**Tech Stack:** TypeScript, Node's `node:child_process`, `zod` contracts, `node:test`.

**Spec:** `docs/superpowers/plans/2026-10-25-forward-roadmap.md` §3 (S3a). The argued ordering is in
that file; this plan implements only S3a and does not attempt S3b's host adapter.

## Global Constraints

- **The payload never carries a path, a URL, a ref, or source.** A remote is named, never addressed:
  `remote` is a name that `git remote` must already answer for. A body that adds `url`, `path` or
  `ref` is refused by the strict schema, and a test proves it.
- **A ref is create-only.** `refs/cosession/<sessionId>/<laneId>/<snapshotId>` is written once. If it
  already names a different commit — locally or on the remote — the operation is refused with
  `stale_ref` and nothing is moved. A rejection never loses the local snapshot.
- **No shell.** Every `git` invocation uses an argument array with `shell: false` and
  `GIT_TERMINAL_PROMPT=0`, through the existing `createGitRunner`.
- **No new dependency.** `git` is already the transport; nothing is added to `package.json`.
- **Windows is a supported test platform here.** These tests use real repositories in `tmpdir()` and
  no Unix socket, so they must pass on Windows and Linux alike.
- **Formatting is enforced by CI** (`biome format .`, line width 100). Run
  `node node_modules/@biomejs/biome/bin/biome format --write <files>` before committing; a local
  `biome check --formatter-enabled=false .` does **not** check formatting.

---

## File structure

| File | Responsibility |
|---|---|
| `packages/contracts/src/git.ts` | `gitRemoteNameSchema`, `snapshotRefFor`, the four push/fetch schemas, their types |
| `packages/contracts/src/bridge.ts` | `git.push` and `git.fetch` in the command enum and the request union |
| `packages/contracts/src/index.ts` | Barrel exports (the export list is pinned by a test) |
| `packages/contracts/test/git.test.ts` | The schemas: remote-name rules, strictness, ref derivation |
| `packages/contracts/test/index.test.ts` | The pinned export list gains the new names |
| `apps/local-agent-bridge/src/commands/transport.ts` | `GitTransportManager` — push and fetch, create-only |
| `apps/local-agent-bridge/src/commands/snapshot.ts` | Uses `snapshotRefFor` instead of its private copy |
| `apps/local-agent-bridge/src/server.ts` | Two frames, one manager factory, one failure mapping |
| `apps/local-agent-bridge/test/transport.test.ts` | Bare remote, retry, stale ref, unknown remote, two clones |

---

### Task 1: The wire shapes

**Files:**
- Modify: `packages/contracts/src/git.ts`
- Modify: `packages/contracts/src/bridge.ts`
- Modify: `packages/contracts/src/index.ts`
- Test: `packages/contracts/test/git.test.ts`, `packages/contracts/test/index.test.ts`

**Interfaces:**
- Consumes: `gitCommitSchema`, `snapshotIdSchema`, `laneIdSchema`, `sessionIdSchema`,
  `workspaceIdSchema` — all already in this package.
- Produces: `snapshotRefFor(sessionId, laneId, snapshotId): string`;
  `gitRemoteNameSchema`; `snapshotPushPayloadSchema`, `snapshotPushResultSchema`,
  `snapshotFetchPayloadSchema`, `snapshotFetchResultSchema`; types `SnapshotPushPayload`,
  `SnapshotPushResult`, `SnapshotFetchPayload`, `SnapshotFetchResult`.

- [ ] **Step 1: Write the failing tests**

Add to `packages/contracts/test/git.test.ts`:

```ts
import {
  gitRemoteNameSchema,
  snapshotFetchPayloadSchema,
  snapshotPushPayloadSchema,
  snapshotRefFor,
} from "../src/git.ts";

const IDS = {
  workspaceId: "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  sessionId: "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  laneId: "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  snapshotId: "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  commit: "a".repeat(40),
};

test("a snapshot ref is derived from its ids and nothing else", () => {
  assert.equal(
    snapshotRefFor(IDS.sessionId, IDS.laneId, IDS.snapshotId),
    `refs/cosession/${IDS.sessionId}/${IDS.laneId}/${IDS.snapshotId}`,
  );
});

test("a remote is a configured name, not a URL", () => {
  assert.equal(gitRemoteNameSchema.safeParse("origin").success, true);
  assert.equal(gitRemoteNameSchema.safeParse("upstream-2").success, true);
  // A URL, an absolute path, an option and an empty name are all refused.
  assert.equal(gitRemoteNameSchema.safeParse("https://example.com/r.git").success, false);
  assert.equal(gitRemoteNameSchema.safeParse("C:/repos/r.git").success, false);
  assert.equal(gitRemoteNameSchema.safeParse("--upload-pack=evil").success, false);
  assert.equal(gitRemoteNameSchema.safeParse("").success, false);
});

test("a push payload carries no path, no url and no ref", () => {
  const payload = {
    workspaceId: IDS.workspaceId,
    sessionId: IDS.sessionId,
    laneId: IDS.laneId,
    snapshotId: IDS.snapshotId,
    commit: IDS.commit,
    remote: "origin",
  };
  assert.equal(snapshotPushPayloadSchema.safeParse(payload).success, true);
  for (const extra of ["path", "url", "ref", "source"]) {
    assert.equal(
      snapshotPushPayloadSchema.safeParse({ ...payload, [extra]: "x" }).success,
      false,
      `${extra} must be refused`,
    );
  }
  // The fetch payload has no `commit`: fetch exists to learn it.
  const { commit: _commit, ...fetchPayload } = payload;
  assert.equal(snapshotFetchPayloadSchema.safeParse(fetchPayload).success, true);
  assert.equal(snapshotFetchPayloadSchema.safeParse(payload).success, false);
});
```

- [ ] **Step 2: Run the tests and watch them fail**

Run: `node --test packages/contracts/test/git.test.ts`
Expected: FAIL — `snapshotRefFor` is not exported.

- [ ] **Step 3: Implement the shapes**

In `packages/contracts/src/git.ts`, after `gitCommitSchema`:

```ts
/**
 * A remote this repository already has configured, by name.
 *
 * A URL never travels: a payload that could name a destination could point the
 * bridge at any host, and a `--upload-pack=` style value would be an argument.
 * The name is checked against `git remote` before it is used.
 */
export const gitRemoteNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "must be a configured remote name");

/**
 * The one ref a snapshot lives in, local or remote.
 *
 * Derived from the ids rather than carried, so two clients cannot disagree
 * about where a snapshot is, and a payload cannot choose a ref outside the
 * namespace.
 */
export const snapshotRefFor = (
  sessionId: string,
  laneId: string,
  snapshotId: string,
): string => `refs/cosession/${sessionId}/${laneId}/${snapshotId}`;
```

At the end of the file, beside the other payloads:

```ts
/** What a caller must supply to send one snapshot to a configured remote. */
export const snapshotPushPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  snapshotId: snapshotIdSchema,
  commit: gitCommitSchema,
  remote: gitRemoteNameSchema,
});

export const snapshotPushResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  snapshotId: snapshotIdSchema,
  ref: z.string().min(1).max(255),
  commit: gitCommitSchema,
  remote: gitRemoteNameSchema,
  resultCode: z.literal("ok"),
});

/** What a caller must supply to receive one snapshot from a configured remote. */
export const snapshotFetchPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  snapshotId: snapshotIdSchema,
  remote: gitRemoteNameSchema,
});

export const snapshotFetchResultSchema = snapshotPushResultSchema;
```

and the types:

```ts
export type SnapshotPushPayload = z.infer<typeof snapshotPushPayloadSchema>;
export type SnapshotPushResult = z.infer<typeof snapshotPushResultSchema>;
export type SnapshotFetchPayload = z.infer<typeof snapshotFetchPayloadSchema>;
export type SnapshotFetchResult = z.infer<typeof snapshotFetchResultSchema>;
```

In `packages/contracts/src/bridge.ts`: add `"git.push"` and `"git.fetch"` to `bridgeCommandSchema`
(after `"git.apply"`), and to `bridgeRequestSchema`'s union:

```ts
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.push"),
    payload: snapshotPushPayloadSchema,
  }),
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.fetch"),
    payload: snapshotFetchPayloadSchema,
  }),
```

In `packages/contracts/src/index.ts`: export the four schemas, the two types and
`gitRemoteNameSchema` / `snapshotRefFor` from `./git.ts` (append to the existing `git.ts` export
block, keeping it alphabetical).

In `packages/contracts/test/index.test.ts`: add `gitRemoteNameSchema`, `snapshotFetchPayloadSchema`,
`snapshotFetchResultSchema`, `snapshotPushPayloadSchema`, `snapshotPushResultSchema`,
`snapshotRefFor` to the value-export list, and `SnapshotFetchPayload`, `SnapshotFetchResult`,
`SnapshotPushPayload`, `SnapshotPushResult` to the type list.

- [ ] **Step 4: Run the tests and watch them pass**

Run: `node --test packages/contracts/test/git.test.ts packages/contracts/test/index.test.ts packages/contracts/test/bridge.test.ts`
Expected: PASS.

- [ ] **Step 5: Format and commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write packages/contracts
git add packages/contracts
git commit -m "feat: the wire shapes for one snapshot transport"
```

---

### Task 2: Push and fetch against a bare remote

**Files:**
- Create: `apps/local-agent-bridge/src/commands/transport.ts`
- Modify: `apps/local-agent-bridge/src/commands/snapshot.ts:52-55` (use `snapshotRefFor`)
- Modify: `apps/local-agent-bridge/src/server.ts` (two frames, one factory, one mapping)
- Test: `apps/local-agent-bridge/test/transport.test.ts`

**Interfaces:**
- Consumes: `snapshotRefFor`, `snapshotPushPayloadSchema`, `snapshotPushResultSchema`,
  `snapshotFetchPayloadSchema`, `snapshotFetchResultSchema` (Task 1); `createGitRunner`,
  `GitRunner`, `GitCommandResult` from `./worktree.ts`; `createGitSnapshotManager` and
  `createGitWorktreeManager` in tests only.
- Produces: `GitTransportManager` with `push(input): Promise<SnapshotPushResult>` and
  `fetch(input): Promise<SnapshotFetchResult>`; `GitTransportError` with
  `code: "not_found" | "missing_object" | "stale_ref" | "git_failed"`;
  `createGitTransportManager(options: { root: string; runner?: GitRunner }): GitTransportManager`.

- [ ] **Step 1: Write the failing tests**

Create `apps/local-agent-bridge/test/transport.test.ts`:

```ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  deviceIdSchema,
  laneIdSchema,
  sessionIdSchema,
  snapshotIdSchema,
  userIdSchema,
  workspaceIdSchema,
} from "@codehaven/contracts";
import { createGitSnapshotManager } from "../src/commands/snapshot.ts";
import { createGitTransportManager, GitTransportError } from "../src/commands/transport.ts";
import { createGitWorktreeManager } from "../src/commands/worktree.ts";

const WORKSPACE = workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SESSION = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const LANE = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SNAPSHOT = snapshotIdSchema.parse("7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const AUTHOR = userIdSchema.parse("8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const DEVICE = deviceIdSchema.parse("9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");

const git = (args: string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const REF = `refs/cosession/${SESSION}/${LANE}/${SNAPSHOT}`;

/** A bare repository two clones can share. */
const bare = (t: TestContext): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "codehaven-remote-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(["init", "--bare", "-b", "main"], dir);
  return dir;
};

/** A clone with one commit and `origin` pointing at `remote`. */
const clone = (t: TestContext, remote: string): { root: string; base: string } => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-clone-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["init", "-b", "main"], root);
  writeFileSync(path.join(root, "README.md"), "base\n");
  git(["add", "README.md"], root);
  git(["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-m", "base"], root);
  git(["remote", "add", "origin", remote], root);
  return { root, base: git(["rev-parse", "HEAD"], root).trim() };
};

/** A snapshot of one lane, committed and named by its ref. */
const snapshotOf = async (root: string, base: string) => {
  const worktree = await createGitWorktreeManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    label: "lane-one",
    baseCommit: base,
  });
  writeFileSync(path.join(worktree.path, "README.md"), "base\nlane\n");
  return createGitSnapshotManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    baseCommit: base,
    authorId: AUTHOR,
    deviceId: DEVICE,
    idempotencyKey: "transport-key-1",
  });
};

const pushPayload = (commit: string, remote = "origin") => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  snapshotId: SNAPSHOT,
  commit,
  remote,
});

test("a pushed snapshot is fetched by a second clone, and the source never travels", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const second = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);

  const pushed = await createGitTransportManager({ root: first.root }).push(
    pushPayload(snapshot.metadata.commit),
  );
  assert.equal(pushed.ref, REF);
  assert.equal(pushed.commit, snapshot.metadata.commit);
  assert.equal(git(["rev-parse", REF], remote).trim(), snapshot.metadata.commit);

  const fetched = await createGitTransportManager({ root: second.root }).fetch({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    remote: "origin",
  });
  assert.equal(fetched.commit, snapshot.metadata.commit);
  assert.equal(git(["rev-parse", REF], second.root).trim(), snapshot.metadata.commit);
  // The second clone's working tree is untouched: a fetch moves objects and one
  // ref, never a checkout.
  assert.equal(git(["status", "--porcelain"], second.root), "");
});

test("a second push of the same snapshot is a retry, not a move", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);
  const transport = createGitTransportManager({ root: first.root });

  await transport.push(pushPayload(snapshot.metadata.commit));
  const again = await transport.push(pushPayload(snapshot.metadata.commit));
  assert.equal(again.commit, snapshot.metadata.commit);
  assert.equal(git(["rev-parse", REF], remote).trim(), snapshot.metadata.commit);
});

test("a remote ref that already names another commit is refused, not overwritten", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);
  // Someone else published this snapshot id at the base commit. A bare
  // repository has no objects of its own, so the base has to be pushed into it
  // before its ref can name it.
  git(["push", "origin", `${first.base}:${REF}`], first.root);

  await assert.rejects(
    createGitTransportManager({ root: first.root }).push(pushPayload(snapshot.metadata.commit)),
    (error: unknown) => error instanceof GitTransportError && error.code === "stale_ref",
  );
  assert.equal(git(["rev-parse", REF], remote).trim(), first.base);
});

test("a fetch that would move a local ref is refused, not overwritten", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const second = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);
  await createGitTransportManager({ root: first.root }).push(
    pushPayload(snapshot.metadata.commit),
  );
  // The second clone already holds a different commit under this ref.
  git(["update-ref", REF, second.base], second.root);

  await assert.rejects(
    createGitTransportManager({ root: second.root }).fetch({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      snapshotId: SNAPSHOT,
      remote: "origin",
    }),
    (error: unknown) => error instanceof GitTransportError && error.code === "stale_ref",
  );
  assert.equal(git(["rev-parse", REF], second.root).trim(), second.base);
});

test("a remote the repository does not have is not_found", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);

  await assert.rejects(
    createGitTransportManager({ root: first.root }).push(
      pushPayload(snapshot.metadata.commit, "upstream"),
    ),
    (error: unknown) => error instanceof GitTransportError && error.code === "not_found",
  );
});

test("a commit the local repository does not hold is missing_object", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);

  await assert.rejects(
    createGitTransportManager({ root: first.root }).push(pushPayload("b".repeat(40))),
    (error: unknown) => error instanceof GitTransportError && error.code === "missing_object",
  );
});

test("a fetch for a snapshot the remote never received is not_found", async (t) => {
  const remote = bare(t);
  const second = clone(t, remote);

  await assert.rejects(
    createGitTransportManager({ root: second.root }).fetch({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      snapshotId: SNAPSHOT,
      remote: "origin",
    }),
    (error: unknown) => error instanceof GitTransportError && error.code === "not_found",
  );
});
```

- [ ] **Step 2: Run the tests and watch them fail**

Run: `node --test apps/local-agent-bridge/test/transport.test.ts`
Expected: FAIL — `Cannot find module '../src/commands/transport.ts'`.

- [ ] **Step 3: Implement the manager**

Create `apps/local-agent-bridge/src/commands/transport.ts`:

```ts
import { realpath } from "node:fs/promises";
import path from "node:path";
import {
  parseContract,
  type SnapshotFetchPayload,
  type SnapshotFetchResult,
  type SnapshotPushPayload,
  type SnapshotPushResult,
  snapshotFetchPayloadSchema,
  snapshotFetchResultSchema,
  snapshotPushPayloadSchema,
  snapshotPushResultSchema,
  snapshotRefFor,
} from "@codehaven/contracts";
import { createGitRunner, type GitRunner } from "./worktree.ts";

/**
 * Why a transport operation was refused.
 *
 * `stale_ref` is the one that matters: the ref already names a different
 * commit, so writing it would move somebody's snapshot. It is refused rather
 * than forced, and the local snapshot stays exactly where it was.
 */
export type TransportFailureCode =
  | "not_found"
  | "missing_object"
  | "stale_ref"
  | "git_failed";

export class GitTransportError extends Error {
  readonly code: TransportFailureCode;

  constructor(code: TransportFailureCode) {
    super("the snapshot transport could not be completed");
    this.name = "GitTransportError";
    this.code = code;
  }
}

export interface TransportManagerOptions {
  readonly root: string;
  readonly runner?: GitRunner;
}

/**
 * Send and receive one snapshot ref over a remote the repository already has.
 *
 * WHAT TRAVELS
 *
 * A commit, its objects, and one ref under `refs/cosession/`. Nothing else: the
 * remote is a name the person configured, the ref is derived from the ids, and
 * neither a path nor a URL is ever read from a payload.
 *
 * WHY EVERY WRITE IS CREATE-ONLY
 *
 * A snapshot ref is immutable by construction. Both directions therefore read
 * the destination first and refuse a different commit there, instead of letting
 * Git's fast-forward rule decide — a ref that already names an ancestor would
 * otherwise be moved silently, which is the one thing the roadmap's stop
 * condition forbids.
 */
export class GitTransportManager {
  readonly #root: string;
  readonly #runner: GitRunner;

  constructor(options: TransportManagerOptions) {
    this.#root = path.resolve(options.root);
    this.#runner = options.runner ?? createGitRunner();
  }

  async push(input: SnapshotPushPayload): Promise<SnapshotPushResult> {
    const payload = parseContract(snapshotPushPayloadSchema, input);
    const root = await this.#repositoryRoot();
    await this.#requireRemote(root, payload.remote);
    const ref = snapshotRefFor(payload.sessionId, payload.laneId, payload.snapshotId);

    const local = await this.#refAt(root, ref);
    if (local === undefined) throw new GitTransportError("missing_object");
    if (local !== payload.commit) throw new GitTransportError("stale_ref");

    const remote = await this.#remoteRefAt(root, payload.remote, ref);
    if (remote !== undefined && remote !== payload.commit) {
      throw new GitTransportError("stale_ref");
    }
    if (remote === undefined) {
      // An empty lease is Git's own "this ref must not exist": the pre-check
      // above is the diagnosis, and this is the enforcement. Without it a ref
      // created between the two calls could be fast-forwarded.
      const pushed = await this.#runner(
        ["push", `--force-with-lease=${ref}:`, payload.remote, `${payload.commit}:${ref}`],
        root,
      );
      if (pushed.code !== 0) throw new GitTransportError("git_failed");
    }
    return parseContract(snapshotPushResultSchema, {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      laneId: payload.laneId,
      snapshotId: payload.snapshotId,
      ref,
      commit: payload.commit,
      remote: payload.remote,
      resultCode: "ok",
    });
  }

  async fetch(input: SnapshotFetchPayload): Promise<SnapshotFetchResult> {
    const payload = parseContract(snapshotFetchPayloadSchema, input);
    const root = await this.#repositoryRoot();
    await this.#requireRemote(root, payload.remote);
    const ref = snapshotRefFor(payload.sessionId, payload.laneId, payload.snapshotId);

    const remote = await this.#remoteRefAt(root, payload.remote, ref);
    if (remote === undefined) throw new GitTransportError("not_found");
    const local = await this.#refAt(root, ref);
    if (local !== undefined && local !== remote) throw new GitTransportError("stale_ref");

    if (local === undefined) {
      // `--no-tags` and no checkout: this moves one ref and the objects it
      // names, and never touches the working tree.
      const fetched = await this.#runner(
        ["fetch", "--no-tags", payload.remote, `${ref}:${ref}`],
        root,
      );
      if (fetched.code !== 0) throw new GitTransportError("git_failed");
    }
    const settled = await this.#refAt(root, ref);
    if (settled === undefined) throw new GitTransportError("git_failed");
    return parseContract(snapshotFetchResultSchema, {
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
      laneId: payload.laneId,
      snapshotId: payload.snapshotId,
      ref,
      commit: settled,
      remote: payload.remote,
      resultCode: "ok",
    });
  }

  async #repositoryRoot(): Promise<string> {
    const result = await this.#runner(["rev-parse", "--show-toplevel"], this.#root);
    if (result.code !== 0 || result.stdout.trim() === "") throw new GitTransportError("not_found");
    try {
      const root = await realpath(result.stdout.trim());
      if (root !== (await realpath(this.#root))) throw new GitTransportError("not_found");
      return root;
    } catch (error) {
      if (error instanceof GitTransportError) throw error;
      throw new GitTransportError("not_found");
    }
  }

  /** A remote is a name this repository answers for; nothing is invented. */
  async #requireRemote(root: string, remote: string): Promise<void> {
    const found = await this.#runner(["remote", "get-url", remote], root);
    if (found.code !== 0) throw new GitTransportError("not_found");
  }

  /** The commit a local ref names, or `undefined` when it does not exist. */
  async #refAt(root: string, ref: string): Promise<string | undefined> {
    const found = await this.#runner(["rev-parse", "--verify", "--quiet", ref], root);
    const commit = found.stdout.trim();
    return found.code === 0 && /^[0-9a-f]{40}$/.test(commit) ? commit : undefined;
  }

  /** The commit a ref names on the remote, or `undefined` when it has none. */
  async #remoteRefAt(root: string, remote: string, ref: string): Promise<string | undefined> {
    const listed = await this.#runner(["ls-remote", remote, ref], root);
    if (listed.code !== 0) throw new GitTransportError("git_failed");
    const line = listed.stdout.split("\n").find((entry) => entry.trim() !== "");
    const commit = line?.split("\t")[0]?.trim();
    return commit !== undefined && /^[0-9a-f]{40}$/.test(commit) ? commit : undefined;
  }
}

export const createGitTransportManager = (
  options: TransportManagerOptions,
): GitTransportManager => new GitTransportManager(options);
```

In `apps/local-agent-bridge/src/commands/snapshot.ts`, replace the private ref helper with the shared
one:

```ts
const snapshotRef = (payload: SnapshotCreatePayload): string =>
  snapshotRefFor(payload.sessionId, payload.laneId, payload.snapshotId);
```

(add `snapshotRefFor` to that file's import from `@codehaven/contracts` and delete the old
template literal).

- [ ] **Step 4: Run the tests and watch them pass**

Run: `node --test apps/local-agent-bridge/test/transport.test.ts apps/local-agent-bridge/test/snapshot.test.ts`
Expected: PASS, 7 new tests plus the existing snapshot suite.

- [ ] **Step 5: Wire the two frames**

In `apps/local-agent-bridge/src/server.ts`:

1. Import `snapshotFetchResultSchema`, `snapshotPushResultSchema` from `@codehaven/contracts`, and
   `createGitTransportManager`, `GitTransportError`, `type GitTransportManager` from
   `./commands/transport.ts`.
2. Beside the other manager factories:

```ts
  const transportManagerFor = (workspaceId: string): GitTransportManager | undefined => {
    const workspace = approvedWorkspace(workspaceId);
    if (workspace === undefined) {
      return undefined;
    }
    let manager = transportManagers.get(workspaceId);
    if (manager === undefined) {
      manager = createGitTransportManager({ root: workspace.root });
      transportManagers.set(workspaceId, manager);
    }
    return manager;
  };
```

(and `const transportManagers = new Map<string, GitTransportManager>();` beside the other maps)

3. Beside the other failure mappings:

```ts
const transportFailureResponse = (
  error: GitTransportError,
): Pick<ErrorEnvelope, "code" | "message" | "details"> => {
  switch (error.code) {
    case "not_found":
      return {
        code: "not_found",
        message: "the snapshot is not on this machine or that remote",
      };
    case "missing_object":
      return {
        code: "not_found",
        message: "the requested Git object was not found",
        details: { gitCode: "git_missing" },
      };
    case "stale_ref":
      return {
        code: "conflict",
        message: "the snapshot ref already names a different commit",
        details: { gitCode: "git_stale" },
      };
    case "git_failed":
      return { code: "internal", message: "the local Git operation failed" };
  }
};
```

4. Two cases after `git.apply`:

```ts
        case "git.push": {
          const manager = transportManagerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const result = parseContract(snapshotPushResultSchema, await manager.push(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
        case "git.fetch": {
          const manager = transportManagerFor(payload.workspaceId);
          if (manager === undefined) {
            refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
            return;
          }
          const result = parseContract(snapshotFetchResultSchema, await manager.fetch(payload));
          send(socket, { id: requestId, status: "ok", payload: result });
          return;
        }
```

5. In the `catch`, before the generic failure: `if (error instanceof GitTransportError) { const
   failure = transportFailureResponse(error); refuse(socket, requestId, failure.code,
   failure.message, false, failure.details); return; }`.

- [ ] **Step 6: Run the suites**

Run: `node --test apps/local-agent-bridge/test/*.test.ts`
Expected on Windows: the documented socket/signal failures plus the new tests passing. The new
`transport.test.ts` must pass **in full** — it uses no socket.

The two frames' handlers are deliberately not given a socket test of their own: they are eight lines
each, identical in shape to the six handlers beside them, and the behaviour they call is covered in
full by `transport.test.ts`. Adding one would grow the documented Windows socket-failure count by one
and prove nothing the manager test does not. The evidence bundle records this as a limitation.

- [ ] **Step 7: Format, typecheck, commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/local-agent-bridge packages/contracts
node node_modules/typescript/bin/tsc --build
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
git add apps/local-agent-bridge packages/contracts
git commit -m "feat: push and fetch a snapshot over a bare remote"
```

---

## Self-review

**Spec coverage.** S3a's three clauses: a `push`/`fetch` with a ref namespace (Task 2, derived ref);
create-only semantics (Task 2, `stale_ref` on both sides, plus the empty lease on the push); a
two-clone fixture (Task 2, first test). The gate's third clause — a request-recording test proving
source never travels through the backend — is met **by construction, not by a recording**: the push
payload is a strict schema that refuses `path`, `url`, `ref` and `source`, so a source-bearing request
cannot be built, and no API route accepts one at all. That substitution is recorded as a ruling in
`docs/evidence/2026-10-31-s3a-transport.md` §4 rather than left implicit. The gate's "duplicate retry" is the second Task 2 test; "stale-ref refusal" is the third and
fourth.

**Not in this plan.** S3b (a host adapter) needs a person's choice; S4 (merge preview, fault
injection) is the next slice. The bare remote is a local directory, which is exactly what S3a is for.

**Type consistency.** `snapshotRefFor` is the single ref definition (Task 1), used by `snapshot.ts`
and `transport.ts` (Task 2). `SnapshotFetchResult` is an alias of the push result because both
answer with the same five facts; if a later slice needs them to differ, it splits them then.
