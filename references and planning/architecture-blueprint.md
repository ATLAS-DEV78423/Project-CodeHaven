# Co-Session IDE — End-to-End Architecture Blueprint

**Status:** planning baseline, not implementation authorization  
**Working name:** **Co-Session IDE** (descriptive codename only; not trademark/domain cleared)  
**Product:** a familiar VS Code-derived desktop IDE for people and locally run coding agents to collaborate in shared, Git-backed sessions.

## Executive recommendation

Build a thin, branded VS Code fork plus a separate collaboration platform monorepo. Keep the editor close to upstream. Put product behavior in a bundled first-party extension and a local companion process; put identity, session metadata, shared planning, presence, and durable activity in a hosted backend. Run OpenCode, Codex, and Claude Code on each participant’s computer, under that participant’s own installation, account, and approvals.

Do **not** make the cloud server the source-code filesystem, run agents on the server, or attempt live byte-by-byte shared editing in the first release. Each person has a local clone and a dedicated session worktree. Git-backed snapshots move code; collaboration events move coordination state. Peers review and apply snapshots using base-aware three-way integration. Conflicts remain visible and recoverable—never silently overwritten.

This is feasible, but the hard parts are trust boundaries, provider-specific agent control, reliable Git synchronization, and the ongoing cost of maintaining a VS Code fork. A small, polished first release is practical; “every agent, every Git host, every VS Code feature, instant conflict-free shared work” is not.

## Name decision

Use **Co-Session IDE** as the internal working name for planning and repository placeholders. It describes the differentiator without implying that a consumer brand is available. A quick scan found direct product overlap around names such as Sesh, Weft, and CrewCode; do not adopt a public brand until a proper trademark, company-name, domain, package, and marketplace review is complete. Name validation is a launch gate, not a coding dependency.

## Product boundary and core concepts

- **Workspace:** a repository plus its members, role policy, default branch, and Git remote configuration. Source files remain in each participant’s local checkout and in the user-selected Git host.
- **Session:** one collaboration task against one repository, with a shared goal, shared plan, one session base commit, shared activity, and lifecycle (`draft → active → review → completed/archived`).
- **Lane:** one participant’s private agent conversation and local execution context. The lane owner controls the local agent and terminal. A lane shares only explicitly published task artifacts and status; private provider transcripts are not automatically exposed to teammates.
- **Plan step:** a shared work item with owner, status, relevant paths/symbols, dependencies, and notes. Assignment is coordination, not a hard filesystem lock.
- **Memory item:** an explicit, reviewable project fact or decision, anchored to files/symbols/commit, with author, source, confidence, and staleness state. Memory is not a hidden dump of chat logs.
- **Snapshot:** an immutable Git commit/tree identifier sent through a session-specific Git ref or supported provider transport. A snapshot always records its base commit and author/device.
- **Presence:** ephemeral online/active state; not durable project history.

The primary experience is a Mission Control view inside a familiar editor: people, lanes, agent state, plan, path-overlap warnings, activity, comments, reviewable changes, and explicit apply/merge actions. The IDE remains useful as a normal editor when collaboration is offline.

## Architecture at a glance

```text
Desktop A                                                      Desktop B
┌────────────────────────────┐                               ┌────────────────────────────┐
│ VS Code-derived editor      │                               │ VS Code-derived editor      │
│  First-party Collab ext.    │                               │  First-party Collab ext.    │
│  Local Agent Bridge         │                               │  Local Agent Bridge         │
│  Local Index (SQLite)       │                               │  Local Index (SQLite)       │
│  Session Git worktree       │                               │  Session Git worktree       │
└──────────────┬─────────────┘                               └──────────────┬─────────────┘
               │ HTTPS + WebSocket; metadata/events only                    │
               └──────────────────────┬─────────────────────────────────────┘
                                      ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Backend modular monolith                                                 │
│ Auth / Workspace / Invite / Session / Plan / Memory / Activity / Git sync│
│ PostgreSQL durable state + authenticated realtime fanout                 │
└──────────────────────────────────────────────────────────────────────────┘
                 ▲
                 │ Git fetch/push of session refs (source remains Git-backed)
                 ▼
          User-selected Git remote (initially one tested provider)
```

**State authority:** PostgreSQL is authoritative for team/session coordination. Git is authoritative for source history. Each local index is authoritative only for its own derived, rebuildable data. Local agent/provider state remains local unless the user explicitly shares an artifact. WebSocket events notify clients; they are not the durable log of record.

### Recommended deployment shape

Start with a **modular monolith**, not microservices: TypeScript/Node API, PostgreSQL, an authenticated WebSocket/realtime layer, and object storage only if transcript/artifact retention is later justified. Use a managed auth/database/realtime service if it satisfies authorization, portability, data residency, and deletion requirements; keep domain rules in application modules rather than burying them in vendor-specific triggers. Use a transactional outbox for durable events that must be broadcast. Use Redis only when measured fanout/job requirements justify it.

The local desktop component is a VS Code extension plus a narrowly scoped local companion process where PTY/process control or Git operations require it. Keep commands, credentials, local file access, agent execution, indexing, and approvals on the user’s machine. The extension should use VS Code workspace APIs when possible rather than assuming ordinary disk paths; extension APIs support workspace file events and virtual filesystem abstractions ([VS Code API](https://code.visualstudio.com/api/references/vscode-api), [virtual workspaces](https://code.visualstudio.com/api/extension-guides/virtual-workspaces)).

## Local codebase indexing engine

### Product decision

The index is **local-first, incremental, private, rebuildable, and initially lexical/symbolic**. It exists to provide useful code context to a participant’s local agent and to detect likely task overlap. Do not upload whole repositories or make cloud embeddings a prerequisite. Do not build a general web-scale vector database before retrieval quality demonstrates the need.

### Data flow

1. On workspace open, resolve the repository root and read the current Git tree/HEAD. The indexer applies ignore rules, editor watcher exclusions, configured product exclusions, size/binary limits, and secret-path exclusions.
2. Enumerate candidate source files. Use VS Code workspace APIs/watchers where available; perform a full scan only on first use, watcher gaps, or detected index corruption.
3. Store file identity, relative path, content hash, language, size, and indexed revision locally. Never follow arbitrary symlinks outside the workspace root by default.
4. Parse supported languages with Tree-sitter for declarations, definitions, imports, and basic symbol relationships. Tree-sitter is designed for incremental parsing and malformed/in-progress source ([Tree-sitter](https://tree-sitter.github.io/)). Unsupported syntax still gets lexical indexing.
5. Store searchable text and symbols in per-workspace SQLite; use FTS5 for lexical retrieval ([SQLite FTS5](https://www.sqlite.org/fts5.html)). Keep schema/version and parser versions so upgrades trigger controlled reindexing.
6. For a query, combine exact path/name matches, FTS ranking, symbol/path scope, and recent session files. Return bounded excerpts with file path, line range, revision/hash, and reason for selection.
7. Context assembly rechecks hashes before sending excerpts to an agent. If stale, refresh the changed file or omit it and report that it was stale.
8. On close, stop watchers/workers. Index files live in editor-managed local extension storage and can be deleted/rebuilt.

### Index data model (local SQLite)

- `workspace_meta`: schema version, canonical workspace identifier, current HEAD, last full scan, parser/index build.
- `files`: normalized relative path, content hash, language, byte length, last indexed timestamp, Git state.
- `file_text`: normalized searchable content or bounded chunks; no secrets intentionally stored beyond local source-derived cache.
- `symbols`: stable local ID, path, name, kind, qualified name, start/end row, content hash.
- `edges`: import/reference/containment edges where parser support is reliable; edge confidence and source revision.
- `fts_content`: FTS5 index over path, symbol text, and selected source chunks.
- `index_jobs`: resumable per-file processing state and retry count.

Treat the database as a disposable cache, not as a shared-memory channel. Do not put this SQLite file in the repository or push it to Git.

### Indexer module seam

```ts
interface RepositoryIndex {
  open(workspace: WorkspaceIdentity): Promise<IndexStatus>;
  update(changes: FileChange[]): Promise<IndexUpdateResult>;
  search(query: SearchQuery): Promise<SearchHit[]>;
  getSymbol(id: SymbolId): Promise<SymbolRecord | undefined>;
  status(): Promise<IndexStatus>;
  close(): Promise<void>;
}
```

`WorkspaceScanner`, `IgnorePolicy`, `LanguageParser`, `LocalIndexStore`, `SearchRanker`, and `ContextAssembler` are internal implementations behind this small interface. Parser plugins are adapters; an agent provider must not depend on a particular parser. Unit tests use temporary repositories and deterministic parsers; performance tests include large and pathological repositories.

### Index safety and quality rules

- Honor `.gitignore`, `.ignore`, product exclusions, and `files.watcherExclude`; expose a previewable exclusion setting.
- Default-exclude secrets/config credentials, generated/vendor/build folders, binaries, large files, and `.git`; enforce maximum file and query-context sizes.
- Redact likely secrets before excerpts enter agent prompts or shared artifacts; never upload raw indexed content by default.
- Avoid reading paths outside the resolved workspace via traversal, symlink, junction, or case-normalization tricks.
- Watcher events are hints, not a transaction log. Debounce, detect missed events, and reconcile with hashes/Git HEAD.
- Retrieval is explainable: show why a snippet was included and let users inspect/remove it from context.
- Add embeddings only after a benchmark establishes a measurable gap over lexical + symbol retrieval; keep embeddings local by default and make model/provider, telemetry, deletion, and upload policy explicit.

## Agent adapter architecture

### Common contract

Define a narrow agent interface and capability manifest; do not pretend all CLIs have identical behavior.

```ts
interface AgentAdapter {
  id: "opencode" | "codex" | "claude-code";
  detect(): Promise<Availability>;
  capabilities(): AgentCapabilities;
  start(input: AgentStartInput): Promise<AgentRunHandle>;
  send(handle: AgentRunHandle, input: AgentMessage): Promise<void>;
  stop(handle: AgentRunHandle): Promise<void>;
  events(handle: AgentRunHandle): AsyncIterable<AgentEvent>;
}
```

Capabilities explicitly declare structured event streaming, approvals, cancellation, session resume, hooks, model selection, and transcript export. Implement adapters against official documented interfaces where available; fall back to a local PTY only for capabilities that cannot be driven through a stable API, with clear “limited integration” labeling.

- **OpenCode:** preferred first adapter. Its server exposes sessions and event streams; its ACP mode provides an editor-facing protocol ([OpenCode server](https://docs.opencode.ai/docs/server/), [OpenCode ACP](https://docs.opencode.ai/docs/acp/)). Validate real event/approval semantics and supported versions before locking the contract.
- **Codex:** prefer the supported Codex app-server/harness interface where available; keep the process and approval UI local. Do not rely on undocumented terminal output parsing. Codex uses repository instruction files such as `AGENTS.md` ([Codex harness overview](https://openai.com/index/unlocking-the-codex-harness/), [Codex workflows](https://developers.openai.com/cookbook/examples/codex/iterating-development-workflows-with-codex)).
- **Claude Code:** use documented CLI and hooks for local status/tool activity; do not capture or publish private transcripts without explicit policy and user consent ([Claude Code hooks](https://docs.anthropic.com/en/docs/claude-code/hooks)).
- **Generic agent:** allow opening a terminal and reporting manual “working/blocked/done” state, but do not promise shared task injection, approval controls, or structured tool events.

### Context and privacy boundary

The extension builds each prompt from a deliberate context package: user’s prompt; shared session goal and approved plan; project instructions (`AGENTS.md`, `CLAUDE.md`, OpenCode rules as relevant); current lane state; relevant local index hits; approved memory; and optionally a bounded, explicitly shared activity summary. The participant’s private agent transcript, shell output, environment variables, credentials, and unshared files stay local. The context builder records a local manifest of included file hashes and memory IDs for traceability, not source text in the cloud.

Project instructions remain the repository’s own files, respected by each provider. Do not rewrite provider-native instruction files or automatically inject another provider’s hidden configuration. Shared context is a portable, human-readable session brief/plan and explicit memory references.

### Shared context freshness

Memory item has `{id, text, kind, source, author, createdAt, anchors[], basedOnCommit, status}`. Anchors include repo-relative path plus symbol or line range and content hash. On file change, rebase, or commit mismatch, mark memory `possibly_stale`; a local resolver checks whether the anchor still exists. Only an owner/editor can confirm, edit, or retire a shared memory item. Context Assembly excludes stale items unless the user explicitly includes them.

## Multi-user code synchronization and no-overwrite policy

### Setup and isolation

Each participant authenticates to the same workspace and opens a local clone. The app verifies repository identity using Git remote/HEAD metadata and user confirmation; it does not upload source to establish identity. A session creates a named local worktree for each lane/session on the session base commit. One lane should have one writer at a time unless the user knowingly runs multiple agents in isolated worktrees.

Use Git worktrees for local isolation rather than sharing one writable checkout across agents ([Git worktree](https://git-scm.com/docs/git-worktree)). A plan can assign different lanes paths/symbols, but ownership is advisory.

### Snapshot propagation

1. Watch local filesystem/Git state. Coalesce changes; never push every keystroke.
2. Before publishing, show what will be shared and exclude ignored files, secrets, build artifacts, and untracked files unless the user approves them.
3. Create a local snapshot commit/tree against known base `B`; record lane, author, device, and session. Publish to an isolated session ref with compare-and-swap/lease semantics where the Git provider supports it.
4. Emit a durable `snapshot.published` event containing ref, commit/tree ID, base, and metadata—not source contents—to authorized workspace members.
5. Peers fetch snapshot, validate workspace/ref/session membership and base ancestry, and calculate three-way merge `base + peer local + incoming` in a separate worktree.
6. If clean, show incoming file list/diff and let the peer accept/apply (or enable a documented policy for automatic application only to a clean isolated session worktree). If conflicted, preserve both versions, show a conflict and choices, and allow manual resolution or a merge tool.
7. Record accepted application/merge result as a new Git commit and event. Never mutate the user’s default branch or a currently dirty shared editor checkout implicitly.

**Source code route:** Git remote refs, not backend database rows. The backend coordinates and authorizes the operation but does not relay blobs. Implement one Git host first and verify ref permissions, push/fetch behavior, branch protection, credential flow, and revocation before claiming support. If the host cannot safely support session refs, use a user-controlled branch namespace with explicit cleanup. Avoid custom shadow refs as a universal assumption.

### Concurrency and overlap

- Track active file paths and planned paths per lane, with last-seen timestamps and TTL; broadcast warnings when a second lane targets the same path.
- Use path overlap plus index-derived symbol/import adjacency for a better warning; label confidence and avoid blocking valid work.
- Optional short-lived advisory lease can indicate “editing” or “agent writing”; lease expiration cannot lose source data.
- Require the agent bridge to use its lane worktree. A provider adapter may offer pre-write hooks/approvals, but the app cannot enforce write policy for arbitrary external tools that bypass its adapter.
- Resolve the real risk—lost updates—through isolated worktrees, immutable snapshots, base tracking, three-way merge, and preserved conflict sides, not a pretend global file lock.

## Backend modules and responsibilities

Modules are deep: each owns invariants and persistence behind a small interface. Keep provider and vendor-specific logic in adapters.

| Module | Owns | Key operations / seam |
|---|---|---|
| Identity & Access | Users, devices, workspace membership, roles, revocation | `authorize(actor, action, resource)`; fail closed |
| Invitations | Single-use, expiring, hashed invite codes and acceptance | create/revoke/accept; never store raw join secret |
| Workspace | Repo identity, Git host metadata, members, policies | create/update/verify repository link |
| Session | Lifecycle, participants, lanes, base commit | create/join/leave/pause/complete |
| Planning | Goal, steps, assignments, dependencies, status history | versioned mutations with optimistic concurrency |
| Presence | Online state, active lane/file, heartbeat | ephemeral broadcast; no durable correctness dependency |
| Activity | Ordered durable event timeline; outbox | append idempotent event; cursor-based replay |
| Comments | Conversation and anchored comments on plan/files/diffs/events | create/edit/resolve; anchor validity |
| Memory | Explicit facts/decisions and source anchors | propose/approve/stale/refresh/archive |
| Snapshot Coordination | Ref grants/metadata, base OIDs, apply/merge records | authorize publication; record snapshot; no blobs |
| Agent Catalog | Locally detected adapters/capabilities and lane status | advertise non-secret status; never start cloud agents |
| Notifications | In-app notification preferences and delivery | derive from durable events; retry safely |
| Audit & Retention | Access/security events, deletion policies | redact exports, expire/delete records, report completion |

### Core durable records

Use UUID/ULID IDs, UTC timestamps, workspace scoping, soft-delete only where a retention/legal reason is defined, and explicit schema versioning.

- `users`, `devices`, `workspaces`, `memberships`, `repository_links`, `invites`
- `sessions`, `session_participants`, `lanes`, `plans`, `plan_steps`, `step_dependencies`
- `activity_events` (sequence/cursor, actor, type, resource, minimal payload, idempotency key)
- `comments`, `memory_items`, `memory_anchors`
- `snapshot_records` (base/ref/commit/tree, author/device, visibility, state), `apply_records`, `merge_records`
- `presence_leases` (ephemeral store, TTL), `outbox_events`, `audit_events`

Store event payloads as typed, versioned, minimal JSON. Never store provider API keys, environment variables, full repository contents, raw invite codes, or agent transcripts by default. If transcript persistence is later added, document encryption, who can read it, consent, retention, export, and deletion separately; encrypted storage is not end-to-end encryption if the service can decrypt it.

## External API and event contract

All commands require authenticated actor, workspace membership, resource scope, idempotency key for retryable writes, and optimistic version for shared mutable records. Version the API and event payloads.

**Commands (initial):** create/revoke/accept invite; create/join/leave session; update plan/step; publish snapshot metadata; record apply/merge result; publish/approve/retire memory; create/resolve comment; acknowledge event cursor.

**Durable event envelope:** `{eventId, workspaceId, sessionId?, sequence, type, schemaVersion, actorId, occurredAt, payload}`. Persist first, then broadcast via outbox. Clients dedupe by `eventId`, order by `sequence`, and recover gaps by fetching events after their last cursor.

**Ephemeral events:** presence heartbeat, cursor/active-file hints, agent-state updates. These may be dropped and must expire; they must never contain prompt text or source content unless explicitly shared.

**Realtime:** authenticated channels are workspace/session scoped; authorize both subscription and publish. Supabase Realtime is one possible managed transport, not a substitute for domain authorization ([authorization docs](https://supabase.com/docs/guides/realtime/authorization)). Persist important state in PostgreSQL; presence and broadcasts are transient.

## Invite, role, and trust flow

1. Owner generates a random high-entropy, single-use invite with role ceiling, optional email/domain restriction, expiration, and seat cap.
2. Store only a cryptographic hash of the token. Display/copy raw code once; never put it in analytics or logs.
3. Invitee authenticates, enters code, receives a preview of workspace/repository identity and requested role, explicitly accepts.
4. Server atomically checks expiry/revocation/usage and membership policy; adds membership and consumes invite.
5. Owner can revoke membership immediately; all sockets and future snapshot operations reauthorize. Client disconnect is not the security control.

Initial roles: Owner (manage workspace/members/policy), Editor (participate, plan, publish/apply), Commenter (comment/view), Viewer (read-only). Session-level participants can narrow but not exceed workspace permission. Define access by action/resource matrix and test every mutation route.

## Security, privacy, and reliability requirements

- Local execution by default; user's own provider accounts and Git credentials; no server-side agent execution in MVP.
- TLS; strong session/device token handling; refresh/revoke; secrets in OS credential store, never workspace settings or logs.
- Workspace/session row-level authorization for every query and socket; test cross-tenant reads and writes.
- Rate-limit invite attempts, session creation, comments, and event fanout; prevent replay and idempotency collisions.
- Treat repository text, agent output, links, filenames, and comments as untrusted input; prompt injection warnings and secret redaction at context boundaries.
- Restrict local process launch to user-approved executable/arguments; show command/cwd; no silent shell execution. Handle workspace trust using VS Code’s Workspace Trust model ([guide](https://code.visualstudio.com/api/extension-guides/workspace-trust)).
- Define deletion/export and data-retention controls before public beta. Presence expires quickly; metadata retention is explicit; source is not held by the app server.
- Offline queue may retain bounded metadata commands locally; do not queue destructive changes blindly. On reconnect, replay idempotently and surface conflicts.
- Observability logs IDs, timings, result codes, and counts only—no source, prompts, invite tokens, secrets, or full provider output.
- Backup PostgreSQL and test restoration; track migration rollback/forward strategy; handle realtime disconnect, Git push rejection, bad credentials, disk full, malformed index, and app upgrade mid-session.

## Repository and code organization

Maintain two repositories to avoid turning product code into long-lived changes throughout upstream VS Code:

1. **`co-session-editor`** — fork of `microsoft/vscode`, kept close to upstream. First-party extension is developed separately and bundled as a pinned artifact. Core fork patches only for unavoidable product branding/build distribution or integration gaps not supportable through extension APIs. Keep an upstream merge cadence and patch inventory.
2. **`co-session-platform`** — pnpm TypeScript monorepo for extension, local bridge, API, contracts, indexer, adapters, and tests. Pin and CI-test against supported editor commits/versions. Do not vendor all VS Code source into the platform monorepo.

Suggested platform layout:

```text
co-session-platform/
  apps/
    desktop-extension/       # editor UI, commands, views, status, settings
    local-agent-bridge/      # local process/PTY, Git worktrees, OS keychain boundary
    api/                     # HTTP/WebSocket entrypoints and composition root
  packages/
    contracts/               # versioned schemas, events, validation
    auth-client/             # desktop auth/session token client
    collaboration-domain/    # session/plan/memory/comment rules
    git-sync/                # provider adapter, snapshots, merge/apply orchestration
    index-core/              # scanner, parser interfaces, SQLite index, retrieval
    agent-core/              # common adapter contract and capability model
    agent-opencode/           # OpenCode adapter
    agent-codex/              # Codex adapter
    agent-claude-code/        # Claude Code adapter
    context-core/             # context assembly, freshness, redaction, budgets
    db/                       # migrations, repositories, test fixtures
  tests/
    integration/              # real DB/realtime/Git host fixtures
    e2e/                      # two clients + backend + temporary Git remote
  docs/
    architecture/             # ADRs, threat model, provider compatibility matrix
```

Keep API DTOs out of database models. Each domain module exposes operations, not raw table access. `contracts` validates at runtime on both ends. `git-sync` abstracts a specific Git host; `agent-*` adapt provider differences; `index-core` never imports collaboration UI or server packages.

## MVP: what to build—and exclude

### MVP includes

- Branded editor shell based on an upstream VS Code build; ordinary editing, terminal, source control, extensions, and debugging remain intact.
- Sign-in, workspace, member roles, expiring invite link/code, revocation.
- Session creation, shared goal/plan, lane ownership/status, activity stream, comments, explicit memory notes.
- OpenCode, Codex, and Claude Code local detection/launch/status integrations with clearly different capability levels; agent credentials remain local.
- Local code index MVP: ignore-aware scanning, incremental indexing, Tree-sitter symbols for a small priority language set, SQLite FTS5, explainable retrieval, bounded prompt excerpts.
- Per-lane/session Git worktrees and one tested Git provider’s snapshot branch/ref workflow; reviewable incoming diffs and conflict preservation.
- Realtime people/lane/plan/activity updates, reconnect and replay.
- Actionable overlap warnings; no hard path locks.
- Basic deletion, logging redaction, and cross-tenant security coverage.

### Explicitly out of MVP

- Server-hosted agents, shared provider keys, arbitrary agent plugins with full write access, or claims of universal agent compatibility.
- Cloud code indexing/embeddings, automatic upload of source, automatic transcript sharing, full remote IDEs, browser clients, and virtual workspaces.
- CRDT/co-editing or same-file simultaneous keystroke mirroring.
- Supporting every Git host, self-hosted host, every language, or every extension marketplace from day one.
- Automatic cross-lane task decomposition or autonomous merge. Start with human-approved plans and merges.
- Claims of E2E encryption unless key custody makes it technically true and independently reviewed.

## Risks and decision gates

| Risk | Why it matters | Mitigation / gate |
|---|---|---|
| VS Code fork maintenance | Build/rebrand patches and marketplace policy can drift | Prototype branding/distribution early; keep patch count tiny; decide whether a VS Code-compatible distribution or extension-first product is sufficient. VS Code code is MIT-licensed ([license](https://github.com/microsoft/vscode/blob/main/LICENSE.txt)); marketplace service terms are separate and must be checked before distribution. |
| Provider API churn | CLI output/protocols vary; all agents cannot be equal | Capability manifests, versioned adapters, pinned compatibility matrix, contract tests; use official structured protocols over PTY parsing. |
| Git host ref limits | Session ref pushes/permissions may not work consistently | Pick one Git host based on prototype; test credential and branch rules before committing to design. |
| Concurrent writes | A user can lose work if shared checkout/apply logic is unsafe | Isolated worktrees, immutable snapshots, base commit, merge preview, preserve conflicts, recovery tests. |
| Privacy misrepresentation | Shared context/activity can reveal code or private reasoning | Publish data-flow map; explicit sharing; metadata-only events; user-controlled context manifest; never label service-readable ciphertext “E2E”. |
| Index cost and false relevance | Index can be expensive and inject misleading context | Lexical/symbol baseline; retrieval benchmark; show source/reason; bounded context; embeddings only on evidence. |
| Agent prompt injection / local execution | Repo content and CLI agents can execute arbitrary tools | Workspace Trust, user approvals, isolated worktrees, allowlisted launch config, no silent cloud execution. |
| User assumes instant shared file system | Git snapshots are near-real-time but not keystroke collaboration | Use clear “snapshot shared / incoming / apply / conflict” states. Don’t promise instant atomic mirroring. |
| Multi-host testing burden | OS process, path, filesystem case, watcher differences | Windows/macOS/Linux CI; start supported OS matrix intentionally; test watcher loss and path normalization. |

## Evidence and references

- Inspiration/product concepts: [Amoeba Product](https://useamoeba.com/#product), [Workspaces](https://useamoeba.com/docs/concepts/workspaces), [Live sessions](https://useamoeba.com/docs/collaboration/live-sessions), [Git repositories](https://useamoeba.com/docs/git/repositories), [Members/security](https://useamoeba.com/docs/admin/members).
- Editor platform: [VS Code license](https://github.com/microsoft/vscode/blob/main/LICENSE.txt), [VS Code API](https://code.visualstudio.com/api/references/vscode-api), [Virtual workspaces](https://code.visualstudio.com/api/extension-guides/virtual-workspaces), [Workspace Trust](https://code.visualstudio.com/api/extension-guides/workspace-trust), [VSCodium extension marketplace constraints](https://github.com/VSCodium/vscodium/blob/master/docs/extensions.md).
- Agents: [OpenCode server](https://docs.opencode.ai/docs/server/), [OpenCode ACP](https://docs.opencode.ai/docs/acp/), [OpenCode rules](https://docs.opencode.ai/docs/rules/), [Codex harness](https://openai.com/index/unlocking-the-codex-harness/), [Codex `AGENTS.md` workflow](https://developers.openai.com/cookbook/examples/codex/iterating-development-workflows-with-codex), [Claude Code hooks](https://docs.anthropic.com/en/docs/claude-code/hooks).
- Local collaboration primitives: [Git worktrees](https://git-scm.com/docs/git-worktree), [Tree-sitter](https://tree-sitter.github.io/), [SQLite FTS5](https://www.sqlite.org/fts5.html), [Supabase Realtime authorization](https://supabase.com/docs/guides/realtime/authorization).
- Comparable products to check during positioning: [Sesh](https://sesh.host/), [Weft](https://weft.im/), [CrewCode](https://github.com/OnPoint-Dev-Tools/crewcode), [Junction](https://junctionpanel.dev/). This is a non-exhaustive competitive scan, not a market-size study.

