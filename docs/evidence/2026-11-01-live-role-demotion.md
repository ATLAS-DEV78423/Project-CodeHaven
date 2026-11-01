# A demotion takes effect on the next request — evidence

**Date:** 2026-11-01
**Branch:** `cp5.7-lane-manifest`
**Subject:** the defect `progress.md` §8.2 owned by "wave D, before a role-change route exists" —
`authenticate` built the authorization actor's `role` from the **device row snapshot**, so a member
demoted afterwards kept their old permissions until they signed in again
**Source SHA:** the working tree at `05e4aac0` (the tip of `cp5.7-lane-manifest` when the work started)
**Working tree at measurement:** the eight source and test files this change touches, plus `progress.md`,
plus this bundle. The other dirty paths are pre-existing and were **not** touched by this change:
`.qoder/repowiki/**` (regenerated knowledge docs, real content diffs) and ~64 files whose only
difference is CRLF (`git diff --numstat` over them returns `0 0`). No generated doc is part of this
bundle.

## Status: **the read side of the defect is closed, and the write side does not exist yet**

One claim is held by executed tests on this machine, over a real database:

1. **The actor's role is read live, so a demotion applies to the next request.** A member who is
   demoted loses the permissions of the old role on their **next** request, with the **same** access
   token, without a re-sign-in — proven over HTTP against a real PostgreSQL, and the device row is
   asserted to still say the old role throughout.

Two things this bundle does **not** claim:

- **No route changes a role.** Nothing in the tree writes `memberships.role` yet. The live suite writes
  the row with plain SQL — which is what a future role-change route would do, but is not one. This
  bundle closes the READ side of a defect whose WRITE side is still open.
- **The session body is unchanged.** `POST /v1/auth/fixture-session` still reports the role held at the
  moment it issued, and the device row still stores that role. Both are records of what the session was
  bound with; neither is what decides.

## 1. Environment

| Item | Result |
|---|---|
| OS | Windows 11, `MINGW64_NT-10.0-26300`, x86_64 |
| Shell | Git Bash (`MINGW64`), commands run from the repository root unless stated |
| Node | **`v24.18.0`** — note this is **not** the `v22.22.2` baseline in `AGENTS.md` §3; the numbers here are Node 24 numbers |
| `DATABASE_URL` | unset in the shell by default; set explicitly per command for the live runs |
| Database | **PostgreSQL 16.14** on `127.0.0.1:55432`, database `codehaven_test` |
| Role | `codehaven` — `rolsuper` **false**, `rolbypassrls` **false**, `rolcreatedb` true (probed as the cluster superuser, below) |
| Editor / display | none used |

The role matters: a superuser or `BYPASSRLS` connection would satisfy every policy and the RLS
assertions would prove nothing while passing (`progress.md` §8.3, the vacuous-gate failure mode).

```text
$ node -e "…select version()…; select rolname, rolsuper, rolbypassrls, rolcreatedb from pg_roles…"
server: PostgreSQL 16.14
role: {"rolname":"codehaven","rolsuper":false,"rolbypassrls":false,"rolcreatedb":true}
```

Every live suite below really connected: `apps/api/test/**` reports **0 skipped** with `DATABASE_URL`
set, and **96 skipped** without it. A skipped live suite is the failure mode this row exists to rule
out.

## 2. Authority documents

- `AGENTS.md` — §2 ("done" means a gate that was checked), §5.1 (never weaken a failing test), §5.1
  ("do not add a second implementation of a rule that already has one"), §6.2 (the Windows socket
  class).
- `progress.md` §6.14 — the finding this fix completes: "the actor CP2 routes authorize from is built
  out of the device row… a member demoted from editor to viewer would keep creating sessions until they
  signed in again", and the session service's answer — resolve the **live** membership on every call.
- `progress.md` §8.2 — the defect row this bundle closes.
- `packages/collaboration-domain/src/identity/actions.ts` — the action matrix. `member.role.update` is
  **owner-only**; that is what the live test uses, because an owner-only action is one whose refusal
  cannot be confused with a body-validation failure.
- Style template: `docs/evidence/2026-10-31-s6-outbox-drain.md`.

## 3. What changed

| File | Change |
|---|---|
| `apps/api/src/middleware/authenticate.ts` | the actor's role is resolved through `resolveLiveActor` — the **live** membership — instead of the device row's `role` column. An absent or removed membership resolves to `undefined`, which becomes the same `unauthorized` envelope as every other unusable session. A user-scoped device (no workspace yet) keeps its `undefined` projection and continues to fail closed through the matrix's `cross_workspace` denial |
| `apps/api/src/server.ts` | one `authenticateRequest` helper that passes the server's own membership store, so no route can authenticate against a different store than the services authorize with. **23 call sites** changed from `authenticate(request, { tokens })` to `authenticateRequest(request)` |
| `apps/api/src/authorization.ts` | the comment above `resolveLiveActor` said "`authenticate` builds its actor from the device row". That stopped being true, and a comment that describes the past as the present is the rot this repository keeps paying for — so it was rewritten to say why the rule is live, and that the middleware now shares it |
| `apps/api/src/collaboration-sessions.ts` | the same correction, in the service's own doc: it explained the live-membership rule by pointing at the middleware's snapshot behaviour, which no longer exists |
| `apps/api/test/authenticate.test.ts` | the middleware's own suite: a demotion applies to the next request; a device whose membership is gone is unauthorized |
| `apps/api/test/realtime.test.ts` | a removed member is refused at authentication (**401**), and a membership that vanishes between authentication and the mint is still refused by the route itself (**403**) |
| `apps/api/test/workspaces.test.ts` | the route-level regression: a demoted owner loses `POST /v1/workspaces/:id/members` with the same token |
| `apps/api/test/identity-role-demotion-live.test.ts` | **new** — the same claim against a real PostgreSQL, over HTTP, through the real server |

**No second implementation of the rule was written.** `resolveLiveActor`
(`apps/api/src/authorization.ts`) already existed and is what the session, comment, memory and presence
services authorize with (§6.14). The middleware now calls it. A copy of the rule inside `authenticate`
would have been exactly the drift `AGENTS.md` §5.1 names.

## 4. Commands and results

The three build gates, exit codes read **without a pipe**:

```text
node node_modules/typescript/bin/tsc --build                 → build=0
node node_modules/typescript/bin/tsc -p tsconfig.test.json   → test-tsc=0
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
                                                             → Checked 381 files. No fixes applied. biome=0
```

`tsc --build` writes `dist/`, which is ignored and untracked here (`git ls-files | grep -c '/dist/'`
returns 1, the vendored `vscode/test/monaco/dist/core.html`). Measured after the build: no tracked file
became dirty.

Package suites, no database needed:

```text
node --test "packages/contracts/test/**/*.test.ts"            tests 299 · pass 299 · fail 0 · skipped 0
node --test "packages/collaboration-domain/test/**/*.test.ts"  tests 301 · pass 301 · fail 0 · skipped 0
node --test "packages/memory-core/test/**/*.test.ts"           tests  76 · pass  76 · fail 0 · skipped 0
node --test "packages/agent-core/test/**/*.test.ts"            tests  71 · pass  71 · fail 0 · skipped 0
node --test "packages/context-core/test/**/*.test.ts"          tests  44 · pass  44 · fail 0 · skipped 0
node --test "packages/index-core/test/**/*.test.ts"            tests  83 · pass  83 · fail 0 · skipped 0
node --test "packages/db/test/**/*.test.ts"                    tests  53 · pass  48 · fail  0 · skipped 5
```

The API, both ways — the difference is the live suites, and it is the whole point of the section:

```text
DATABASE_URL unset   node --test "apps/api/test/**/*.test.ts"   tests 592 · pass 496 · fail 0 · skipped 96
DATABASE_URL set     node --test "apps/api/test/**/*.test.ts"   tests 594 · pass 594 · fail 0 · skipped  0
                                                                  duration_ms 50667.9656
```

The repository, whole, so the baseline is measured rather than assumed:

```text
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
                                                              tests 2050 · pass 1891 · fail 54 · skipped 105
                                                              exit 1
node --test "tests/integration/**/*.test.ts"                     tests   62 · pass   48 · fail 14 · skipped  0
                                                              exit 1
```

**All 54 unit failures and all 14 integration failures are the documented Windows class, and none of
them is in `apps/api`.** Grouped by the file each failure came from:

```text
apps/local-agent-bridge   37
apps/desktop-extension    17
tests/integration/bridge  14
```

They are the Unix-domain-socket and POSIX-mode failures `AGENTS.md` §6.2 names — the bridge binds a
socket path, which this platform refuses with `EACCES`, and the `0600`/`0700` mode assertions, which
this filesystem does not honour (`EPERM`). **None of the 54 touches the code this change is in**, and
the failure names are the same list `progress.md` §6.50 recorded. This bundle does not re-diagnose
them, and does not excuse anything that is not one of them: the two traps this project has already
mistaken for environment limits (`#findWorktree`'s `path.resolve` against git's `C:/…`, and
`migrations.test.ts`'s `\(\n` against a CRLF checkout) were both real bugs.

The count is a **Node 24** number and is not comparable with `AGENTS.md` §3's Node `v22.22.2`
baseline; it is quoted with its own glob so it is not mistaken for one.

The suites this change is about, by name:

```text
apps/api/test/authenticate.test.ts — 9/9
  a valid bearer token produces the actor and its device
  the bearer scheme is matched case-insensitively
  a missing header is unauthorized
  malformed headers are unauthorized with the same envelope
  an unknown token is unauthorized with the same envelope
  an expired token is unauthorized with the same envelope
  a revoked token is unauthorized with the same envelope
  a demotion takes effect on the next request, not on the next sign-in
  a device whose membership is gone is unauthorized

apps/api/test/workspaces.test.ts — 11/11
  creating a workspace returns 201 with the caller as owner, visible to the read port
  a non-owner cannot add a member, and a removed member is refused
  a demoted owner loses the owner-only route on the next request, not the next sign-in
  an owner adds an editor, a commenter and a viewer; each appears exactly once
  re-adding a live member is a conflict; re-adding a removed member reactivates in place
  role owner is refused as invalid_request on schema grounds
  an unknown workspace and one the caller does not belong to are indistinguishable
  an owner targeting a workspace with no stored row gets not_found
  a malformed JSON body returns invalid_request on both routes
  audit events cover workspace.create and member.add, and carry no token material
  the bootstrap loop end to end: session to a workspace, an invite, and a second member

apps/api/test/identity-role-demotion-live.test.ts — 2/2 (live)
  a demoted owner loses an owner-only route on the next request
  a re-signed-in session reports the demoted role
```

The realtime suite, because it is the one whose **expectation** changed (§6):

```text
apps/api/test/realtime.test.ts — 14/14
  a minted ticket verifies and returns the claims it was minted with
  the signed payload carries the five claims and no role
  a tampered payload, a tampered signature and a foreign secret are all rejected
  a malformed ticket is rejected and never throws
  a ticket expires at its TTL and is valid a millisecond before
  the signer owns the lifetime: default TTL, injected TTL, and no caller-supplied expiry
  two mints differ because of the ticket id, not because of the signature
  a workspace-scoped session mints a ticket that verifies for its own workspace
  a user-scoped session is refused a ticket: there is no workspace to scope it to
  a member who was removed, or never was one, is refused before the route runs
  a membership that disappears between authentication and the mint is refused by the route
  a server built without a realtime secret answers unsupported instead of minting
  no authorization header is unauthorized
  the ticket carries the caller's identity, not anything from the request
```

## 5. The mutation, and what it showed

The count is not the evidence. The evidence is what happens when the fix is removed. `actorFor` in
`apps/api/src/middleware/authenticate.ts` was temporarily reverted to the snapshot projection — the
device row's `role`, the behaviour the defect describes — and each suite was re-run:

| Suite | With the fix | With the snapshot projection restored |
|---|---|---|
| `authenticate.test.ts` | 9/9 | **7/9** — `a demotion takes effect on the next request` fails (`viewer !== editor`), `a device whose membership is gone is unauthorized` fails (the actor resolves instead of `unauthorized`) |
| `workspaces.test.ts` | 11/11 | **10/11** — `a demoted owner loses the owner-only route…` fails with **`201 !== 403`**: the demoted owner still added a member |
| `identity-role-demotion-live.test.ts` (live) | 2/2 | **1/2** — the same test fails with **`201 !== 403`**, against a real PostgreSQL: the demoted owner still added a member, over HTTP, with the token that had just been allowed |
| `realtime.test.ts` | 14/14 | **12/14** — the two membership cases fail: a removed member is no longer refused at authentication (the snapshot actor survives, so the route's own gate answers `403` where the test expects `401`), and the vanishing-membership case fails with it |

The `201` is the defect, stated in one number: the demoted owner was still allowed to do an
owner-only thing. The live run matters because the unit run proves it against a `Map`; the live run
proves it against a `memberships` row under `force row level security`, read through the adapter that
must set the tenant context to see it at all. A rule that only holds against a Map is a rule that has
never met the policy.

The device row is asserted to still say the old role in the live test, **after** the demotion. That is
the point of the whole change: the snapshot did not move, and it is simply no longer what decides.

## 6. One test changed its expected answer, and why

`apps/api/test/realtime.test.ts` had a case asserting that a **removed** member was refused `403` by
the realtime-ticket route. It now asserts **401**, and a second case was added.

The reason is that the old expectation depended on a gap the fix closes. The ticket route ran
`authorize` on an actor built from the device row, and the memory token store the test used was
deliberately not wired to the membership store — so the actor still carried `owner`, and the route
reached its own membership check and refused with `403`. The old test said so in its own comment:

```text
// No membership row at all: the device still authenticates, because the
// device store here does not project removals — the route's own read is
// the gate.
```

Production never behaved that way: the Postgres device adapter projects `removed_at` onto the device
row (`progress.md` §6.19), so a removed member's token already died with the membership. The old
`403` was an artifact of the unwired memory store, and with the membership wired the refusal
correctly happens one layer earlier, at authentication.

The new case proves the route's own second gate still exists: a membership store that answers the
first read and then stops answering fails the request with **403**, not 401. Both refusals are
`unauthorized`/`forbidden` envelopes; neither is a crash.

**This is not a weakened test.** The count went up (13 → 14), the suite is green, and the new case
covers a path the old one did not. What changed is an expectation that was wrong about production.

## 7. Claims → proof

`pass` means an executed test on this machine asserts it. `measured` means a probe rather than a test.

| Claim | Result | Proof |
|---|---|---|
| The actor's role is the live membership, not the device snapshot | **pass** | `authenticate.test.ts` "a demotion takes effect on the next request, not on the next sign-in" — the membership is changed under a live session and the next request reports `viewer` |
| A demotion applies to a real route, with the same token | **pass** | `workspaces.test.ts` "a demoted owner loses the owner-only route…" — `403` where the snapshot projection gave `201` |
| The same, against a real PostgreSQL over HTTP | **pass** | `identity-role-demotion-live.test.ts` "a demoted owner loses an owner-only route on the next request" — the server is the real `createApiServer` over Postgres ports, the sign-in is the real route, the demotion is a real `UPDATE` on a policed table, and the token is the one that was just allowed |
| The device row is a record, not the decision | **pass** | the live test asserts `devices.role` is still `owner` after the demotion, and the refusal still happened |
| A removed member fails closed | **pass** | `authenticate.test.ts` "a device whose membership is gone is unauthorized"; `workspaces.test.ts` "a non-owner cannot add a member, and a removed member is refused" — **401**; `realtime.test.ts` — **401** at authentication, **403** at the route's own gate when the membership vanishes in between |
| A user-scoped device still fails closed | **pass** | `userScopedActor` keeps the `undefined` projection and the matrix denies `cross_workspace` for every workspace-scoped action; the suite's unchanged cases (`a missing header is unauthorized`, and every other session case) still pass |
| Sign-in still refuses a role the caller does not hold | **pass** | `identity-role-demotion-live.test.ts` "a re-signed-in session reports the demoted role" — signing in claiming `owner` against an `editor` membership is **403**; claiming `editor` is **200** and reports `editor` |
| No second implementation of the rule | **pass**, by inspection | `resolveLiveActor` in `apps/api/src/authorization.ts` is called by `authenticate` and by the session, comment, memory and presence services; the middleware adds no copy of the membership→role rule |
| One membership store per server | **pass**, by inspection | `server.ts` has one `authenticateRequest` helper bound to `options.ports.memberships`; 23 call sites, one store |
| The RLS boundary was not weakened | **measured** | no migration changed; no new GUC, no `security definer`, no `BYPASSRLS`; the live role is `rolsuper` false, `rolbypassrls` false |
| The database refuses a role change the API did not make | **measured** | not applicable — the API has no role-change route; the live test's `UPDATE` is a direct SQL statement, which is the honest statement of what exists today |

## 8. What this does not prove

1. **No route changes a role, so no user-visible flow was exercised.** The live suite writes
   `memberships.role` with plain SQL. That is the same write a role-change route would make, but it is
   not a route, and no person has ever seen a demotion take effect.
2. **The write side is still open.** Nothing in the tree writes `memberships.role`. The fix makes a
   demotion *honoured*; it does not make one *possible*.
3. **A demotion racing a concurrent request is not tested.** Every request in the live suite is
   serialized. The read is a plain `SELECT` per request, so a request in flight while the role changes
   may still act on the old role — the same window any live-read has, and unmeasured here.
4. **The cost of the live read is unmeasured.** One extra membership `SELECT` per request, inside the
   workspace tenant context. No number is quoted for it because none was measured.
5. **The session body is unchanged, and that is a deliberate choice.** `POST /v1/auth/fixture-session`
   reports the role held when it issued. A client that cached that body still holds a stale role; the
   server no longer honours it.
6. **The user-scoped device was not re-proved against the live database.** It carries no workspace, so
   the live-membership branch is not taken for it, and the suite's coverage of it is the unit suite's.
7. **This is a Node 24, Windows 11, one-machine measurement.** `AGENTS.md` §3's baseline is Node
   `v22.22.2`; the numbers here are not comparable with it and are not quoted as if they were. CI is
   the arbiter on Linux.

## 9. How to re-run

From the repository root, Windows 11, Node `v24.18.0`:

```bash
# the three build gates (exit codes read without a pipe)
node node_modules/typescript/bin/tsc --build; echo "build=$?"
node node_modules/typescript/bin/tsc -p tsconfig.test.json; echo "test-tsc=$?"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .; echo "biome=$?"

# the live suites, which skip without this
export DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test

# the whole API, live
node --test "apps/api/test/**/*.test.ts"

# the suites this change is about
node --test "apps/api/test/authenticate.test.ts"
node --test "apps/api/test/workspaces.test.ts"
node --test "apps/api/test/realtime.test.ts"
node --test "apps/api/test/identity-role-demotion-live.test.ts"

# the whole repository, and the integration suite
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
```

Expected, as measured 2026-11-01: `build=0`, `test-tsc=0`, `biome=0` over 381 files; the API
**594/594 with 0 skipped** under `DATABASE_URL` and 592 (496 pass, 96 skipped) without it; the four
suites above 9/9, 11/11, 14/14 and 2/2; the repository 2050 (1891 pass, **54 fail** — the Windows
socket/POSIX class, none in `apps/api`); `tests/integration` 62 (48 pass, **14 fail**, all of them
`tests/integration/bridge`).

A count that differs is a finding. Record it with the OS, the Node version, and whether
`DATABASE_URL` was set — the last one changes the number without changing the verdict.

To reproduce the mutation in §5, replace the body of `actorFor` in
`apps/api/src/middleware/authenticate.ts` with the snapshot projection — the device row's `role` — and
re-run the three suites. `authenticate.test.ts` should be 7/9, `workspaces.test.ts` 10/11 with
`201 !== 403`, and the live suite 1/2 with `201 !== 403`. If they all pass, the demotion is being
honoured by something other than the live read.
