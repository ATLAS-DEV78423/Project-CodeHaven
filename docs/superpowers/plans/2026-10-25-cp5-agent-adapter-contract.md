# CP5.1–CP5.3 — the adapter contract, the honest manifest, and the fake provider

**Status:** plan accepted 2026-10-25, implementation in the same slice
**Checkpoint:** CP5 — local agent adapters (segments 1–3 of 8)
**Authorities:** `references and planning/complete-application-roadmap.md` (CP5, and the stop
condition: *"approval/resume is simulated … provider internals leak into common contracts"*),
`docs/adr/ADR-0006-local-index-text-boundary.md` (what an agent is told), `progress.md` §10.

## Why this slice, and why now

CP4 closed with a preview a person can inspect: the server's package merged with this machine's index
hits, trimmable, painted. Nothing consumes it. CP5 is the adapters that run local agents, and its
first three segments are the ones everything else stands on: a frozen `AgentAdapter`, a capability
manifest that is enforced rather than decorative, and a deterministic provider for CI lanes. The
editor's lane surface (CP5.7) and the delivery of the agent-start package (E8.2) both need these
interfaces to exist first.

`packages/contracts` already carries the vocabulary — `providerIdSchema`, `agentCapabilitiesSchema`,
`agentCapabilityManifestSchema`, `agentStateSchema`, `agentEventSchema` — with **no consumer**. This
slice makes `packages/agent-core` the consumer, and the fake provider the first implementation.

## What is frozen, and what is deliberately not

The roadmap's six methods, and nothing invented around them:

```ts
type AgentAdapter = {
  readonly providerId: ProviderId;
  detect(): Promise<AgentDetection>;
  capabilities(): Promise<AgentCapabilityManifest>;
  start(input: AgentStartInput): Promise<AgentOutcome<AgentRun>>;
  send(input: AgentSendInput): Promise<AgentOutcome<void>>;
  stop(input: AgentStopInput): Promise<AgentOutcome<AgentStopResult>>;
  events(run: AgentRun): AsyncIterable<AgentEvent>;
};
```

**Not in this slice:** launching a real process (CP5.4 owns executable, argv, env allowlist,
worktree), OpenCode/Codex/Claude adapters (CP5.5–5.6), the lane UI (CP5.7), and any HTTP or bridge
surface. The adapter is a package-level contract with one implementation: the fake.

## Decisions

**1. `start` takes `instructions`, never a package.** The agent-start package carries the manifest —
paths, ranges, hashes — and ADR-0006 says the agent is told memory only. If `start` took the package,
an adapter could put the manifest into the prompt and the contract would permit it. Taking the
rendered instructions forces the caller to have chosen the reviewed channel, and leaves the manifest
client-side where it belongs.

**2. A capability the manifest denies is refused, never simulated.** This is the roadmap's stop
condition made testable. Every option that a manifest can gate — `model` (`modelSelection`),
`resume` (`resume`), an approval message (`approvals`), an event type richer than coarse status
(`structuredEvents`) — is refused with `unsupported_capability` when the manifest says false. A fake
provider whose script needs a denied capability refuses to start at all (`invalid_input`): a fixture
that asks for what its own manifest denies is a bug, and a silent drop would be the simulation the
roadmap forbids.

**3. Failures are typed outcomes; the stream ends honestly.** `start`/`send`/`stop` return
`AgentOutcome<T>` with a reason code (`not_available`, `unsupported_capability`, `unknown_run`,
`already_finished`, `invalid_input`). The event stream never throws: a provider failure emits
`session_error` then `session_finished(failed)`; a crash emits `session_error` and **ends without**
`session_finished` — "it finished" and "it died" must be different facts. An unknown run is a
programming error (the handle is typed), and `events` throws for it rather than returning an empty
stream that looks like a run with nothing to say.

**4. `cancelled` joins `agentStateSchema`.** A cancelled run is not a failed one, and the current
vocabulary had no honest terminal state for a person's stop. The value is additive (no consumer
switches exhaustively on the enum yet), it is not a database column, and `agentEventSchema`'s
`session_finished` can now carry it. `stop` reports `graceful: false` when the provider had no
cancellation capability and the adapter terminated it — the run was still cancelled, and the manifest
still told the truth.

**5. `events(run)` takes the handle `start` returned.** The roadmap names an `events` method; taking
the run handle rather than a bare id makes "events for a run that was never started" unrepresentable
instead of an error to remember.

**6. The fake is deterministic by construction.** No timers, no randomness: the stream advances as the
consumer pulls, pauses only at scripted gates (`awaitApproval`, `awaitGate`), and stamps `occurredAt`
from an injected clock. Same script + same clock ⇒ same events, byte for byte, which is what makes it
usable as a CI lane. `hang` is a gate the test releases; `crash` is a scripted death; `duplicates`
delivers the same event twice because deduplication is the consumer's business, not the adapter's.

## Tasks

1. Scaffold `packages/agent-core` (contracts-only dependency; junction; lockfile; root reference).
2. `src/adapter.ts` — the contract, `AgentOutcome`, the capability gate table, and the doc comments
   that carry the reasoning above.
3. `src/fake-provider.ts` — `createFakeAdapter({ script, capabilities, now })` → `{ adapter, control }`
   where `control` releases gates and inspects runs; the ten fixtures as named scripts.
4. `packages/contracts`: add `cancelled` to `agentStateSchema` and to its test's accepted list.
5. Tests: every fixture's exact sequence; every capability refusal; the stream's endings
   (finished / failed / crashed / cancelled); duplicates delivered twice; resume continues a run;
   `stop` is idempotent; unknown runs are refused.
6. Full protocol, records, commit.

## Gate

- An adapter declares only what its fake can do, and **every denied capability has a test proving the
  refusal** — no path simulates it.
- The ten roadmap fixtures exist and are deterministic (two runs with the same clock produce identical
  event arrays).
- A crashed stream is distinguishable from a finished one; a cancelled run from a failed one.
- `tsc` both clean, Biome clean, the unit suite at its documented Windows baseline.

## What this does not prove

- **Nothing has run.** No provider binary is detected, no process is launched, no worktree exists —
  CP5.4 and CP5.5 own that. The fake proves the contract, not any provider's conformance to it.
- **Approval UX.** The adapter can report `approval_waiting` and accept a decision; whether a person
  is shown the request before it is answered is CP5.7's surface.
- **The manifest is honest because the fake says so.** For a real adapter, honesty is proven by its
  own tests and the provider compatibility matrix (CP5.5–5.6), not by this slice.
- **Transcripts.** `transcriptExport` is a manifest field; nothing here captures, stores or exports a
  transcript, and CP5.8 is what would keep one local if it existed.
