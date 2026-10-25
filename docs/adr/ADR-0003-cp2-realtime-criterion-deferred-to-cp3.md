# ADR-0003: CP2's realtime revocation criterion is deferred to CP3.4, not satisfied by a placeholder transport

- **Status:** Accepted, **discharged 2026-10-24** by wave D5 — see "Discharge" below
- **Date:** 2026-10-24
- **Deciders:** not recorded
- **Amends:** the CP2 exit gate in `references and planning/development-roadmap-and-checkpoints.md`

## Context

CP2's exit gate required, as its fifth criterion:

> Revoked members lose future API access **and cannot continue receiving authorized realtime data**
> after the configured short refresh boundary.

The first half is built and provable. `authenticate` resolves a device by its access hash, joins the
membership row, and treats `removed_at` as inactive, so a removed member's next request is refused.
`POST /v1/realtime/ticket` re-reads live membership at mint time rather than trusting the device row,
refuses a removed member and a user-scoped session alike, carries no role, and expires in two minutes.

The second half cannot be asserted at all. There is no realtime transport. The ticket route mints a
signed credential that nothing consumes: no channel, no subscription, no socket. "Cannot continue
receiving authorized realtime data" is a statement about a live connection, and CP2 has no live
connections.

Two ways to close a gate on an unprovable criterion are both familiar here. A green check that nothing
executes is the failure this repository fixed twice already — `pnpm test:e2e` exiting 0 on an empty
glob, and a status table claiming phases that never compiled. The other way is to build something
whose only purpose is to be asserted against.

## Decision

**Split the criterion. Keep the half CP2 can prove; move the half that needs a transport to CP3.4 and
to CP3's exit gate, stated verbatim.**

The CP2 gate now reads:

- revoked members lose future API access immediately: the next request is refused, and
  `POST /v1/realtime/ticket` re-reads live membership at mint time and refuses a removed member and a
  user-scoped session.

CP3.4 and CP3's exit gate both carry:

- a member removed while connected stops receiving authorized realtime data within the configured short
  refresh boundary — the socket is reauthorized or closed, not merely left to expire.

Both gates name this ADR, so the deferral is visible at the point where someone would otherwise wonder
why a realtime clause is missing from CP2.

## Consequences

**What this buys.** CP2 can close on evidence that exists. The revocation guarantee is not weakened: it
is moved to the checkpoint that owns the channel it describes, and CP3.4 already had a matching check
("revoked sockets stop receiving authorized data after reauthorization") — this ADR makes the
obligation explicit and carries the gate language with it.

**The risk window is bounded by construction.** Nothing can leak through a channel that does not exist.
Between CP2's exit and CP3.4 there is no subscription to revoke, so the exposure is not "a removed
member keeps listening" — it is "the guarantee is untested". That distinction is the reason this is a
deferral rather than a gap.

**What it costs.** A reader of the CP2 evidence bundle will not see a realtime revocation proof, and
must follow the pointer to understand why. That is the price of not certifying code scheduled for
replacement.

**The condition that would invalidate this decision.** If any transport ships before CP3.4 — a
prototype, a vendor SDK wired in, an SSE endpoint added for a demo — the deferred criterion becomes
immediately binding on whatever shipped, because the "no channel exists" argument stops holding. A
transport landing early must bring the revocation test with it.

## Alternatives considered

**(a) Build a minimal SSE transport now, to satisfy CP2 honestly.** Rejected. The realtime provider
decision is still open (roadmap §17, "Managed backend provider"), and CP3.4 will own channels,
presence and comments on top of whatever transport is chosen. A transport built to close a CP2 gate
would be replaced at CP3.4 — the gate would certify code scheduled for deletion, which is the same
category of dishonesty as a vacuous test.

**(b) Keep CP2 open until CP3.4 lands.** Rejected. It blocks CP2.5, the CP2 evidence bundle, and every
later checkpoint on work that belongs to a later checkpoint. The dependency graph puts CP3 after CP2
precisely so this does not happen.

**(c) Drop the clause silently.** Rejected. That is how a gate stops meaning anything. The clause moves
with its language intact, and both gates cite this ADR.

**(d) Assert it against a fake transport in a test.** Rejected. A fake can prove the *reauthorization
call* happens, but not that a connection closes. It would be a test of the mock, and the roadmap's own
§4.1 rule says a checkpoint cannot pass on mocks alone.

## ADR process note

Numbered by order of acceptance. `ADR-0001` and `ADR-0002` both reserved a number for the future
editor-distribution decision; that reservation is retired here — it produced a collision the moment a
second decision was accepted first. Numbering is by acceptance order and nothing is pre-assigned.
The editor-distribution decision takes the next free number when it is taken.

## Discharge (2026-10-24, wave D5)

This ADR recorded a condition that would make the deferral invalid: *if any transport ships before
CP3.4 — a prototype, a vendor SDK wired in, an SSE endpoint added for a demo — the deferred criterion
becomes immediately binding on whatever shipped, because the "no channel exists" argument stops
holding.*

D5 shipped the SSE transport (`apps/api/src/realtime-stream.ts`,
`GET /v1/workspaces/:id/events`). The condition fired, so the criterion binds on it, and it is met:

- **The socket is reauthorized on a timer.** Every `recheckMs` (default 5 s) the stream re-reads the
  caller's membership row. That interval *is* the "configured short refresh boundary" the criterion
  names.
- **A removed member is closed, not left to expire.** On removal the stream writes one `revoked` frame
  — so a client can tell a revocation from a network drop — and then ends the response. The test
  (`apps/api/test/realtime-stream.test.ts`, "a member removed while connected is CLOSED, not left to
  expire") asserts both the frame and the close, within 500 ms against a 30 ms recheck interval. That
  is two orders of magnitude below the two-minute ticket lifetime, which is the distinction the
  criterion is about.
- **The credential carries no role**, as this ADR required. The ticket names a workspace, a user, a
  device and an expiry; the authority to receive is the membership row, asked again on the connection.

What the criterion still does not cover, and never claimed to: a demotion does not close the stream. A
viewer may read the activity log, so a demoted member is still entitled to what the stream sends; the
demotion takes effect on the next *write*, which goes through the services. If a future checkpoint
decides a demotion must also interrupt a stream, that is a new criterion, not this one.

The gate language above stays in place rather than being deleted: it is the record of what was owed,
and CP3.4's own check ("revoked sockets stop receiving authorized data after reauthorization") is now
satisfied by the same mechanism.
