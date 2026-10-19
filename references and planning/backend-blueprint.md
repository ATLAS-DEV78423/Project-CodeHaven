# Collaborative Agent IDE: Backend Blueprint

## 1. Product decision

Build a cloud coordination backend with a small local connector inside the editor. The backend coordinates people, tasks, project decisions, and agent activity. Coding agents run on each user's computer against that user's local checkout. Git remains the mechanism for moving code between users.

This gives the team a shared work surface without turning the service into a remote code execution platform or requiring source code and full agent transcripts to be uploaded. “Shared project memory” means deliberate team decisions, project guidance, and task context; it does not mean silently pooling private chats.

## 2. Architecture

```text
Desktop IDE / VS Code extension
  ├── Agent adapters: OpenCode, Codex, Claude Code
  ├── Local session supervisor
  ├── Local workspace + Git worktrees
  └── HTTPS API + authenticated WebSocket
              │
              ▼
Collaboration backend (modular monolith)
  ├── Identity, projects, memberships, invitations
  ├── Tasks, comments, decisions, project guidance
  ├── Agent session registry and activity ingestion
  ├── Authorization, audit trail, notifications
  └── Realtime event publisher
              │
              ├── PostgreSQL (durable state)
              ├── Realtime channels (presence + low-latency events)
              └── Object storage (later: explicitly shared attachments)
```

### Decisions

- **Backend shape:** one modular API service and one PostgreSQL database. Do not start with microservices, a separate event broker, vector database, or Kubernetes.
- **Deployment:** use a managed Postgres/auth/realtime platform for the first release. Supabase is a practical implementation choice because it combines these capabilities and supports authorization policies for realtime channels. Keep business rules in versioned SQL migrations and the API so moving providers remains possible.
- **Realtime:** use private project channels for online presence and transient activity. Persist all important user actions and state changes to Postgres before broadcasting. Realtime is a notification path, not the database of record.
- **Code movement:** ordinary Git remotes, branches, and pull requests. The collaboration backend records branch/commit metadata but does not sync source files.
- **Agent execution:** local only for MVP. The desktop connector starts, observes, and stops local agents; the cloud service never receives users’ model credentials and never executes agent commands.
- **Shared context:** project guidance, decisions, task descriptions, and explicitly shared messages only. No automatic transcript sharing.

Supabase Realtime offers presence and broadcast, and its authorization model can scope private channels using row-level policies. It also documents that authorization may remain cached for a live connection until refresh or token expiry, so membership revocation must expire quickly and be enforced by the application as well. [Realtime](https://supabase.com/realtime) · [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization)

## 3. Components and ownership

### Desktop connector

The connector owns local concerns: discovering the open workspace, securely launching the selected agent, receiving agent events, tracking local Git worktrees, and sending minimal activity to the backend. It stores agent credentials locally using the operating system credential store and keeps a local queue of unsent events for reconnects.

Each agent adapter maps its native events into a small common vocabulary: `session_started`, `status_changed`, `progress_summary`, `approval_waiting`, `files_changed`, `session_finished`, and `session_error`. Preserve native event details locally; send only fields the team UI needs. Do not pretend that all agents expose the same controls. Show unsupported actions as unavailable.

OpenCode has a server API with session status, diffs, permissions, and an event stream, making it a good first adapter. Codex’s App Server exposes thread/turn lifecycle, streamed items, and approval interactions. Claude Code should be integrated through its supported local SDK/hooks interface after validating which events and controls are available. [OpenCode server](https://docs.opencode.ai/docs/server/) · [Codex App Server](https://openai.com/index/unlocking-the-codex-harness/) · [Claude Code hooks](https://docs.anthropic.com/en/docs/claude-code/hooks)

### Backend API

Use a versioned HTTPS API for writes and queries, plus an authenticated WebSocket/realtime channel for delivery. The API validates membership and role on every mutation. Use short-lived access tokens; never ship service-role/database secrets to the desktop client.

### Database and realtime

Postgres stores durable state, with foreign keys, uniqueness constraints, and row-level authorization. Realtime emits small event envelopes containing event ID, project ID, entity type/ID, event type, version, and timestamp. Clients use event IDs to deduplicate and refetch canonical rows after reconnect.

## 4. Core data model

Use UUID primary keys and UTC timestamps. Every project-owned table includes `project_id` to make authorization checks direct.

| Table | Purpose / key fields |
|---|---|
| `users` | Auth provider identity, display name, avatar metadata. Credentials stay with the identity provider. |
| `projects` | Name, owner, Git remote URL (optional), default branch, archived state. |
| `project_members` | `(project_id, user_id)`, role `owner/member/viewer`, joined/removed timestamps. |
| `invites` | Project, token hash, creator, role granted, expiry, max uses, use count, revoked/accepted state. |
| `tasks` | Title, description, status, creator, assignee, parent task, version, branch name, timestamps. |
| `task_comments` | Task, author, body, created/edited timestamps. Explicitly shared text only. |
| `project_documents` | Small project brief, guidance, and decisions; document type, content, version, author. |
| `agent_sessions` | User, task, provider, local agent session ID, normalized status, worktree/branch label, started/heartbeat/ended timestamps. No tokens or transcripts. |
| `activity_events` | Append-only normalized activity, actor/session/task, event type, safe metadata, event ID, created time. |
| `audit_events` | Membership/invite/role and security-sensitive changes; actor, action, target, timestamp. |

Store file paths as relative paths and filter secrets, home-directory paths, command lines, prompt text, and environment variables before upload. Do not store diffs in the MVP. If teams later request diff previews, make them opt-in and time-limited.

## 5. Main workflows

### Create project and invite

1. An authenticated user creates a project and becomes its owner.
2. The backend creates an invite token with a cryptographically random value. Store only a hash; return the raw token once.
3. Invites expire, are revocable, are scoped to one project and role, and can have a use limit. Acceptance requires authentication and creates membership transactionally.
4. Owners can remove members. Realtime clients must refresh authorization promptly; API access is denied immediately after removal.

### Start and coordinate a task

1. A member creates a task or claims an unassigned task.
2. The connector creates a local Git worktree/branch for the task and launches an agent there.
3. The connector registers an agent session, then sends heartbeats and normalized activity.
4. Other members receive activity and can comment or propose a handoff. Task assignment and reassignment are human actions in MVP.
5. Completion records the branch and optional commit hash. The user pushes or opens a PR using normal Git tooling; teammates review and merge through their existing Git host.

### Reconnect

The connector retries with backoff and replays queued events using stable event IDs. The API accepts each event idempotently. On reconnect, clients fetch the current project/task/session snapshot, then resume realtime from the latest event cursor. Presence expires automatically; it is not permanent state.

## 6. API surface

Initial REST routes, all under `/v1`:

```text
POST   /projects
GET    /projects
GET    /projects/{projectId}
PATCH  /projects/{projectId}
POST   /projects/{projectId}/invites
POST   /invites/{token}/accept
DELETE /projects/{projectId}/members/{userId}
GET    /projects/{projectId}/snapshot

POST   /projects/{projectId}/tasks
PATCH  /tasks/{taskId}                 # status/assignee/title/version
POST   /tasks/{taskId}/comments
POST   /projects/{projectId}/documents
PATCH  /documents/{documentId}

POST   /projects/{projectId}/sessions
POST   /sessions/{sessionId}/heartbeat
POST   /sessions/{sessionId}/events    # batch, idempotent
POST   /sessions/{sessionId}/finish
```

Use optimistic concurrency on task/document edits (`version` or `updated_at` precondition) so simultaneous edits do not silently clobber one another. Cap event batch size and payload size. Return canonical state after successful writes.

## 7. Authorization and safety rules

- Every project query and mutation checks active membership. `viewer` can read; `member` can create/update tasks, comments, sessions, and shared docs; only `owner` manages invites, roles, project settings, and deletion.
- Enforce authorization in the API and database policies. Never rely on hidden UI controls.
- Realtime topics are private and project-scoped. Do not broadcast full task descriptions, prompts, diffs, or secrets when IDs plus refetch are sufficient.
- Invite tokens are high entropy, hashed at rest, single-purpose, expiring, rate limited, and revocable. Avoid logging raw invite URLs.
- Session heartbeat expiry marks disconnected agents stale; it does not terminate a local process.
- The cloud backend cannot remotely approve or run local commands in MVP. Approval stays in the agent’s local control surface.
- Provide project export and deletion. Define retention for activity events and deleted accounts before launch.
- Apply rate limits to invite creation/acceptance, event ingestion, comments, and authentication; audit membership and role changes.

## 8. Task and session states

Task state machine:

```text
backlog → ready → in_progress → review → done
                       └──────────────→ blocked
```

Session state is separate:

```text
starting → running ↔ waiting_for_approval → completed
    └──────────────→ failed / disconnected / cancelled
```

Do not equate an agent saying “done” with the task being done. The task reaches `done` only when a human marks it complete or a later explicit team policy says otherwise.

## 9. Implementation sequence

1. **Foundation:** auth, projects, memberships, roles, invite acceptance/revocation, migrations, and database authorization.
2. **Team workspace:** tasks, comments, shared decisions, project snapshot, and realtime presence/activity.
3. **Connector protocol:** local login, project join, heartbeats, idempotent event upload, reconnect, and safe metadata filtering.
4. **OpenCode adapter:** test session lifecycle, approvals, file changes, cancellation, and disconnect recovery end-to-end.
5. **Git isolation:** worktree/branch lifecycle, task-to-branch association, completion and review handoff.
6. **Codex adapter, then Claude Code adapter:** each gets a capability matrix; ship only verified event/control features.
7. **Hardening:** audit/retention/export/deletion, rate limits, observability, load tests, and threat review before public launch.

## 10. Explicitly defer

Do not build a shared remote filesystem, hosted agent execution, automatic task assignment, autonomous agent-to-agent negotiation, semantic/vector memory, transcript synchronization, billing, public project discovery, or custom Git hosting for MVP. These multiply security and operational scope before the core collaboration loop is proven.

## 11. Success criteria for the first pilot

Two users can join one project by invite, see one another online, create and assign tasks, run separate OpenCode sessions in isolated worktrees, see agent status and changed-file paths, reconnect without duplicate activity, comment and hand off work, and merge changes through Git. No source code or agent transcript is uploaded unless a user explicitly shares it. Revoking a member prevents further API access and closes their realtime access within the configured short token lifetime.

## Sources and implementation references

- [OpenCode server API](https://docs.opencode.ai/docs/server/)
- [OpenCode ACP](https://docs.opencode.ai/docs/acp/)
- [Codex App Server architecture](https://openai.com/index/unlocking-the-codex-harness/)
- [Claude Code hooks](https://docs.anthropic.com/en/docs/claude-code/hooks)
- [Supabase Realtime](https://supabase.com/realtime)
- [Supabase Realtime authorization](https://supabase.com/docs/guides/realtime/authorization)
- [VS Code workspace trust](https://code.visualstudio.com/docs/editing/workspaces/workspace-trust)
