# CP2 exit gate — evidence bundle

**Date:** 2026-10-24
**Checkpoint:** CP2 — identity, workspace, invitations, authorization
**Authority:** `references and planning/development-roadmap-and-checkpoints.md` §7, "CP2 exit gate"
**Decision:** the six criteria are satisfied by commands that ran on this date. One clause is deferred
by `docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md`, and that deferral is named below
because the gate requires it. One reproducibility gap is stated rather than hidden.

## What this document is

One row per exit-gate criterion: the criterion verbatim, the command that proves it, the result that
command actually produced, and the specific tests that carry the claim. Nothing here is a status
assertion — every result below is the output of a run on the date above.

## The environment these ran in

| | |
|---|---|
| Machine | Windows 11 development machine (the repo's primary checkout) |
| Node | 26.x, `node --test` (the only test runner this repo uses) |
| Postgres | **16.14**, started from `@embedded-postgres/windows-x64` |
| Role the suites connect as | `codehaven` — `nosuperuser`, `nobypassrls`, `createrole`, owner of `codehaven_test` |
| `DATABASE_URL` | `postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test` |

The role shape is the load-bearing part. Superusers and `BYPASSRLS` roles ignore policies even under
`force row level security`, so a superuser would make every policy test pass while proving nothing.
This bundle's database results were produced as a role that owns nothing outside its own database.

**`psql` is not installed on this machine.** That matters for exactly one criterion (4) and is called
out there rather than smoothed over.

---

## 1. Owner creates a workspace and a constrained expiring invite

> Owner creates a workspace and a constrained expiring invite.

```
node --test apps/api/test/workspaces.test.ts apps/api/test/invitation-routes.test.ts
```

**Result:** 30 tests — **30 pass, 0 fail** (workspaces 10, invitation-routes 20).

| Test | What it establishes |
|---|---|
| `creating a workspace returns 201 with the caller as owner, visible to the read port` | the bootstrap creates the workspace *and* the caller's owner membership in one step |
| `the bootstrap loop end to end: session to a workspace, an invite, and a second member` | the whole first criterion as one run |
| `creating an invite returns the raw token once and stores only its hash` | the invite is constrained and the secret is never at rest |
| `creation is rate limited, and the window resets when the clock advances` | creation is bounded |

"Constrained" is three fields the creator must choose: `role`, `maxUses`, `expiresAt` — all validated
on the way in and all asserted in `invitation-routes.test.ts`.

## 2. A second user previews, accepts, receives the role, and can do only what that role allows

> A second authenticated user previews and accepts the invite, receives the correct role, and can
> perform only permitted actions.

```
node --test apps/api/test/invitation-routes.test.ts
node --test packages/collaboration-domain/test/authorize.test.ts
```

**Result:** invitation-routes **20 pass, 0 fail**; authorize **100 pass, 0 fail**.

| Test | What it establishes |
|---|---|
| `preview shows workspace, inviter, role, expiry and repository identity` | the invitee sees what they are joining before committing |
| `accepting an invite grants the invited role and consumes one use` | the role comes from the invitation, not from the request |
| `a non-owner cannot create or revoke an invite, but any member can list` | role enforcement is on the server, not the UI |
| `only an owner removes a member, and a removed member cannot remove anyone` | the same, for the destructive path |

The 100 `authorize` tests are the role × action × resource matrix itself: every action is asserted
against every role, an unknown action and an unknown resource are refused, a cross-workspace resource
is refused before the action is considered, and a removed actor is refused everything.

## 3. Reuse, expiry, revocation and brute force are rejected safely

> Reuse, expiry, revocation, and brute-force attempts are rejected safely.

```
node --test apps/api/test/invitation-routes.test.ts apps/api/test/invitations.test.ts apps/api/test/ratelimit.test.ts apps/api/test/credentials/accounts.test.ts
```

**Result:** **54 pass, 0 fail** (20 + 14 + 5 + 15).

| Attack | Test |
|---|---|
| reuse | `a second accept of a single-use token fails and use_count stays at 1`; `maxUses 3 allows three accepts and refuses the fourth` |
| expiry | `an expired invite is refused, and an expired and an exhausted invite are indistinguishable` |
| revocation | `a revoked invite is refused`; `regenerate issues a new token and the old one stops working` |
| indistinguishability | `unknown, expired, revoked and exhausted accepts return the identical response body` |
| brute force (invite) | `creation is rate limited…`; `acceptance is rate limited per actor` |
| brute force (credentials) | `repeated failures lock the account…`; `the progressive delay is bounded and grows with failure`; `an unknown email and a wrong password share one invalid-credentials` |

"Safely" here means two things at once, and both are asserted: the attempt fails, and **the failure
does not say which kind of failure it was**. An exhausted invite, a revoked one and one that never
existed produce byte-identical responses.

Atomicity is the other half: `acceptInvitation` decides and increments in one guarded statement in the
port, so two concurrent submissions of one token cannot both burn a use. Proved against a real
database — `a second accept of a single-use token fails` runs in the live suite below as well.

## 4. Cross-workspace IDs reveal neither existence nor data

> Cross-workspace IDs do not reveal existence or data.

```
node --test apps/api/test/workspaces.test.ts apps/api/test/invitations.test.ts apps/api/test/auth-routes.test.ts
DATABASE_URL=… node --test apps/api/test/adapters/postgres-ports-live.test.ts
```

**Result:** **35 pass, 0 fail** (10 + 14 + 11) at the route layer; **13 pass, 0 fail** against
PostgreSQL 16 as a non-superuser.

| Layer | Test |
|---|---|
| route | `an unknown workspace and one the caller does not belong to are indistinguishable` |
| route | `revoke refuses an invitation from another workspace` |
| route | `no enumeration: a taken address, an unknown address and a real one share every envelope` |
| database | `a workspace round-trips and lists for its member only` — a stranger's list is empty |
| database | `a confirmation in one workspace is invisible from another` |
| database | `a connection that carried a context setting denies rows instead of raising` |

`authorize` runs before existence is consulted, so both an unknown workspace and one the caller is not
in leave through the same `forbidden` door. `not_found` is reachable only after `authorize` passes.

**The gap, stated plainly.** The direct row-level-security assertion — `packages/db/test/policies.test.ts`,
"workspace A's context hides workspace B's rows and refuses B's writes" — drives `psql`, which is not
installed here. Run locally with `DATABASE_URL` set it **fails on a missing binary**, not on an
assertion:

```
node --test packages/db/test/policies.test.ts   →  14 tests, 13 pass, 1 fail
                                                  (the failure is `spawn psql ENOENT`)
```

That command is CI's to run (`ubuntu-latest` has `psql`). It is not counted as passing evidence here,
and the criterion above stands on the 48 assertions that did run. The same isolation script was
executed through the `pg` client during this session and passed, but that was a throwaway probe and is
not a reproducible command, so it is not cited as evidence.

## 5. Revoked members lose future access immediately

> Revoked members lose future API access immediately: the next request is refused, and
> `POST /v1/realtime/ticket` re-reads live membership at mint time and refuses a removed member and a
> user-scoped session.

```
node --test apps/api/test/realtime.test.ts apps/api/test/invitation-routes.test.ts
```

**Result:** realtime **13 pass, 0 fail**; invitation-routes **20 pass, 0 fail**.

| Test | What it establishes |
|---|---|
| `member removal revokes the user's devices in that workspace immediately` | the *next request* is refused, because the session is gone |
| `a removed member is refused on the invite routes` | the same, on a route reached with a still-valid-looking actor |
| `a member who was removed, or never was one, is refused at mint time` | the ticket route re-reads live membership |
| `a user-scoped session is refused a ticket: there is no workspace to scope it to` | a session with no workspace cannot obtain a workspace credential |
| `the signed payload carries the five claims and no role` | the ticket cannot be replayed into a role decision |
| `a ticket expires at its TTL and is valid a millisecond before` | the credential is short-lived by construction |

### The deferred half, and why this bundle names it

> **Amended 2026-10-24 by `docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md`.**

The gate originally also required that a revoked member "cannot continue receiving authorized realtime
data after the configured short refresh boundary". That clause needs a live channel to assert against.
**No channel exists**: `POST /v1/realtime/ticket` mints a signed ticket and nothing consumes it.

Building a throwaway transport to satisfy CP2, then replacing it at CP3.4, would produce a gate that
certifies code scheduled for deletion. So the criterion is **split, not dropped**:

- **CP2 keeps the provable half** — the ticket is minted only against live membership, carries no
  role, and expires in two minutes. That is the six tests above.
- **CP3.4 and CP3's exit gate carry the socket-close half verbatim**, where a transport exists to
  close.

The risk window is bounded by construction rather than by policy: nothing can leak through a channel
that does not exist. The exposure begins at CP3.4, which is the checkpoint that closes it. The
condition that would reopen this: **any transport shipping before CP3.4 makes the deferred clause bind
immediately**, because the "no channel exists" argument stops holding.

## 6. Audit covers membership, invite, role and security-sensitive changes, with no raw secrets

> Audit events cover membership, invite, role, and security-sensitive changes without raw secrets.

```
node --test apps/api/test/audit.test.ts apps/api/test/invitation-routes.test.ts apps/api/test/workspaces.test.ts apps/api/test/auth-routes.test.ts
```

**Result:** **46 pass, 0 fail** (5 + 20 + 10 + 11).

| Test | What it establishes |
|---|---|
| `audit metadata carries identifiers and roles, never invite material` | the recorder refuses to be a leak channel |
| `audit events cover create, accept, revoke and remove, and none carries invite material` | the four invitation/membership actions are all recorded |
| `audit events cover workspace.create and member.add, and carry no token material` | the bootstrap actions too |
| `the list projection never carries the token hash` | a hash is a credential by another name |
| `events are append-only: a second record never touches the first` | the trail cannot be rewritten |

The seven audited actions are a **closed union** in `apps/api/src/audit.ts` — `invite.create`,
`invite.accept`, `invite.revoke`, `member.add`, `member.remove`, `workspace.create`, `repository.link`.
A new auditable action is a deliberate edit there, not a string that slips into a call site.

At the database layer, `audit_events` has a `select` and an `insert` policy and **no** `update` or
`delete` policy, so both affect zero rows: the trail cannot be rewritten or erased through the
application's connection (`an audit event is written in its workspace and cannot be rewritten`, live
suite).

The API has no logger, so "no token in a log" is enforced by a captured-console test rather than by a
redaction call site: `no code and no password reaches a console line, an audit event, or a stored
record` replaces every console method, drives the whole credential flow, and then asserts that nothing
secret appeared in any of the three places a value can settle — a console line, an audit event, or a
stored record.

---

## CP2 stop conditions — checked, none triggered

| Stop condition | Finding |
|---|---|
| Any route relies on UI-only authorization | **No.** `authorize()` gates every mutation the matrix covers; the three routes that cannot (invite preview, invite accept, workspace create) are documented and reasoned at their cases. `a non-owner cannot create or revoke an invite` is a server test. |
| Invite tokens are stored or logged raw | **No.** 32-byte base64url tokens, sha256 hash-only at rest, raw value in the one-time response and nowhere else. |
| A removed member can read new workspace data | **No.** Device revocation on removal, plus a live membership re-read at ticket mint. |
| Repository identity requires uploading source | **No.** CP2.5 reads `git config` and `rev-parse` only; no packfile is opened and no fetch is performed. The canonical remote form has no place for a credential, and the wire schema refuses a non-canonical value. |

---

## What this bundle does not prove

Named so the next reader does not infer it:

1. **The CI job has never executed.** Every database result above is from a local PostgreSQL 16.14
   provisioned the same way the workflow provisions its service. The workflow file
   (`.github/workflows/ci.yml`) is written and reviewed but unrun; that is wave A's remainder, and it
   is a *reproducibility* gap, not an evidence gap.
2. **The direct RLS isolation script** (`packages/db/test/policies.test.ts`) did not run here — see
   criterion 4. CI runs it.
3. **The editor-hosted smoke tests** (CP1.5) have never run; no display on this machine.
4. **Nothing about source privacy.** CP2 coordinates people and metadata. The claim that repository
   source never reaches the backend is CP4's to prove with network instrumentation, and it is not
   made here.
5. **Nothing about realtime delivery.** No transport exists; see the ADR-0003 section.

## Decision

**The CP2 exit gate is satisfied on 2026-10-24**, with one criterion split by ADR-0003 and one
database-layer assertion deferred to CI. The five stop conditions were checked and none triggered.

What that buys, stated without inflation: identity, workspaces, invitations, roles, tenant isolation
and the audit trail are real, enforced on the server, and tested against a real database as a
non-superuser. What it does not buy: a shipped product. CP3's durable control plane is the next
checkpoint, and until it lands there is no session for two people to coordinate in.
