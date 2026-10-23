# Task 6 report — Contract round-trip across the three consumers

**Status:** DONE
**Commit:** `314c715` — `test(contracts): round-trip a fixture through the bridge and the client`
**Branch:** `feature/cp1-foundation`

## What I implemented

One new file: `tests/integration/bridge/contract-roundtrip.test.ts` (301 lines). It closes the
deferred CP1.2 exit assertion — "a valid contract fixture round-trips through the contracts
package, the live bridge, and the live client to the same canonical value" — plus the
both-sides-agree-on-a-malformed-frame half of it.

The helpers (`startBridge`, `connectRaw`, `readSession`, `tempDir`, `workspaceRoot`,
`handshakeFrame`) are the approach already used by `tests/integration/bridge/handshake.test.ts`,
copied into this file because the brief allows one test file and no new source files. The
bridge is started as a real child process (`node apps/local-agent-bridge/src/main.ts
--session-dir … --socket … --workspace …`), and the session file path is the one the bridge
itself prints on stdout.

The fixture is one valid `bridgeRequestSchema` request:

```ts
const REQUEST_FIXTURE = { id: "contract-roundtrip-1", command: "workspace.list", payload: {} };
```

`workspace.list` is the command every consumer can answer: the contract names it, the bridge
answers it, the client sends it.

### The three cases

1. **`a valid request fixture round-trips through the contracts package`** — the fixture is
   parsed with `parseContract(bridgeRequestSchema, …)`, the parsed value is asserted to deep-equal
   the fixture (it is already canonical: the contract adds and drops nothing), the value is
   serialized, the serialized line is parsed again, and the reparsed value deep-equals the first
   parse. The round trip is stable.

2. **`the live bridge and the live client answer the canonical request with the same value`** —
   the real bridge starts; a raw NDJSON connection handshakes with the session file's token and
   sends the exact bytes the contracts package serialized. The answer is validated against
   `bridgeResponseSchema`, and:
   - `response.id === canonical.id` — the bridge's own parse of the request produced the same
     command id;
   - `response.status === "ok"`;
   - `response.payload` deep-equals the canonical value, which the contracts package produced
     from the session file's workspaces through `workspaceListResultSchema`.
   The real client (`connectBridge` → `listWorkspaces()`) then sends the same request and reads
   the same canonical workspaces back.

3. **`a request with an unknown field is rejected by the contracts package and refused by the
   live bridge`** — the malformed fixture (`{ …REQUEST_FIXTURE, extra: "not in the contract" }`)
   is rejected by `bridgeRequestSchema.safeParse` and throws `ContractValidationError` from
   `parseContract`. The live bridge, on an **authenticated** connection (so the refusal can only
   come from the shape, not from the auth check), refuses the same shape with an
   `invalid_request` error frame that carries the id of the frame it refused, and the connection
   survives: the next valid request is still answered `ok`. Same shape, same verdict, both sides
   of the wire.

The raw socket is used where the client cannot help: the client only ever speaks a correct
frame, so observing the wire bytes (and the id in them) needs a raw connection — the same
reason `handshake.test.ts` has one.

## What I tested and the results

| Check | Result |
| --- | --- |
| `node --test "tests/integration/bridge/contract-roundtrip.test.ts"` | 3/3 pass |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 189 pass, 0 fail, 1 skipped (pre-existing skip) |
| `pnpm test:integration` | 17 pass, 0 fail |
| `pnpm test:e2e` | 0 tests, exit 0 (no e2e directory yet) |
| `pnpm lint` | exit 0 |
| `pnpm format:check` | exit 0 |
| `pnpm build` | exit 0 |

The test output is pristine — no warnings, no stray output on stdout or stderr.

**No disagreement was found.** The contracts package and the bridge already agreed on every
shape this task exercises, so no change was made to the bridge, to the contracts package, or to
any other file. The test passed on its first run.

### Mutation check (do the assertions bite?)

I verified the assertions fail when the behavior regresses, by mutating the test, running it,
and restoring the file:

- expected id changed to a different value → test 2 fails;
- canonical workspaces emptied → test 2 fails;
- malformed fixture reduced to the valid fixture (no extra field) → test 3 fails (the bridge
  answers `ok`, so the refusal assertions fail);
- fixture payload given an extra field → all three tests fail (the contract rejects the
  fixture, so the canonical parse throws).

After each mutation the original file was restored and the suite passed again.

## Files changed

- `tests/integration/bridge/contract-roundtrip.test.ts` (new, 301 lines) — the only file touched.
- `tests/integration/package.json` was **not** modified: the three workspace dependencies
  (`@codehaven/contracts`, `@codehaven/desktop-extension`, `@codehaven/local-agent-bridge`) are
  already wired in by Task 5. No dependency was added.

No production source was changed: the bridge, the client, and the contracts package already
agree.

## Self-review findings

- **Completeness** — all three bullets of the brief's Step 1 are present and asserted: the
  contracts-package round trip, the live bridge + live client with the same command id, and the
  unknown-field rejection on both sides of the wire. The plan's exit criterion ("a valid contract
  fixture round-trips through the contracts package, the live bridge, and the live client to the
  same canonical value") is satisfied for the two consumers that exist in this plan; the API
  consumer remains a follow-on, as the plan already records.
- **Quality** — every assertion is load-bearing (mutation-checked above). The canonical value is
  produced by the contracts package (`parseContract` + `workspaceListResultSchema`), not
  hand-written, so the fixture cannot drift from the contract. The canonical value is named
  (`canonicalWorkspaces`) and asserted on both sides of the wire.
- **Discipline** — one file, no new dependency, no changes to files the brief does not name, no
  helper abstraction beyond what the existing suite already does. The helper duplication against
  `handshake.test.ts` is deliberate: the brief specifies one test file, and extracting a shared
  helper module would add a file the brief does not name.
- **Testing** — output pristine; every bridge started by the test is stopped and its temp
  directory removed through `t.after`.

## Issues or concerns

- **The helper code is duplicated** between `handshake.test.ts` and this file (~180 lines of
  `startBridge` / `connectRaw`). A shared `tests/integration/bridge/helpers.ts` would remove the
  duplication, but the brief names one file and forbids touching files it does not name, so I
  kept the copy. Worth a follow-up task if the suite grows a third file.
- **`connectRaw` returns the raw parsed frame, not the raw bytes.** The line is split on `\n`
  and `JSON.parse`d by the helper; the contract then validates the resulting object. That is the
  same path the client takes (`JSON.parse` → `parseContract(bridgeResponseSchema, …)`), so it
  validates the wire content, but it does not assert anything about the line terminator or
  whitespace.
- **The client leg cannot observe the command id.** The client generates its own request id
  (`randomUUID()`) and exposes only the parsed payload, so the "same command id" assertion is
  made on the raw connection, where the fixture's id is the one that travels. The client's own id
  agreement is covered implicitly: the client matches a response to its pending request by id and
  times out otherwise.
- **The plan's third consumer (the API) is still missing.** This task covers the contracts
  package, the bridge, and the extension client — the two real consumers that exist in this
  plan. The API consumer stays a follow-on, exactly as the plan's "Follow-on Plans" section
  already records.
