# I1 — the front door on the wire: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a person in a browser signs in, creates a workspace, invites a teammate, and the invited
person accepts — against the live API, with every cross-process shape owned by `packages/contracts` —
and a second person's dashboard receives the workspace activity frame by frame over a streaming path
that no longer buffers.

**Architecture:** `design/studio` (React SPA) talks only to `apps/bff` (same origin, httpOnly session
cookies, CSRF double submit); the bff talks to `apps/api` with a bearer token it holds and the page
never sees. `packages/contracts` declares each wire shape once: `apps/api` parses an incoming body with
it and `.parse`s every response body it sends, and `design/studio` imports the same types. The one new
bff behaviour is a streaming branch for the workspace event channel: the bff mints the realtime ticket
server-side (only a bearer holder can) and pipes the upstream frame stream straight to the socket.

**Tech Stack:** `node:http` + zod `4.6.7` (`packages/contracts`, `apps/api`, `apps/bff`), `node --test`
for all three; Vite 8 + React 19.3.1 + vitest 5 (`design/studio`, outside the pnpm workspace, installs
with npm).

**Spec:** `docs/superpowers/specs/2026-10-31-web-front-door-design.md`. Read §1 (the scope decision),
§3 A/B/C (the route table), §4 (the four states a page must handle), §5 (sessions and cookies).

**Where this plan departs from the spec, and why it is allowed to.** Spec §2 decided the front door
would be *server-rendered HTML in `apps/web`, hand-written, no bundle*. What was built instead — and is
already merged, already signed in for real, and already proxies `/bff/api/*` — is `design/studio` (a
React SPA) served through `apps/web`'s Vite alias with `apps/bff` as the gateway. The plan does not
re-litigate that: §2 and §6 of the spec are superseded by the tree, and this plan argues from §1, §3,
§4 and §5, which are about *scope and page behaviour* and survive the change of renderer untouched. The
test runner for studio pages is therefore vitest (the one documented exception, `AGENTS.md` §5.2), not
`node --test`.

## Global Constraints

- `AGENTS.md` §5.3: repository source, prompts, transcripts and provider credentials never reach a log
  or an error response. **Never echo a rejected value** — a path, a token or an invite code a client
  typed must not appear in a message, a log line or a response body.
- `AGENTS.md` §5.3: every write endpoint and realtime channel is authenticated, workspace-scoped and
  authorized. A browser gets no new authority: the bff adds no rule of its own beyond CSRF and the
  cookie it alone can read.
- `AGENTS.md` §5.2: one rule, one implementation. Biome is the only linter; `node --test` is the only
  runner **except** `design/studio`, which runs vitest and stays excluded from the root Biome config
  (`"!design/studio"` — lifting it costs 148 diagnostics across 11 files).
- `AGENTS.md` §5.2: every dependency is pinned exactly — no `^`, no `~`. `design/studio` is not in
  `pnpm-workspace.yaml` and installs with npm; do not add it to the workspace.
- Do not add CORS or cookie issuance to `apps/api` (`AGENTS.md` §7, spec §2 constraint 2 — the api tree
  is the backend lane's, and the browser reaches it through the bff precisely so it stays un-exposed).
- `design/studio` keeps its own `tsconfig.json` (`moduleResolution: "bundler"`,
  `allowImportingTsExtensions: true`). Any import of workspace source needs a Vite alias **and** a
  matching `paths` entry, because studio typechecks with `tsc --noEmit`.
- Spec §4 is binding on every page: sign-up answers `201 {registered:true}` for a taken address and the
  page must not invent "that email is already registered"; sign-in collapses unknown address, wrong
  password, unverified and locked into one `401` sentence; `429` gets a state that does not say "your
  account is locked"; `POST /v1/invitations/preview` **requires a session**, so a logged-out invitee
  cannot be shown the workspace name.
- `pnpm format:check` over the CRLF working tree reports the whole repository (`AGENTS.md` §6.3). Format
  only files you write, and run `pnpm lint` (`biome check --formatter-enabled=false .`) as the gate.
- Every measured number in the bundle names the platform, the Node version, and whether
  `DATABASE_URL` was set.

**Reference for every task:** the route map, the bff's auth sequence, and the studio fixture inventory
are written up in `.superpowers/sdd/2026-11-03-b2-bridge-on-windows/{api-routes,auth-realtime,studio-fixtures}.md`.
Read the one for your task before you start; they are measured, not guessed.

---

### Task 1: contracts owns the invitation wire

**Files:**
- Create: `packages/contracts/src/invitations.ts`
- Modify: `packages/contracts/src/index.ts` (the export block)
- Modify: `packages/contracts/test/index.test.ts` (the export-name list)
- Modify: `apps/api/src/server.ts:865-876` (`parseTokenBody`), `:881-910` (`parseCreateInvitation`),
  `:1362-1368` (`createdBody`), `:1377-1396` (`invitationSummary`), and the five invitation routes at
  `:5358` (create), `:5422` (list), `:5448` (revoke), `:5495` (regenerate), `:5548` (preview), `:5586` (accept)
- Test: `packages/contracts/test/invitations.test.ts`
- Test: `apps/api/test/invitation-routes.test.ts` (exists — extend it, do not rewrite it)

**Interfaces:**
- Consumes: `workspaceRoleSchema` from `packages/contracts/src/schemas.ts:12`,
  `isoTimestampSchema` from the same file, and the id brands in `packages/contracts/src/ids.ts`
  (`invitationIdSchema`, `workspaceIdSchema`, `userIdSchema` — check the names there before using them).
- Produces: `invitationCreatePayloadSchema`, `invitationTokenPayloadSchema`,
  `invitationCreatedResultSchema`, `invitationSummarySchema`, `invitationListResultSchema`,
  `invitationPreviewResultSchema`, `invitationAcceptResultSchema`, and the matching
  `Invitation*` types, exported from `@codehaven/contracts`. Tasks 2, 3 and 4 import these.

- [ ] **Step 1: write the failing contract test**

Create `packages/contracts/test/invitations.test.ts`. The shape rules that matter are the ones the hand
parser got by hand today: `expiresAt` required, `role` defaulting to `viewer`, `maxUses` defaulting to
`1`, an unknown key refused, and a token that is an empty or over-long string refused.

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  invitationAcceptResultSchema,
  invitationCreatePayloadSchema,
  invitationListResultSchema,
  invitationPreviewResultSchema,
  invitationTokenPayloadSchema,
} from "../src/invitations.ts";

test("a create body defaults the role and the use count, and refuses an unknown key", () => {
  const parsed = invitationCreatePayloadSchema.safeParse({
    expiresAt: "2026-12-01T00:00:00.000Z",
  });
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.success ? parsed.data : null, {
    role: "viewer",
    maxUses: 1,
    expiresAt: "2026-12-01T00:00:00.000Z",
  });
  assert.equal(
    invitationCreatePayloadSchema.safeParse({ expiresAt: "2026-12-01T00:00:00.000Z", email: "a@b.c" })
      .success,
    false,
  );
});

test("a token body is one non-empty string, and nothing else", () => {
  assert.equal(invitationTokenPayloadSchema.safeParse({ token: "" }).success, false);
  assert.equal(invitationTokenPayloadSchema.safeParse({ token: "x".repeat(513) }).success, false);
  assert.equal(invitationTokenPayloadSchema.safeParse({ token: "t", workspaceId: "w" }).success, false);
});

test("the preview result carries the workspace name and no spendable token", () => {
  const parsed = invitationPreviewResultSchema.safeParse({
    workspaceName: "CodeHaven",
    role: "editor",
    expiresAt: "2026-12-01T00:00:00.000Z",
  });
  assert.equal(parsed.success, true);
});

test("the accept result is a workspace and a role", () => {
  assert.equal(
    invitationAcceptResultSchema.safeParse({ workspaceId: "00000000-0000-4000-8000-000000000000", role: "viewer" })
      .success,
    true,
  );
});

test("a list result refuses an invitation that leaks the token hash", () => {
  assert.equal(
    invitationListResultSchema.safeParse({
      invitations: [
        {
          invitationId: "00000000-0000-4000-8000-000000000001",
          createdBy: "00000000-0000-4000-8000-000000000002",
          role: "viewer",
          expiresAt: "2026-12-01T00:00:00.000Z",
          maxUses: 1,
          useCount: 0,
          tokenHash: "leaked",
        },
      ],
    }).success,
    false,
  );
});
```

- [ ] **Step 2: run it and watch it fail**

Run: `node --test packages/contracts/test/invitations.test.ts`
Expected: `Cannot find module .../src/invitations.ts`.

- [ ] **Step 3: write the module**

Create `packages/contracts/src/invitations.ts`. `strictObject` is the house rule (a body with a key the
contract does not name is a contract error, not an extra field to ignore) and the max-length on `token`
is the value `parseTokenBody` uses today (`server.ts:872`) — carry it verbatim, do not invent a new one.

```ts
import { z } from "zod";
import { invitationIdSchema, userIdSchema, workspaceIdSchema } from "./ids.ts";
import { isoTimestampSchema, workspaceRoleSchema } from "./schemas.ts";

/** The longest token the API will read, taken from `parseTokenBody` in apps/api. */
const TOKEN_MAX = 512;

/** `POST /v1/invitations` body. `role` is the least privilege, `maxUses` single use. */
export const invitationCreatePayloadSchema = z.strictObject({
  role: workspaceRoleSchema.default("viewer"),
  expiresAt: isoTimestampSchema,
  maxUses: z.number().int().min(1).max(100).default(1),
});

/** The one-field body `revoke`, `regenerate`, `preview` and `accept` all read. */
export const invitationTokenPayloadSchema = z.strictObject({
  token: z.string().min(1).max(TOKEN_MAX),
});

/**
 * The create answer — the only response that carries a `token`, because it is the
 * only moment the plaintext exists. A list must never include it (see
 * `invitationSummarySchema`), and no log line may print it (`AGENTS.md` §5.3).
 */
export const invitationCreatedResultSchema = z.strictObject({
  invitationId: invitationIdSchema,
  token: z.string().min(1).max(TOKEN_MAX),
  role: workspaceRoleSchema,
  expiresAt: isoTimestampSchema,
  maxUses: z.number().int().min(1),
});

/**
 * The list projection. `tokenHash` is absent by contract: a hash of a spendable
 * value is spendable by replay, so the list describes invitations without the
 * field that could use one.
 */
export const invitationSummarySchema = z.strictObject({
  invitationId: invitationIdSchema,
  createdBy: userIdSchema,
  role: workspaceRoleSchema,
  expiresAt: isoTimestampSchema,
  maxUses: z.number().int().min(1),
  useCount: z.number().int().min(0),
  revokedAt: isoTimestampSchema.optional(),
  acceptedAt: isoTimestampSchema.optional(),
});

export const invitationListResultSchema = z.strictObject({
  invitations: z.array(invitationSummarySchema).max(100),
});

/** What a signed-in invitee is allowed to see before accepting. */
export const invitationPreviewResultSchema = z.strictObject({
  workspaceName: z.string().min(1).max(120),
  role: workspaceRoleSchema,
  expiresAt: isoTimestampSchema,
});

/** The accept answer: which workspace the caller is now in, as which role. */
export const invitationAcceptResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  role: workspaceRoleSchema,
});

export type InvitationCreatePayload = z.infer<typeof invitationCreatePayloadSchema>;
export type InvitationTokenPayload = z.infer<typeof invitationTokenPayloadSchema>;
export type InvitationCreatedResult = z.infer<typeof invitationCreatedResultSchema>;
export type InvitationSummary = z.infer<typeof invitationSummarySchema>;
export type InvitationListResult = z.infer<typeof invitationListResultSchema>;
export type InvitationPreviewResult = z.infer<typeof invitationPreviewResultSchema>;
export type InvitationAcceptResult = z.infer<typeof invitationAcceptResultSchema>;
```

Before finishing this step, check two things against the tree rather than assuming them: (a) the exact
names of the id schemas in `packages/contracts/src/ids.ts` — if the file has no `invitationIdSchema`, add
one beside its siblings rather than falling back to `z.string()`; (b) the actual preview shape the
service returns at `server.ts:5580` (`sendJson(response, 200, preview)`) — read
`packages/collaboration-domain`'s or `apps/api`'s `invitations.preview` and match the schema to it. If
preview returns more fields than the three above, the contract gains them; if it returns fewer, the
contract is what the route must be narrowed to. **The service is the truth, the schema is the claim.**

- [ ] **Step 4: run it and watch it pass**

Run: `node --test packages/contracts/test/invitations.test.ts`
Expected: 5 pass, 0 fail.

- [ ] **Step 5: export it, and update the export-name test**

Add to `packages/contracts/src/index.ts` beside the other `export * from` lines, and add the new names
to the list `packages/contracts/test/index.test.ts` asserts. If that test asserts an exact set, extend
the set; do not weaken it to a subset check.

Run: `node --test packages/contracts/test/index.test.ts`
Expected: pass.

- [ ] **Step 6: route the API through the contract**

In `apps/api/src/server.ts`: replace the bodies of `parseTokenBody` (`:865`) and
`parseCreateInvitation` (`:881`) with schema `safeParse` calls that keep their current signature
(`(value: unknown) => … | undefined`), so no caller changes and the hand-written key-rejection at
`:891-893` becomes the schema's `strictObject`. Where `createdBody` and `invitationSummary` build a
response, keep the builders and `.parse` the object they return on the way out at the four send sites
(`:5418`, `:5444`, `:5470`-ish, `:5517`-ish, `:5551`) — the pattern already used for notifications at
`:5028` and snapshots at `:4410`. Do **not** let a `.parse` failure answer the browser a zod message:
wrap it as the `internal_error` the other parsed routes use, naming no field.

- [ ] **Step 7: add the route-level test that proves the seam is live**

Extend `apps/api/test/invitation-routes.test.ts` with one case: a create body carrying a key the
contract does not name is refused with the same `invalid_request` the old hand parser gave, and a
`maxUses: 0` is refused. Assert the *status and code*, never the message text, and assert that no
response body contains the string `tokenHash`.

- [ ] **Step 8: run the gates**

```bash
node --test packages/contracts/test/invitations.test.ts packages/contracts/test/index.test.ts
node --test "apps/api/test/invitation-routes.test.ts" "apps/api/test/invitations.test.ts"
pnpm typecheck && pnpm lint
```

Expected: all pass, exit 0. Record the counts with platform and Node version.

- [ ] **Step 9: commit**

```bash
git add packages/contracts/src/invitations.ts packages/contracts/src/index.ts \
  packages/contracts/test/invitations.test.ts packages/contracts/test/index.test.ts \
  apps/api/src/server.ts apps/api/test/invitation-routes.test.ts
git commit -m "feat(contracts): the invitation wire has one owner, and the API answers to it"
```

---

### Task 2: studio reads the contract instead of restating it

**Files:**
- Modify: `design/studio/package.json` (add `zod` to `dependencies`, pinned `4.6.7`)
- Modify: `design/studio/vite.config.ts` (the alias block — there is none today; create one)
- Modify: `design/studio/tsconfig.json` (`paths`)
- Create: `design/studio/src/lib/invitations.ts`
- Test: `design/studio/test/lib/invitations.test.ts`

**Interfaces:**
- Consumes: `@codehaven/contracts` source (aliased, not installed) and `request` / `send` / `failure`
  from `design/studio/src/lib/http.ts`.
- Produces: `createInvitation(role: WorkspaceRole, expiresAt: string, maxUses: number)`,
  `listInvitations()`, `revokeInvitation(token: string)`, `regenerateInvitation(token: string)`,
  `previewInvitation(token: string)`, `acceptInvitation(token: string)` — each returning the contract
  type, on the `/bff/api/invitations*` paths. Task 3 and Task 4 call these.

- [ ] **Step 1: write the failing wire test**

`design/studio/test/lib/invitations.test.ts`, following `test/lib/api.test.ts`'s `stubFetch` and
`withCsrfCookie` helpers exactly (reuse them; if they are not exported from a shared file, extract them
into `test/lib/harness.ts` and update `api.test.ts`'s import in this same commit — that is a move, not a
duplicate).

```ts
test("create posts to the bff path, never to the API origin", async () => {
  const calls = stubFetch(() => ({ status: 201, body: { invitationId: ID, token: TOK, role: "viewer", expiresAt: FUTURE, maxUses: 1 } }));
  await createInvitation("editor", FUTURE, 3);
  expect(calls[0].url).toBe("/bff/api/invitations");
  expect(calls[0].method).toBe("POST");
  expect(calls[0].headers["x-csrf-token"]).toBe("csrf-token-value");
  expect(JSON.parse(calls[0].body!)).toEqual({ role: "editor", expiresAt: FUTURE, maxUses: 3 });
});

test("preview and accept carry the token in the body, not the URL", async () => {
  // A URL is a logged place. `AGENTS.md` §5.3: a value that spends an invitation
  // goes in a body, and this test is the only thing that keeps it there.
  const calls = stubFetch(() => ({
    status: 200,
    body: { workspaceName: "CodeHaven", role: "editor", expiresAt: FUTURE },
  }));
  await previewInvitation(TOK);
  expect(calls[0].url).toBe("/bff/api/invitations/preview");
  expect(calls[0].url).not.toContain(TOK);
  expect(JSON.parse(calls[0].body!)).toEqual({ token: TOK });
});

test("a 429 on accept surfaces the rate-limit code, not a generic failure", async () => {
  stubFetch(() => ({ status: 429, body: { code: "rate_limited", message: "too many attempts" } }));
  await expect(acceptInvitation(TOK)).rejects.toMatchObject({
    status: 429,
    code: "rate_limited",
    message: "Too many attempts. Wait a moment and try again.",
  });
});

test("a response the contract does not name is an error, not undefined", async () => {
  // The point of parsing on the way in: a server that adds or drops a field fails
  // here, at the seam, instead of three files away inside a page.
  stubFetch(() => ({ status: 200, body: { invitations: [{ invitationId: ID }] } }));
  await expect(listInvitations()).rejects.toThrow();
});
```

- [ ] **Step 2: run it and watch it fail**

Run: `npm --prefix design/studio run test -- invitations`
Expected: cannot resolve `./invitations.ts` (and, once it exists, cannot resolve `@codehaven/contracts`
until Step 3 lands).

- [ ] **Step 3: make the contract reachable from studio without joining the workspace**

`design/studio` installs with npm and is not in `pnpm-workspace.yaml`, so the seam is two aliases and one
pinned dependency. `packages/contracts/package.json` already exports TS source (`".": "./src/index.ts"`),
so no build step is involved.

`design/studio/vite.config.ts`:

```ts
resolve: {
  alias: {
    "@codehaven/contracts": new URL("../../packages/contracts/src/index.ts", import.meta.url).pathname,
  },
},
```

On Windows `URL#pathname` yields `/C:/Users/…` — Vite accepts it, but prefer
`fileURLToPath(new URL(...))` from `node:url` so the same config works on CI's Linux runner.

`design/studio/tsconfig.json` `compilerOptions`:

```jsonc
"baseUrl": ".",
"paths": { "@codehaven/contracts": ["../../packages/contracts/src/index.ts"] },
```

`design/studio/package.json` `dependencies`: add `"zod": "4.6.7"` — exactly the version
`packages/contracts/package.json:14` pins, no range — then run `npm install` in `design/studio` and
commit the lockfile change with the rest of this task's files. (`npm --prefix design/studio install`
from the repo root.)

- [ ] **Step 4: write the module**

`design/studio/src/lib/invitations.ts`. Note that the invitation family is **not** workspace-scoped by
path — the API keys it on the caller's currently selected workspace (`server.ts:5398`) — so there is no
`workspaceId` argument anywhere here, and `resolveWorkspace()` from `lib/api.ts` must have run before
these are called. Say that in the module's header comment, because it is the one thing a page author
will get wrong.

```ts
import { expect, test } from "vitest";
import {
  invitationAcceptResultSchema,
  invitationCreatedResultSchema,
  invitationListResultSchema,
  invitationPreviewResultSchema,
  type InvitationAcceptResult,
  type InvitationCreatedResult,
  type InvitationListResult,
  type InvitationPreviewResult,
  type WorkspaceRole,
} from "@codehaven/contracts";
import { failure, request, send, SHARED_MESSAGES } from "./http.ts";

const MESSAGES = { ...SHARED_MESSAGES, not_found: "That invitation no longer exists.",
  forbidden: "That invitation is no longer usable.",
  rate_limited: "Too many attempts. Wait a moment and try again." } as const;

/**
 * The body is parsed on the way in, so a server that answers something the
 * contract does not name is an error here rather than `undefined` three files
 * away. The claim is the same one `apps/api` now makes on the way out.
 */
const parseWith = <S extends { parse: (value: unknown) => unknown }>(schema: S, value: unknown) =>
  schema.parse(value) as ReturnType<S["parse"]>;
```

Implement each function as `send("/bff/api/invitations", "POST", {...})` → `response.json()` →
`parseWith(schema, json)`, and every non-ok response through `failure(response, MESSAGES)` — the exact
pattern `lib/api.ts` uses. `previewInvitation` and `acceptInvitation` post `{ token }`.

- [ ] **Step 5: run the test and watch it pass**

Run: `npm --prefix design/studio run test -- invitations` and `npm --prefix design/studio run typecheck`
Expected: all pass; `tsc --noEmit` exits 0.

- [ ] **Step 6: commit**

```bash
git add design/studio/package.json design/studio/package-lock.json design/studio/vite.config.ts \
  design/studio/tsconfig.json design/studio/src/lib/invitations.ts design/studio/test/lib/
git commit -m "feat(studio): the front door imports the wire shapes instead of restating them"
```

---

### Task 3: the invitations page is live

**Files:**
- Modify: `design/studio/src/pages/settings/Invitations.tsx` (179 lines; `INVITES` at `:15`)
- Test: `design/studio/test/pages/settings-invitations.test.tsx` (create if the suite has no file for it)

**Interfaces:**
- Consumes: Task 2's `createInvitation` / `listInvitations` / `revokeInvitation` /
  `regenerateInvitation`, and `resolveWorkspace` from `lib/api.ts`.
- Produces: nothing downstream. The page renders from state, and the states are the deliverable.

- [ ] **Step 1: write the failing page test**

The claims a page test can make that a wire test cannot: which words appear in which state.

```tsx
it("shows the empty state with a way to populate it, not a table with no rows", async () => {
  stubBff({ "/bff/api/invitations": { status: 200, body: { invitations: [] } } });
  render(<Invitations />);
  expect(await screen.findByText(/no invitations/i)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /create invitation/i })).toBeEnabled();
});

it("paints the token exactly once, and says so", async () => { /* a freshly created row exposes the link */ });

it("renders the offline sentence when the fetch throws", async () => { ... });

it("does not claim the address is taken when the API refused for another reason", async () => {
  // Spec §4: a refusal's wording is the API's, and the API's is deliberately vague.
});
```

- [ ] **Step 2: run it and watch it fail** — `npm --prefix design/studio run test -- settings-invitations`
expects failures naming `INVITES` as the source of rows.

- [ ] **Step 3: replace the fixture with the call, and add the four states**

Delete the module-level `INVITES` const. The component holds
`useState<readonly InvitationSummary[] | null>(null)` (`null` is "loading", an empty array is "empty"),
an `error: string | null`, and a `create` / `revoke` / `regenerate` handler that calls Task 2's
functions, then re-reads. Keep every line of markup; only the source of the rows changes. The `token`
from `createInvitation` is shown in the row it belongs to and never stored in state longer than that
row's lifetime — say so in a comment at the `useState`, because the next reader will be tempted to keep
a list of them.

- [ ] **Step 4: run the test and watch it pass** (vitest for this file, plus
`npm --prefix design/studio run typecheck`).

- [ ] **Step 5: commit** — `git commit -m "feat(studio): the invitations page runs on the live API"`.

---

### Task 4: an invitation link actually admits someone

**Files:**
- Modify: `design/studio/src/pages/Invite.tsx` (42 lines) and `InviteAccept.tsx` (65 lines)
- Modify: `design/studio/src/lib/session.ts` — carry a pending invite token across sign-in
- Test: `design/studio/test/pages/invite.test.tsx`

**Interfaces:**
- Consumes: Task 2's `previewInvitation` / `acceptInvitation`; `redirectToSignIn`-style navigation
  already in `session.ts:172`.
- Produces: `pendingInviteToken(): string | null` and `rememberPendingInvite(token): void` — one
  `sessionStorage` key, named in the code, and the only place the token is held client-side.

- [ ] **Step 1: write the failing test** — the four cases, in this order: logged out with a token
(`GET /invite/:token`) shows the honest sentence that does **not** name the workspace, because preview
requires a session (spec §4) and the token is remembered; signed in with a remembered token shows the
workspace name and role from `previewInvitation`; accept on success navigates to the workspace;
accept on a spent token shows `INVITATION_UNUSABLE`'s client sentence and nothing about why.

- [ ] **Step 2: run it, watch it fail.**
- [ ] **Step 3: implement** — `Invite.tsx` reads `:token` from the router, calls
`rememberPendingInvite`, and either previews or redirects to sign-in. `InviteAccept.tsx` calls
`acceptInvitation(token)` then `resolveWorkspace()` and navigates on the resolved workspace id, and
clears the stored token in a `finally` (a token that survives a failed accept is a half state).
- [ ] **Step 4: run it, watch it pass** — vitest + `typecheck`.
- [ ] **Step 5: commit** — `git commit -m "feat(studio): an invite link signs the invitee in and admits them"`.

---

### Task 5: the gateway can carry a stream

**Files:**
- Modify: `apps/bff/src/server.ts` (the `proxy` function at `:240-316` and the dispatch at `:322-332`)
- Modify: `apps/bff/src/main.ts` only if a new env name is needed for the API origin of the ticket — it
  is not; `config.apiOrigin` already exists.
- Test: `apps/bff/test/stream.test.ts`

**Interfaces:**
- Consumes: `POST /v1/realtime/ticket` (bearer; `server.ts:3890` in the API) and
  `GET /v1/workspaces/:id/events` (`Authorization: Bearer <ticket>`, `server.ts:5292`; the `?ticket=`
  query form is **not** used here — a URL is a logged place, `AGENTS.md` §5.3).
- Produces: `GET /bff/api/workspaces/:id/events` answered as `text/event-stream`, framed bytes passed
  through unbuffered, cancelled upstream when the browser hangs up. Task 6 consumes it with
  `EventSource`.

- [ ] **Step 1: write the failing test**

`apps/bff/test/stream.test.ts`, using the same handler-construction harness as
`apps/bff/test/server.test.ts:79-104` (`BffConfig` + an injected `apiFetch`). Four assertions, each of
which the current code fails:

```ts
test("the event channel streams: the first frame reaches the client before the upstream ends", async () => {
  // A fake upstream whose body is a ReadableStream that writes frame 1, then waits on a
  // deferred, then writes frame 2 and closes. If the proxy buffers (`await res.text()`),
  // nothing arrives until the close — which is the whole defect this task removes.
  const first = await readOneChunk(response);
  assert.match(first, /^event: activity/m);
  releaseTheDeferred();
});

test("the ticket is minted with the bearer and never appears in a URL", async () => {
  assert.equal(calls[0].url, "http://api.test/v1/realtime/ticket");
  assert.equal(calls[0].method, "POST");
  assert.match(calls[0].headers.authorization, /^Bearer at_/);
  assert.ok(!streamCall.url.includes("ticket="), "a URL is a logged place");
});

test("a browser that hangs up cancels the upstream", async () => {
  request.destroy();
  await settled;
  assert.equal(upstreamCancelled, true);
});

test("a session with no workspace is refused before a ticket is minted", async () => {
  // 403, and `calls.length === 0` — the mint would fail anyway, and a refusal that
  // spends a round trip to discover what it already knows is a second rule.
});
```

- [ ] **Step 2: run it and watch it fail** — `node --test apps/bff/test/stream.test.ts`; expect the first
test to hang or deliver nothing until close, which is the proof the buffer is real.

- [ ] **Step 3: write the branch**

In `createBffHandler`, before the `/bff/api/` prefix dispatch, match the stream path and hand it to a
`sse` function. The pieces are stdlib and the existing helpers: `Readable.fromWeb` (node:stream) to
pipe a WHATWG body into the Node response, `parseCookies` + `refreshFromCookie` for the token,
`doFetch` for both upstream calls.

```ts
const EVENT_STREAM = /^\/bff\/api\/workspaces\/([^/]+)\/events$/;

const sse = async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> => {
  const workspaceId = decodeURIComponent(url.pathname.match(EVENT_STREAM)?.[1] ?? "");
  // The path's workspace must be the session's, and the API re-checks both — this
  // refusal exists so a user-scoped session gets one clear 403 here instead of a
  // minted-ticket error two hops away. It is not a substitute for the API's check.
  const cookies = parseCookies(request.headers.cookie);
  let accessToken = cookies[names.access];
  let rotated: readonly string[] = [];
  if (accessToken === undefined) {
    const refreshed = await refreshFromCookie(cookies[names.refresh]);
    accessToken = refreshed.session?.accessToken;
    rotated = refreshed.rotated;
  }
  if (accessToken === undefined) {
    sendJson(response, 401, { code: "no_session" }, rotated);
    return;
  }
  const minted = await doFetch(new URL("/v1/realtime/ticket", config.apiOrigin), {
    method: "POST",
    headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
  }).catch(() => null);
  if (minted === null) { sendJson(response, 502, { code: "api_unreachable", message: "the API could not be reached" }, rotated); return; }
  if (!minted.ok) { response.writeHead(minted.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...(rotated.length > 0 ? { "set-cookie": [...rotated] } : {}) }); response.end(await minted.text()); return; }
  const { ticket } = (await minted.json()) as { ticket?: unknown };
  if (typeof ticket !== "string" || ticket === "") {
    // A ticket-shaped something is the only thing this route can do with the answer,
    // and the message names no part of it.
    sendJson(response, 502, { code: "ticket_unavailable", message: "the server could not open the live channel" }, rotated);
    return;
  }
  const target = new URL(
    `/v1/workspaces/${encodeURIComponent(workspaceId)}/events${url.search}`,
    config.apiOrigin,
  );
  const upstream = await doFetch(target, {
    method: "GET",
    headers: { accept: "text/event-stream", authorization: `Bearer ${ticket}` },
  }).catch(() => null);
  if (upstream === null || !upstream.ok || upstream.body === null) {
    sendJson(response, upstream === null ? 502 : upstream.status,
      { code: "stream_unavailable", message: "the live channel could not be opened" }, rotated);
    return;
  }
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
    ...(rotated.length > 0 ? { "set-cookie": [...rotated] } : {}),
  });
  // Flush the headers now: a browser that has opened EventSource should see `ready`
  // before the first activity frame, not when something happens to fill a buffer.
  response.flushHeaders?.();
  const source = Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream);
  source.pipe(response);
  const hangUp = () => { void upstream.body?.cancel().catch(() => undefined); source.destroy(); };
  request.on("close", hangUp);
  response.on("finish", () => request.off("close", hangUp));
};
```

Add `import { Readable } from "node:stream";` at the top. Then in the dispatcher, ahead of the prefix
`if`:

```ts
if (request.method === "GET" && EVENT_STREAM.test(url.pathname)) {
  await sse(request, response, url);
  return;
}
```

- [ ] **Step 4: run the test and watch it pass** — `node --test apps/bff/test/stream.test.ts`, then the
whole bff directory: `node --test "apps/bff/test/**/*.test.ts"`.

- [ ] **Step 5: prove it end to end against the real API**

`tests/integration/bff/stream.test.ts` (new): start the API with `CODEHAVEN_REALTIME_SECRET` set
(`apps/api/src/main.ts:115-121` — an absent secret makes the ticket route answer `unsupported`, so a
test that skips it proves nothing), sign in over HTTP, take the cookies to the bff handler, open the
event channel, append a lane event through the API, and assert the frame arrives. Requires
`DATABASE_URL`; skip with a named reason without it — the reason string must say `DATABASE_URL is not
set`, not "no Postgres available" alone, so a Windows reader knows it is running the same suite.

- [ ] **Step 6: run the gates and commit**

```bash
node --test "apps/bff/test/**/*.test.ts" && node --test "tests/integration/bff/**/*.test.ts"
pnpm typecheck && pnpm lint
git add apps/bff/src/server.ts apps/bff/test/stream.test.ts tests/integration/bff/stream.test.ts
git commit -m "feat(bff): the gateway carries the live channel instead of buffering it"
```

---

### Task 6: the dashboard breathes

**Files:**
- Modify: `design/studio/src/lib/activity-stream.ts` (create)
- Modify: `design/studio/src/pages/Dashboard.tsx` and `pages/dashboard/ActivityFeed.tsx` (the fixture
  `DEFAULT_DASHBOARD` in `pages/dashboard/data.ts` stays as the *empty* shape, not the content)
- Test: `design/studio/test/lib/activity-stream.test.ts`

**Interfaces:**
- Consumes: Task 5's `GET /bff/api/workspaces/:id/events` (same-origin, cookie-carried, so
  `EventSource` works — the ticket never crosses the browser's hands).
- Produces: `openActivityStream(workspaceId, { onFrame, onState })` returning a `close()` function,
  with the reconnect states the spec's §4 list needs: `connecting`, `open`, `retrying`, `revoked`.

- [ ] **Step 1: write the failing test** — with a stubbed `EventSource`: a frame's `id` becomes the
`Last-Event-ID` on reconnect (the API resumes from it, `server.ts:5330`); an `event: retry` sets the
state without closing; `event: revoked` stops reconnecting and reports `revoked` — because a revoked
ticket means the session lost the workspace, and hammering it is wrong; a connection error schedules a
reconnect with backoff and no fixed `sleep` in the test (assert the timer through the stub).

- [ ] **Step 2: run it, watch it fail. Step 3: implement** `activity-stream.ts` on `EventSource` (the
transport the browser is for; the extension's Node `fetch`-reader in
`apps/desktop-extension/src/session/lane-stream.ts` is the other transport and is **not** imported
here — if its frame parsing is needed, port the two pure functions and say which).
- [ ] **Step 4: wire the dashboard** — one `useEffect` that opens the stream for the resolved workspace
and prepends frames to the feed; the page's existing markup unchanged; a visible "reconnecting" line so
the state is not silent.
- [ ] **Step 5: run the tests and `typecheck`; commit** — `git commit -m "feat(studio): the dashboard feed is live"`.

---

### Task 7: the loop, and what it does not prove

**Files:**
- Create: `tests/integration/front-door/invitation-loop.test.ts`
- Create: `docs/evidence/2026-11-05-i1-front-door-on-the-wire.md`
- Modify: `nextsteps.md`, `progress.md` (a new §6.53, never an edit to §6's history), `AGENTS.md` §3/§4
  only where they now state a false current fact

**Interfaces:** Consumes everything above. Produces the gate.

- [ ] **Step 1: write the loop test** — against `DATABASE_URL` and the embedded Postgres
(`pnpm db:up`, `127.0.0.1:55432`): register A → verify A (the file/recorder mail port's code) → sign in A
→ create workspace → invite (contract-parsed create) → register B → verify B → sign in B → preview →
accept → assert B's `/v1/me` carries the workspace and role → assert B cannot read A's memory or lane
rows (RLS, the property the api suite already owns — one line here, not a re-proving) → open the event
channel as B, append a lane event as A, assert B's stream received it.

- [ ] **Step 2: run it** — `node --test "tests/integration/front-door/**/*.test.ts"` with and without
`DATABASE_URL`; both numbers recorded with platform, Node version and the env.

- [ ] **Step 3: run the whole gate twice** — `pnpm typecheck && pnpm lint && pnpm test &&
pnpm test:integration`, plus `npm --prefix design/studio run test` and `… run typecheck` (studio is in
no CI step, `studio-fixtures.md` §7, so a local run is the only check it gets — state that in the
bundle rather than implying CI covers it).

- [ ] **Step 4: write the bundle** in the house form: the commands, what each printed, and **what it does
not prove**. At minimum the not-proved list is: no person watched any of this in a browser (E.3 stays
open — a vitest render is not a person); the stream was proven frame-by-frame against a handler in a
process, not against a deployed origin behind a proxy that might buffer; no Codex or Claude call; no
real mail delivery (whatever port the loop used is named); the other four fixture-only pages
(`/account/devices`, `/settings/audit`, `/memory-queue`, `/incoming-changes`, and the rest of
`CollaborativeWorkspace`) still paint constants, listed with the count measured by
`grep -rn "^const [A-Z_]* = \[" design/studio/src/pages | wc -l`, and the backend routes they need do
not exist yet.

- [ ] **Step 5: commit** — `git commit -m "docs(evidence): the front door reaches the product, and what that does not prove"`.

---

## Right-sizing note for the executor

Tasks 1, 5 and 7 are load-bearing and independent of each other's *files*; Tasks 2→3→4 and 5→6 are
strictly ordered. The plan is one increment: it ends with a browser that can sign up, invite and be
admitted, and a live channel that streams. The five pages still on fixtures, the four missing backend
read routes (`GET .../audit`, devices list/revoke, `GET /v1/workspaces/:id`, lane get-by-id, notification
unread-count), and the `/agents` collaborative-graph surface sketched in `C:/Users/Stanley/Downloads/Project-CodeHaven-ui`
are **the next plan, not this one** — `design/studio` in *that* tree has 49 uncommitted paths and stays
untouched here by the owner's decision (2026-11-04).
