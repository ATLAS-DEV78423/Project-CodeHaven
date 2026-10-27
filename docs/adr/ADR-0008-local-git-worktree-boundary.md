# ADR-0008: the bridge owns managed local Git worktrees

- **Status:** Accepted
- **Date:** 2026-10-26
- **Deciders:** integration owner for the checkpoint execution plan
- **Amends:** CP6.1–CP6.2 of `docs/superpowers/plans/2026-10-26-checkpoint-based-development.md`

## Context

CP6 requires separate local worktrees so two agent lanes never write the same checkout. The current
bridge exposes only `git.status` and `git.identity`, and the current lane record has no safe
worktree metadata. The backend must coordinate lane state without receiving repository source,
absolute local paths, diffs, or Git command output.

The worktree boundary must also preserve the bridge's existing process guarantees: argument-array
execution, approved-workspace containment, explicit environments, safe errors, and no silent
destructive recovery.

## Decision

### 1. The bridge is the local Git authority

All managed worktree creation, inspection, and removal happens through the authenticated local
bridge. The API and desktop control plane never execute Git directly.

### 2. One managed worktree per lane

Each live lane receives one managed worktree created from the session's known base commit. The
default checkout is never an agent working directory once CP6.2 provisioning is active.

The bridge derives the branch and managed directory from validated workspace, session, and lane
identifiers. It refuses an existing branch or path unless it already maps to the exact expected
worktree and base.

### 3. Creation is fail-closed

Creation requires:

- a real repository root;
- a clean default checkout;
- a non-detached, committed HEAD where the lifecycle requires a branch;
- an existing, verified base commit;
- local `HEAD` equal to the requested base;
- a managed target path inside the approved root;
- no symlink escape or unrelated existing path;
- post-creation verification of path, branch, HEAD, and base.

The bridge never uses `--force`, `checkout -B`, stash, reset, discard, or silent branch replacement
to make creation succeed.

### 4. Removal preserves uncertainty and work

Removal refuses a dirty worktree. It uses ordinary Git worktree removal for the exact managed path,
and never falls back to arbitrary recursive deletion. A failed or uncertain operation leaves a
recovery-journal entry and cannot report success.

Recovery-journal records contain identifiers, operation, stage, branch, base, local path, timestamps,
and result codes only. They never contain source, diffs, stderr, prompts, credentials, or shell
output. Journal writes are atomic and use restrictive local permissions.

### 5. API persistence is metadata-only

The API may persist these lane fields:

- opaque worktree label;
- generated branch;
- base commit;
- local state: `ready`, `missing`, or `cleanup_pending`.

The API must never persist `worktree_path`. Absolute paths remain bridge-local. Metadata writes are
authenticated, workspace-scoped, lane-owner-authorized, idempotent for identical retries, and
conflicting for different metadata.

### 6. Launch containment includes managed worktrees

After provisioning, process launch may resolve only within the approved repository root or the
bridge-owned managed-worktree root. A lane cannot fall back to the shared checkout. Both roots and
candidate cwd values are realpath-checked, and symlink escapes are refused.

## Consequences

- Local Git safety remains testable without sending source to the backend.
- Mission Control can show branch, base, and recovery state without showing an absolute path.
- CP6.1 can be implemented as local primitives before CP6.2 lane binding and API persistence.
- A failed worktree operation remains visible and recoverable instead of being silently repaired.
- Snapshot publication, host transport, three-way apply, conflict recovery, and incoming-change UI
  remain later CP6 work.

## What this does not decide

- the first Git host or remote transport;
- immutable snapshot metadata beyond the lane base;
- three-way merge or apply behavior;
- the E8.2 normalized lane-event route;
- whether `localOnly` means local process execution or no hosted-model data egress.

## Invalidating conditions

Stop and revisit this ADR if a safe implementation would require source relay through the backend,
silent ref overwrite, dirty-worktree discard, arbitrary path deletion, an absolute path in API
metadata, or a process launch that can use the shared checkout as an agent cwd.
