# SDD ledger — plan: docs/superpowers/plans/2026-10-20-cp1-bridge-handshake.md

## Rulings (pre-flight)

- Ruling: the Unix-domain-socket transport is the only implementation in this plan; Windows named pipes are not implemented. The roadmap defers the supported-OS matrix to CP0/CP1.0 decisions, and the transport sits behind the server's `listen(socketPath)` seam. Cost if wrong: a second transport implementation later.
- Ruling: the bridge is a separate long-lived process reached over a socket, not an in-process module. The roadmap requires the extension and the bridge to be separate processes (the extension host is VS Code's, the bridge owns process/Git work). Cost if wrong: the seam would move.
- Ruling: the client lives in `apps/desktop-extension/src/bridge-client/`, matching the roadmap's CP1 file table ("Desktop extension | ... bridge-client/*"), rather than in a new `packages/bridge-client`. It stays free of any `vscode` import so it is testable without VS Code. Cost if wrong: the client would move to its own package.
- Ruling: no environment pass-through in `process.launch` (the payload rejects an `env` field). The roadmap's environment allowlist is CP5.2 work; adding an ungoverned env channel now would be a privacy hole. Cost if wrong: a later schema addition.
- Ruling: a malformed frame does not close the connection; only a failed handshake does. A malformed frame is a client bug, not a credential problem. Cost if wrong: none.
- Ruling: the token is compared in constant time and never logged, echoed in a response, or written anywhere but the 0600 session file. Cost if wrong: none.

Task 1: complete (commits 797ca5c..c244f67, review clean after 1 fix round)
Task 1: fix round 1/5 (3 addressed, 0 open — `*At` suffix replaced with exact timestamp keys, stdout/stderr pinned redacted, response strictness pinned; commit c244f67)
Task 1: Ruling: no `approvedAt` in the logging allow list — the bridge does not need to log it (processId, workspaceId, exitCode, and durations cover the debug need). Add it by name if a future consumer needs it.
Task 1: minor (deferred): `workspaceListResultSchema`, `processLaunchResultSchema`, `processStopPayloadSchema`, `processStopResultSchema`, `gitStatusPayloadSchema` have no direct test.
Task 1: minor (deferred): `BRIDGE_MAX_MESSAGE_BYTES` value is not pinned by a test.
Task 1: minor (deferred): `bridgeResponseSchema.payload` is a free-form record — the response body is validated by the per-command result schema in the client, not by the envelope.
Task 1: minor (deferred, plan-mandated): `handshakeResultSchema.workspaces` may be empty while `bridgeSessionFileSchema.workspaces` requires at least one.

Task 2: fix round 1/5 (2 addressed, 0 open — session file modes enforced + symlink-safe write, paths removed from error messages; commit d8fa5a6)
Task 2: complete (commits c244f67..d8fa5e6, review clean after 1 fix round)
Task 2: Ruling: the symlink-escape rule lives at spawn time, not in the workspace registry — the registry's lexical algorithm is what the plan prescribes for this task. The plan's Task 3 text was amended to state the realpath rule (realpath BOTH the root and the cwd, then compare) so the requirement is owned by code, not by a task report.
Task 2: minor (deferred): the workspace registry's catch around statSync reports "does not exist" for EACCES and ENOTDIR too — a wrong diagnosis at startup, not a security hole.
Task 2: minor (deferred): the session-file write is a rm-then-write pair, not atomic; a symlink planted in that window would be written through. The 0700 directory makes that a same-user race only.
Task 2: minor (deferred): `writeSessionFile` chmods the directory it is given — correct for a bridge-owned private directory, but it widens the blast radius if a caller ever passes a shared directory.
Task 2: minor (deferred): the app tsconfig declares no project reference to packages/contracts; the dependency edge is implicit through the workspace link.
Task 2: minor (deferred): no test pins that two roots get two distinct ids, nor that `cwd === root` is accepted.

Task 3: complete (commits d8fa5a6..e5bb7f9, review clean after 2 fix rounds)
Task 3: fix round 1/5 (8 addressed, 0 open — version policy moved into the server, stop() settles, default switch case, launch log ordering, own session dir, safe shutdown, registry pruning, test timeout; commit 4fa46fb)
Task 3: fix round 2/5 (2 addressed, 0 open — refuse a symlinked or foreign session directory, realpath the socket containment check; commit e5bb7f9)
Task 3: Ruling: the handshake contract accepts any positive integer protocolVersion and the SERVER owns the policy — the contract validates the shape of a version, the bridge decides which versions it supports. The two changes land together.
Task 3: Ruling: the bridge owns a private session directory (`--session-dir`, default a per-user dir under the OS temp dir) and refuses a symlinked or foreign-owned one; the socket must resolve inside it.
Task 3: minor (deferred): a handshake with a non-positive or fractional version is answered `invalid_request` (not `unsupported`) and the connection stays open — the frame is malformed, not an unsupported version.
Task 3: minor (deferred): `process.stop` on a process that already exited answers `not_found` (a consequence of registry pruning) — consistent with the contract's unknown-id rule.
Task 3: minor (deferred): the foreign-ownership test skips unless running as root; a root-free variant would point --session-dir at an existing root-owned directory, but that risks chmod-ing a shared system directory if the check ever regresses — deliberately not adopted.
Task 3: minor (deferred): a TOCTOU window remains between the session directory's lstat/stat and its chmod.
Task 3: minor (deferred): the containment rule is written twice (lexical in the registry, realpath in the server) — they check different roots on purpose.

Task 4: complete (commits e5bb7f9..4e13553, review clean)
Task 4: minor (deferred, plan-mandated): no exports map on apps/desktop-extension — a consumer must import by subpath; add one only if a bare import is needed.
Task 4: minor (deferred): the client's inbound buffer is unbounded while the server caps its own frames — folded into Task 5's dispatch.
Task 4: minor (deferred): the contract-mismatch → `internal` path is implemented but untested — folded into Task 5's dispatch.
Task 4: minor (deferred): the `gitStatus` assertion approves the repository itself, so it cannot distinguish the git toplevel from an echo of the workspace root.
Task 4: minor (deferred): the client test deep-imports apps/local-agent-bridge/src by relative path; the coupling is invisible in the dependency graph.
Task 4: minor (deferred): the client duplicates the package version as a literal default `clientVersion`.

Task 5: fix round 1/5 (2 addressed, 0 open — symmetric client frame cap, attributable containment assertion; commit 3ff97cc)
Task 5: complete (commits 4e13553..3ff97cc, review clean after 1 fix round)
Task 5: minor (deferred): the restart case overwrites the same session.json path, so only the differing token is pinned.
Task 5: minor (deferred): the extension package's exports map points at un-built sources; repoint it at dist/ when the package is genuinely consumed.
Task 5: minor (deferred): the Task 5 commit carries a production source change under a `test:` prefix.
Task 3: fix round 3/5 (1 addressed, 0 open — signal handlers registered before the bridge announces itself; commit 2f45a99)

Final fix wave: 3 blockers (crash restart, Code logging suffix, payload caps vs frame cap) + 4 cheap corrections — commit 44b4bff
Fix wave re-review: 7 findings addressed; 3 new issues (swallowed startup diagnostics, socket hijack, root-length cap) + constant duplication — commit 31c417e
Fix wave re-review 2: 4 findings addressed; 1 narrow socket-ownership hazard — commit ebbbcf0

FINAL STATE
- Full check set green: pnpm lint, pnpm format:check, pnpm typecheck, pnpm test (205 pass, 1 platform skip), pnpm test:integration (19 pass), pnpm test:e2e (0 files, exit 0), pnpm build.
- Branch: feature/cp1-foundation. Not merged — the repo has no remote, so merging is the human's call.
- The plan's Implementation Amendments sections record every spec-over-plan deviation with its cost.
- The SDD workspace is KEPT on purpose: it holds the rulings and the deferred-minor list.
- Environment note: the npm-global pnpm install disappeared when the mise node install was refreshed; the working invocation is `node ~/.local/share/mise/installs/pnpm/11.25.0/dist/pnpm.mjs` (12.14.0). `mise use -g pnpm@11.25.0` would fix the shim but that is a global side effect the controller did not take.

## Rulings (this plan)

- Ruling: the Unix-domain-socket transport is the only implementation; Windows named pipes are deferred. Cost if wrong: a second transport later.
- Ruling: the bridge is a separate long-lived process reached over a socket, not an in-process module.
- Ruling: the client lives in `apps/desktop-extension/src/bridge-client/` (the roadmap's CP1 file table) and stays free of any `vscode` import so it is testable without VS Code.
- Ruling: no environment pass-through in `process.launch`; the payload rejects an `env` field. The roadmap's environment allowlist is CP5.2 work.
- Ruling: a malformed frame does not close the connection; only a failed handshake (bad token, wrong version, unauthenticated command) does.
- Ruling: the token is compared in constant time and never logged, echoed, or written outside the 0600 session file.
- Ruling: the handshake contract accepts any positive integer `protocolVersion` and the SERVER owns the policy. The two changes land together.
- Ruling: the bridge owns a private session directory (`--session-dir`) and refuses a symlinked or foreign-owned one; the socket must resolve inside it.
- Ruling: reconnect = the supervisor calls `connectBridge` again after a restart; cancellation = `process.stop` plus the client's per-request timeout. An always-on reconnecting client belongs to the extension plan, which owns the retry policy.
- Ruling: the `Code` logging allow-list suffix was removed and `exitCode` added as an exact key — the same reasoning the `*At` amendment used.
- Ruling: payload caps are tightened so a legal payload always fits a legal frame, and the client measures the frame before writing it.
- Ruling: a relative `cwd` resolves against the workspace root, not the bridge's working directory.
- Ruling: the bridge removes a stale socket before listening (crash restart) but never removes a socket it did not bind, and never hijacks a live one.
