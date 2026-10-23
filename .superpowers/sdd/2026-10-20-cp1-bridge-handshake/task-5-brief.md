### Task 5: Integration suite — the handshake and command matrix

**Files:**
- Create: `tests/integration/bridge/handshake.test.ts`
- Modify: `tests/integration/package.json` (add the two workspace dependencies)

**Interfaces:**
- Consumes: `@codehaven/contracts`, `@codehaven/local-agent-bridge`, `@codehaven/desktop-extension`.
- Produces: the CP1 exit-gate evidence for the bridge — an end-to-end run of a real bridge process with a real client.

- [ ] **Step 1: Write the test**

`tests/integration/bridge/handshake.test.ts` — the suite starts the REAL bridge as a child process (`node apps/local-agent-bridge/src/main.ts --session-dir <tempdir> --socket <tempdir>/bridge.sock --workspace <tempdir>` — the socket must live inside the session directory), waits for its session file, and drives it with the real client:

- The bridge writes a session file with mode `0600` inside a directory with mode `0700`, and the file validates against `bridgeSessionFileSchema`.
- A valid handshake succeeds and returns the approved workspace.
- A wrong token is rejected with `unauthorized` and the connection is closed.
- A protocol version mismatch is rejected with `unsupported`.
- An unauthenticated command is rejected with `unauthorized`.
- A malformed frame is rejected with `invalid_request` and the connection survives.
- A launch inside the workspace succeeds; a launch outside it is rejected with `invalid_request`.
- The token never appears in the bridge's stdout or in any logged line: assert that the session file's token string is not present in the bridge's captured stdout/stderr.
- A literal shell-metacharacter argument reaches the child as one literal argument and is never interpreted: launch `process.execPath` with `["-e", "require('fs').writeFileSync(process.argv[1], process.argv[2])", "<file-inside-the-workspace>", "a; rm -rf /"]`, then assert the file exists and its contents are exactly `a; rm -rf /`. The child writes what it received to a file inside the approved workspace, so the test needs no output channel from the bridge.
- Restarting the bridge produces a new session file with a different token, and the old token is refused.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test "tests/integration/bridge/*.test.ts"`

Expected: FAIL — the dependencies are not yet wired into `tests/integration/package.json`.

- [ ] **Step 3: Wire the dependencies and make the test pass**

Add to `tests/integration/package.json`:

```json
"dependencies": {
  "@codehaven/contracts": "workspace:*",
  "@codehaven/desktop-extension": "workspace:*",
  "@codehaven/local-agent-bridge": "workspace:*"
}
```

Run `pnpm install` so the workspace links exist, then run the test and fix what fails.

- [ ] **Step 4: Run the checks**

Run: `node --test "tests/integration/bridge/*.test.ts" && pnpm typecheck && pnpm test && pnpm test:integration && pnpm lint && pnpm format:check && pnpm build`

Expected: everything exits 0.

- [ ] **Step 5: Commit**

```bash
git add tests/integration pnpm-lock.yaml
git commit -m "test(bridge): cover the handshake and command matrix end to end"
```

---

