# Memory fabric threat model — this wave

Scope: the pure-domain wave (`packages/contracts`, `packages/memory-core`,
`packages/context-core`). Every control below is a control that exists in the working tree, with the
test that proves it. Where the wave has no control, the threat names the deferred task that owns it.

## 1. Agent attempts to promote private transcript text

**Controls.** Memory records are `z.strictObject`, so a `prompt`, `transcript`, or `stdout` key is a
rejection, not an extra field (`packages/contracts/src/memory.ts`,
`packages/contracts/src/memory-events.ts`). The only free-text field is the 2000-character statement,
and it is screened by `MEMORY_SECRET_PATTERN`. The manifest carries ids, statements, and anchor
pointers only. The prompt's privacy section states the rule to the agent.

**Proof.** `packages/contracts/test/memory-events.test.ts` ("an event payload rejects a prompt
field", "…a transcript field", "…a stdout field"); `packages/contracts/test/memory.test.ts` ("an
item rejects a statement carrying a credential"); `packages/context-core/test/memory-context.test.ts`
("a manifest entry carries no source contents beyond the statement");
`packages/context-core/test/session-start.test.ts` ("the prompt never contains a private transcript").

## 2. Prompt injection inside an imported memory statement

**Controls.** The prompt tells the agent memory is evidence, not authority, and that anchors are
pointers to be checked against the checkout (`memory-context.ts`, section 1). The MemPalace importer
builds a statement from three code-validated tokens (`subject`, relation, `object`); anything prose-
shaped fails `memoryCodeSchema` and is excluded, so an imported sentence cannot become a statement.
Every import produces a *proposal* only — it cannot approve, and the projection only shows approved
or refreshed memory.

**Proof.** `packages/memory-core/test/import-mempalace.test.ts` ("a non-code entity is excluded",
"the import never approves anything"); `packages/context-core/test/memory-context.test.ts` ("the
prompt does not instruct the agent to treat memory as authority", "proposed memory is excluded with
reason not_approved").

**Residual.** An approved statement is still free text written by a human or agent; the control is
the human approval gate plus the prompt's "evidence, not authority" rule. Server-side content
screening belongs to T7.

## 3. Cross-workspace memory read/write

**Controls.** Scope validation forbids a workspace id on a private memory and requires one on a
shared memory (`memory.ts`). The event contract refuses a private scope in a shared event
(`memory-events.ts`), and the projection refuses it again per event (`replay.ts`, `private_scope`).
Context selection's `sameIdentity` drops shared/session/lane memory from another workspace, session,
or lane even if the injected policy allows it (`memory-context.ts`). The importer refuses to guess a
workspace for a shared scope.

**Proof.** `packages/contracts/test/memory.test.ts` ("a private item must not carry a workspace id");
`packages/contracts/test/memory-events.test.ts` ("an event rejects a private scope payload");
`packages/memory-core/test/replay.test.ts` ("a private scope event is rejected");
`packages/context-core/test/memory-context.test.ts` ("memory from another workspace is excluded with
reason scope_denied"); `packages/memory-core/test/import-mempalace.test.ts` ("the import never
produces a workspace scope by default").

**Residual.** Membership and role authorization is not implemented; it is T7 (needs CP2 identity,
workspaces, roles).

## 4. Stale decision silently reaching a new agent

**Controls.** `createAnchorResolver` compares each file/symbol/commit anchor against observed
workspace state and returns `fresh`, `possibly_stale`, `stale`, or `unresolvable` with reason codes
(`freshness.ts`). Selection includes only `fresh` results; an anchored memory with no freshness
result is treated as stale, and every exclusion is reported with a reason instead of disappearing.

**Proof.** `packages/memory-core/test/freshness.test.ts` ("a changed file hash is stale", "the worst
anchor state decides the item state"); `packages/context-core/test/memory-context.test.ts` ("stale
memory is excluded with reason stale", "an anchored item with no freshness result is excluded as
stale").

## 5. Conflicting users causing last-write-wins data loss

**Controls.** Claims are records, not mutable edges, so both sides survive. `detectConflicts` groups
active claims by `subject|predicate` and emits a deterministically identified conflict set naming
every competing memory. `memory.conflict_opened` stamps the set id on the item; resolution records
`acceptedMemoryId` rather than deleting the losing memory. Superseding is an explicit event with a
named target, not an overwrite.

**Proof.** `packages/memory-core/test/conflicts.test.ts` ("competing active claims produce one
conflict set", "a conflict set lists the competing memory ids sorted");
`packages/memory-core/test/replay.test.ts` ("a conflict resolution records the accepted memory", "a
superseded claim stays queryable as history").

**Residual.** Concurrent writers over a network have no arbitration yet; that is T8, which needs
T7's durable store.

## 6. Replayed or forged memory event

**Controls (replay).** Identity is `eventId` plus canonical-JSON payload: an identical replay is a
no-op (`applied: 0`), a reused id with different content is `event_id_reuse`. Strict per-workspace
sequencing rejects gaps and out-of-order events without mutating state, and a batch that fails
applies nothing. `rebuild` produces an identical snapshot.

**Proof.** `packages/memory-core/test/replay.test.ts` ("a duplicate event with an identical payload
is ignored", "an event id reused with a different payload is rejected", "a sequence gap is rejected
without mutating the projection", "a batch that fails applies nothing", "a replayed stream rebuilds
an identical snapshot").

**Controls (forgery — partial).** Wire rules reject an agent actor on `approved`, `rejected`,
`superseded`, `stale_confirmed`, `archived`, and `conflict_resolved`, and require the payload actor
to match the envelope actor. Proof: `packages/contracts/test/memory-events.test.ts` ("an approved
memory event rejects an agent actor", "an event rejects a payload actor that differs from the
envelope actor").

**No control in this wave.** Nothing cryptographically authenticates an event. A caller that can
hand the projection a well-formed event can forge one. Authenticated ingestion and signed transport
are T7/T8 work (CP3 durable event store, authenticated realtime).

## 7. Revoked user receiving realtime events

**No control in this wave.** There is no realtime channel, no session token, and no revocation
list in these packages — the projection is an in-memory object the caller already owns. This threat
belongs to T7 (authenticated, workspace-scoped delivery, CP2 roles/revocation) and T8 (fan-out).

## 8. Graph projection drift from canonical events

**Controls.** Entities and edges are recomputed from claims and items on every `snapshot()` call
(`graph-projector.ts`); no edge is stored, so there is no second copy to drift. Edge identity is
`deriveDeterministicId("edge|subject|predicate|object")`, so the same tuple from two memories
converges on one edge with both `claimIds`. `current` requires an active claim on a settled memory;
`provenance` is `confirmed` only when every backing claim comes from a settled memory. Replay equals
rebuild.

**Proof.** `packages/memory-core/test/graph-projector.test.ts` ("two memories asserting the same
tuple converge on one edge", "a proposed claim produces no current edge", "a stale claim produces no
current edge"); `packages/memory-core/test/replay.test.ts` ("a replayed stream rebuilds an identical
snapshot", "an archived memory leaves the current edge set but stays in the snapshot").

## 9. Export exposing private or unapproved content

**Controls.** `exportApprovedMemory` emits only `approved` and `refreshed` items, plus the claims of
those items and the entities their claims mention. Everything else is listed in `excluded` with its
status as the reason. The snapshot it reads is a replay, and replay rejects private-scope events, so
private memory never enters the snapshot at all. The export carries no source text: statements and
anchor pointers only.

**Proof.** `packages/memory-core/test/export.test.ts` ("only approved and refreshed items are
exported", "a proposed item is exported as excluded with its status", "the export carries no private
transcript or credential").

**Residual.** `exportApprovedMemory` trusts the snapshot it is handed; it has no scope filter of its
own. The guarantee rests on replay (`replay.test.ts`, "a private scope event is rejected").

## 10. Prompt package over budget causing provider truncation or hidden omission

**Controls.** Selection is bounded twice — 50 items and 32 000 approximate bytes — and an entry that
does not fit is recorded as `over_budget` instead of being silently dropped. Ranking is a total
order, so the same input always excludes the same entries. The manifest renders `- none` rather than
an empty heading, and free text (session goal, plan summary, instructions) is truncated at 1000
characters. `promptHash` lets a caller detect that the package changed between runs.

**Proof.** `packages/context-core/test/memory-context.test.ts` ("the item cap excludes the lowest
ranked entry with reason over_budget", "the byte cap excludes the lowest ranked entry with reason
over_budget", "ranking is deterministic for equal inputs"); `packages/context-core/test/session-start.test.ts`
("the prompt hash is stable for the same input").

**Ceiling.** Byte accounting is a character count, not UTF-8 bytes
(`packages/context-core/src/manifest.ts`, `approxMemoryBytes`); a multibyte-heavy statement is
under-costed.
