### Task 6: Contract round-trip across the three consumers

**Files:**
- Create: `tests/integration/bridge/contract-roundtrip.test.ts`
- Modify: `tests/integration/package.json` if needed (no new dependency)

**Interfaces:**
- Consumes: `@codehaven/contracts`, `@codehaven/local-agent-bridge`, `@codehaven/desktop-extension`.
- Produces: the deferred CP1.2 exit assertion — a valid fixture parsed and re-serialized through the contracts package, the bridge, and the client, ending in the same canonical value.

- [ ] **Step 1: Write the test**

`tests/integration/bridge/contract-roundtrip.test.ts`:

- Take one valid `bridgeRequestSchema` fixture (a `workspace.list` request).
- Parse it with the contracts package, serialize it, parse it again, and assert deep equality — the round trip is stable.
- Start the real bridge, send the same request through the real client, and assert the response validates against `bridgeResponseSchema` and that the bridge's own parse of the request produced the same command id.
- Assert that a request fixture with an extra unknown field is rejected by the contracts package AND refused by the live bridge — the same shape, the same verdict, on both sides of the wire.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test "tests/integration/bridge/contract-roundtrip.test.ts"`

Expected: FAIL before the test exists; after writing it, it must pass — if it does not, the contract and the bridge disagree, which is the bug this test exists to catch.

- [ ] **Step 3: Fix any disagreement the test exposes**

If the bridge and the contracts package disagree about a shape, the CONTRACTS PACKAGE is the authority (the roadmap: "packages/contracts owns every wire shape and validates at runtime on both ends"). Change the bridge to match the contract, never the other way round. Record the change in the report.

- [ ] **Step 4: Run the checks**

Run: `pnpm typecheck && pnpm test && pnpm test:integration && pnpm lint && pnpm format:check && pnpm build`

Expected: everything exits 0.

- [ ] **Step 5: Commit**

```bash
git add tests/integration
git commit -m "test(contracts): round-trip a fixture through the bridge and the client"
```

---

## Exit Criteria for This Plan

- [ ] A bridge process starts, writes a `0600` session file in a `0700` directory, and answers a valid handshake with the approved workspaces.
- [ ] A wrong token, a protocol-version mismatch, an unauthenticated command, and a malformed frame are each rejected with the documented error code; only the wrong token and the version mismatch close the connection.
- [ ] `process.launch` uses an argument array with no shell, requires an approval record, and refuses a cwd outside the approved workspace.
- [ ] `git.status` runs inside an approved workspace with an argument array and returns the repository root, branch, and head.
- [ ] The token never appears in a log line, in a response payload, or in the bridge's stdout.
- [ ] A valid contract fixture round-trips through the contracts package, the live bridge, and the live client to the same canonical value.
- [ ] `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, and `pnpm build` all exit 0.

## Follow-on Plans (not part of this plan)

1. **CP1.3 — Extension shell.** Activation, workspace and trust detection, the collaboration activity-bar entry, the status bar, the sign-in placeholder, and the empty/offline states, all built on the client this plan delivers. Needs the VS Code extension toolchain (`@types/vscode`, a bundle step) and the roadmap's extension smoke tests.
2. **CP1.5 — Fork integration seam.** Pins the editor build, installs the first-party extension artifact in CI, and records the fork patch inventory.
3. **CP1 exit-gate remainder.** The API consumer of `@codehaven/contracts` (the round-trip assertion names three consumers: extension, bridge, API) and the roadmap's remaining CP1 evidence.

---

## Implementation Amendments (recorded after execution)

1. **The `*At` logging allow-list suffix was replaced with exact timestamp keys.** The Task 1 text specified an `At` suffix, but any key ending in `At` (`pathAt`, `textAt`) would then pass through unredacted, and neither the allow list nor the value-level secret patterns catch a path or free text under such a key. The shipped rule adds the exact keys `detectedAt`, `createdAt`, and `updatedAt`; `startedAt`, `endedAt`, and `occurredAt` were already exact keys. Cost if wrong: a future timestamp key must be added by name.

---

## Implementation Amendments (recorded after execution)

1. **The handshake payload's `protocolVersion` accepts any positive integer; the server enforces the supported version.** Task 1 specified `z.literal(BRIDGE_PROTOCOL_VERSION)`, which makes a version-2 handshake unparseable and forces the server to detect a mismatch with a loose pre-parse outside the contract path. The contract now validates the SHAPE of a version (`z.number().int().positive()`) and the server owns the POLICY: after the token check it compares the version against `BRIDGE_PROTOCOL_VERSION` and answers `unsupported` on a mismatch. The two changes land together — changing only the contract would make the bridge accept version-2 handshakes. Cost if wrong: one contract field and one server comparison.
2. **The bridge owns its session directory.** `main.ts` no longer infers the session directory from the socket path's parent: `--socket /tmp/bridge.sock` would have made the bridge chmod `/tmp` to `0700`. The bridge takes `--session-dir <path>` (default: a per-user directory under the OS temp dir) and requires the socket to live inside it. Cost if wrong: one CLI flag.
