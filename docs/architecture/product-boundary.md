# Product boundary

Written 2026-10-23 to satisfy the CP0.1 artifact requirement (roadmap §5). Derived from
`references and planning/development-roadmap-and-checkpoints.md`; every non-obvious claim cites it.
Companions: [`data-flow.md`](./data-flow.md) owns the data-flow map and threat boundaries;
[`mvp-exclusions.md`](./mvp-exclusions.md) owns the enumerated exclusions.

Naming: **Codehaven** is the working product name, **Co-Session IDE** the internal codename. Both are
pending trademark, company, domain, package, marketplace, and app-store clearance; public branding
must not become a coding dependency (roadmap §1.1).

## 1. What the product is

A VS Code-derived desktop IDE where people coordinate local coding agents in shared sessions,
exchange reviewable Git-backed snapshots, and collaborate while the backend holds collaboration
metadata instead of repository source (roadmap preamble, §1.3).

Two people on supported computers can (roadmap §1.2):

| # | Outcome |
|---|---|
| 1 | Sign in and join a workspace through a constrained, expiring invite. |
| 2 | Open the same session and coordinate a human-approved plan. |
| 3 | Run separate local OpenCode, Codex, or Claude Code lanes in isolated worktrees. |
| 4 | See attributable status, presence, comments, and explicitly shared artifacts — without seeing private transcripts by default. |
| 5 | Inspect bounded local context before an agent run. |
| 6 | Publish an immutable Git snapshot for review. |
| 7 | Fetch, preview, apply, or manually resolve incoming changes without losing either side. |
| 8 | Recover from disconnects, retries, provider failure, and interrupted Git operations. |

The normal editor stays useful when collaboration is offline (roadmap §1.2). The MVP is complete only
when CP8 evidence proves the end-to-end loop with real users, real local checkouts, one tested Git
host, and deterministic fake agents in CI — not when the screens exist (roadmap §1.3).

## 2. What "shared" means

"Shared" means **deliberately published and reviewable**, never keystroke-level mirroring
(roadmap §1.2). This is the most load-bearing boundary in the product: nothing becomes visible to
another participant because it happened, only because someone published it.

| Term | Meaning in product copy and events |
|---|---|
| shared | Deliberately published by a participant and reviewable by the others; never implied by local activity (roadmap §1.2). |
| published | An immutable Git snapshot, or an explicitly shared artifact, offered for review (roadmap §1.2 items 4, 6). |
| reviewed | Inspected by another participant, with attributable comments or a decision recorded as session metadata (roadmap §1.2 item 4; §2.2). |
| applied | Incoming changes written into the local checkout after preview, three-way merge, and conflict preservation — never a silent overwrite (roadmap §1.2 item 7; global constraints). |
| merged | A commit combining both sides after explicit resolution, made by the user (roadmap §1.2 item 7; §2.4.4). |
| private | Present on the participant's machine only: source, prompts, transcripts, credentials, shell output, index data (roadmap §2.2). |
| stale | A base or context that no longer matches the current commit, so preview or apply must refuse or re-derive rather than guess (roadmap §2.2; review focus 3). |

Private transcripts are never promoted to shared memory automatically (global constraints).
Vocabulary note: the backend blueprint's "project" is this document's **workspace**; new
product-facing contracts use `workspace` (roadmap §5, CP0.1).

## 3. The privacy boundary

The backend does not receive repository source by default. This is a hard boundary, not a
preference: it is an MVP success criterion (roadmap §1.3), the first failure class under review focus
(roadmap review focus 2), and a non-negotiable constraint in `AGENTS.md`.

| State | Authority | What the backend may receive |
|---|---|---|
| Workspace, session, plan, comment, memory coordination | PostgreSQL | Typed, minimal, workspace-scoped records |
| Source history and snapshot contents | Local Git and the selected Git host | Ref/commit/tree metadata and explicit user-approved Git operations; no ordinary source blobs through the API |
| Search and index data | Participant's local SQLite cache | Nothing by default |
| Agent credentials, shell output, private transcript | Participant machine / provider storage | Nothing by default |
| Presence, active file, transient agent state | Authenticated ephemeral channel with TTL | Minimal status metadata only |
| Durable activity | PostgreSQL append-only event log + outbox | Minimal, redacted event payloads |

(Table restates roadmap §2.2. The full map is in [`data-flow.md`](./data-flow.md).)

## 4. What the product is not

The MVP deliberately excludes server-hosted agents, cloud source storage, transcript pooling,
CRDT co-editing, universal compatibility, autonomous merging, chat-first chrome, billing, public
discovery, custom Git hosting, and browser/remote IDE support (roadmap §1.4) — the enumerated list,
with the wording that governs future requests, is [`mvp-exclusions.md`](./mvp-exclusions.md).

## 5. Trust boundaries in the runtime topology

Only metadata and deliberately published artifacts cross from a desktop to the collaboration
platform (roadmap §2.1 diagram, §2.2).

| Boundary | Direction | What crosses | What must not cross |
|---|---|---|---|
| Desktop ↔ collaboration platform | Both, over HTTPS plus authenticated realtime | Workspace-scoped metadata: identity, membership, session/lane/plan/comment/activity, presence with TTL, Git ref/commit/tree identifiers | Repository source or blobs, prompts, private transcripts, provider credentials, shell output, index contents |
| Desktop ↔ user-selected Git host | Both, under the participant's own credentials | Git refs and blobs for isolated session refs | Platform-side credentials; the platform does not act as the Git client |
| Platform ↔ PostgreSQL | Both, internal | Typed records, append-only event log, outbox | — |
| Platform ↔ realtime channels | Outbound notification | Minimal presence and transient status | The durable record of truth: state is persisted before it is broadcast |
| Extension ↔ local agent bridge | Local authenticated IPC | Workspace-bound commands, argument arrays, launch/approval state | Unauthenticated local clients, shell strings, launches outside a trusted workspace |
| Extension/bridge ↔ local index | Read | Bounded, hash-checked, attributable excerpts | Index contents leaving the machine; the index is a disposable private cache, not a sync channel |

Roadmap §2.1 draws the Git host beneath the platform; §2.2 and the CP0 exit gate are authoritative on
what actually crosses, and they put blobs on the desktop↔Git-host path only (roadmap §5, CP0.4).

## 6. What is locked

These decisions are locked for the roadmap (roadmap §2.4). A later design may not quietly reverse
them; a change requires a new ADR (roadmap §4.1).

1. **Modular monolith first.** One TypeScript/Node API and one PostgreSQL database. Redis, brokers,
   microservices, object storage, or Kubernetes arrive only after measured requirements justify them.
2. **Managed platform is an implementation candidate, not the domain boundary.** Business rules,
   schemas, and authorization decisions stay in versioned application modules and migrations, so
   Supabase or any successor can be replaced.
3. **Extension-first product behavior.** Native workbench APIs and the first-party extension plus
   local bridge carry product behavior; a core patch needs an approved ADR proving it is minimal
   (global constraints).
4. **Git is the source movement mechanism.** Per-lane/session worktrees, immutable snapshot records,
   isolated refs, ancestry checks, and three-way merge previews; never auto-apply into a dirty
   default branch.
5. **Capability manifests over provider equivalence.** Every adapter declares detection, start,
   events, send, stop, resume, approval, hooks, model selection, and transcript behavior. Undeclared
   capability is visibly unavailable, never silently simulated.
6. **Lexical/symbolic local retrieval first.** Ignore-aware scanning, SQLite FTS5, bounded excerpts,
   Tree-sitter where useful, and a benchmark before embeddings are considered.

Owner, Editor, Commenter, and Viewer are the canonical role names (global constraints); the
action/resource matrix that defines their behavior belongs to CP2 and is not pre-empted here.

## 7. Status honesty

CP0's documentation gate is only now being satisfied (2026-10-23). This file closes one of its three
artifacts; [`data-flow.md`](./data-flow.md) and [`mvp-exclusions.md`](./mvp-exclusions.md) are being
written alongside it, and the CP0 evidence bundle also expects signed acceptance, the support matrix,
the fork patch inventory, the two spikes, the clickable prototype, and ADRs (roadmap §5).

CP1.1–CP1.4 are implemented, reviewed, and pushed. CP1.5 (editor seam, CI artifact, editor-hosted
smoke tests) and CP2 (identity, workspaces, invitations, roles) are not started (roadmap "Checkpoint
status"). Nothing here should be read as evidence that those checkpoints passed.
