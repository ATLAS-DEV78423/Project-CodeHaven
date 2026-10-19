# Codehaven — Front-End Design Guide

**Status:** product design baseline  
**Product:** collaborative, agent-friendly IDE built on a VS Code-derived editor  
**Name note:** Codehaven is a working product name, not a trademark/domain clearance.

## 1. Design intent

Make Codehaven feel like a serious, familiar coding environment first and a multiplayer workspace second. Users should be able to open a repository and code immediately; collaboration and agents should add clarity without taking over the screen.

### Design principles

1. **Editor-first:** preserve the familiar VS Code workbench, editor, terminal, source control, keyboard shortcuts, and theme behavior.
2. **Collaboration is ambient:** show who is here and what is happening, but reserve large attention-grabbing UI for decisions, approvals, conflicts, and incoming changes.
3. **Agents are visible and accountable:** make agent identity, human owner, task, workspace/lane, state, and permissions clear.
4. **Nothing silently overwrites:** every shared code change has a source, base, review state, and explicit resolution path.
5. **Shared memory is inspectable:** show why context or memory is being used, where it came from, and whether it may be stale.
6. **Respect user control:** show what content will be shared with teammates or an agent before sharing it; private transcripts stay private by default.
7. **Quiet, dense, readable:** favor compact hierarchy and useful information over cards, gradients, decorative metrics, or constant animation.

## 2. Product personality and visual direction

**Personality:** focused, capable, calm, collaborative, transparent.  
**Visual metaphor:** a well-organized workshop with shared workbenches—not a chat app, game lobby, or monitoring dashboard.

### Default style

- Start from the editor’s active theme and design tokens. Support dark and light themes, high contrast, and user font/zoom preferences.
- Use neutral surfaces and borders. Reserve accent colors for actions, selection, presence, and meaningful state.
- Keep most panels flat; use elevation only for overlays and transient menus.
- Use restrained corner radii. Dense IDE surfaces should not look like a consumer dashboard full of rounded cards.
- Use a small spacing scale (4, 8, 12, 16, 24, 32 px) and consistent 1 px separators.
- Use the editor’s default typography and monospace font for code, paths, diffs, and technical identifiers.
- Motion should be brief and purposeful: panel transitions, presence changes, and progress—not looping attention animations.

### Color semantics

Resolve colors from theme-aware semantic tokens, not fixed hex values in components. Suggested semantic roles:

| Role | Meaning | Guidance |
|---|---|---|
| `surface` / `surfaceRaised` | Workbench background and raised menus | Derive from editor theme |
| `textPrimary` / `textMuted` | Main text / supporting labels | Maintain readable contrast |
| `borderSubtle` / `focusRing` | Dividers / keyboard focus | Focus ring must remain visible |
| `accent` | Primary action, selected lane | Use sparingly |
| `presence` | Human is online | Pair with icon or label, not color alone |
| `running` | Agent is working | Avoid implying success or approval |
| `waiting` | Needs human input/approval | Use explicit text and action |
| `success` | Completed or safely applied | Distinguish from “shared” |
| `warning` | Stale context, overlap, risky action | Explain cause and next step |
| `conflict` | Git conflict / unresolved choice | High visibility; never encode only by red |

## 3. Workbench layout

Preserve normal VS Code zones. Add collaboration through the existing activity bar, side bar, editor tabs, and panel system rather than inventing a second shell.

```text
┌────────────────────────────────────────────────────────────────────┐
│ Title / workspace / command center                                 │
├────┬───────────────┬──────────────────────────┬───────────────────┤
│Act.│ Explorer or   │ Editor / diff / review   │ Optional right    │
│bar │ Collaboration │                          │ context/agent view│
├────┴───────────────┴──────────────────────────┴───────────────────┤
│ Terminal / Problems / Output / Collaboration activity              │
└────────────────────────────────────────────────────────────────────┘
```

### Main surfaces

- **Activity Bar: Collaboration:** entry point for workspace members, active sessions, invites, and notifications.
- **Collaboration Sidebar:** participant list, lanes, shared plan, and session navigation. Keep sections collapsible and state persistent.
- **Mission Control editor/panel:** full session overview when needed: goal, plan, lane activity, comments, memory, incoming changes, and review queue.
- **Agent lane view:** task, owner, selected local agent, state, tool/approval events where supported, and links to the local terminal/session. Do not display private transcript by default.
- **Incoming Changes view:** immutable snapshot details, base commit, author/lane, file list, diff, and apply/resolve actions.
- **Shared Memory view:** approved notes, provenance, anchors, freshness, and edit/archive actions.
- **Status bar:** compact connection status, current session, and sync state. Never make it the only place to discover an error.

The editor remains central. The collaboration sidebar should be useful around 280–360 px wide; it must not force an oversized minimum width or hide editor content at common laptop sizes. Let users move/hide panels using ordinary workbench controls.

## 4. Navigation and information architecture

```text
Workspace
├── Members
├── Sessions
│   └── Session
│       ├── Overview (goal + plan + timeline)
│       ├── Lanes (one per participant/task execution)
│       ├── Incoming changes
│       ├── Shared memory
│       └── Comments
└── Settings
    ├── Agents (local detection and capabilities)
    ├── Git and synchronization
    ├── Privacy and sharing
    └── Indexing and exclusions
```

Use one primary route for “what should I do next?” The session overview should surface the next action rather than forcing users to understand internal service concepts.

## 5. Core screen requirements

### A. Welcome and workspace setup

- Show “Open folder/repository,” “Join with invite,” and “Create workspace/session” as clear choices.
- Explain local-first behavior in plain language: code stays in the local checkout and Git remote; collaboration syncs coordination and reviewable changes.
- Detect whether the workspace is trusted, under Git, and has an available agent; explain missing prerequisites with a next-step action.
- Never prompt to upload a repository as the default setup path.

### B. Create or join session

- Ask for repository/workspace, session title, goal, and optional starting branch/base.
- Show the selected Git repository identity and base commit before creating the session.
- Joining by invite displays workspace name, repo identity, role, inviter, and expiration before acceptance.
- Make role and permissions understandable: View, Comment, Edit, or Manage workspace.
- Avoid exposing the invite token after initial creation; offer revoke/regenerate controls to authorized owners.

### C. Session Mission Control

Recommended hierarchy:

1. Session title and lifecycle/connection state.
2. Shared goal and “Edit goal” action.
3. Plan steps with owner, status, dependencies, and affected paths.
4. People and lanes with agent state.
5. Incoming changes and conflicts requiring attention.
6. Activity/comments and shared memory, as secondary sections.

Provide clear filters for “All,” “Mine,” “Needs attention,” and “Incoming changes.” Keep timeline events chronological, attributable, and linkable to the related file/diff/plan item.

### D. Lane and agent panel

Every lane header should communicate:

- Human owner and local agent/provider name.
- Task and plan-step association.
- Current state: `Ready`, `Running`, `Waiting for approval`, `Blocked`, `Completed`, or `Failed`.
- Worktree/branch and last snapshot status, where relevant.
- Agent capabilities and limitations (e.g. structured updates available; approval control unavailable).
- Actions: open terminal, pause/cancel, share status, publish snapshot.

Do not create fake cross-agent chat. A user can explicitly post a lane update or handoff note into the shared session.

### E. Agent context preview

Before a first run or when the context changes materially, show a compact “Context included” summary:

- Prompt/task and shared plan reference.
- Repository instruction files found.
- Selected file/symbol excerpts with path and line range.
- Shared memory references and freshness state.
- Content excluded due to ignore/secret policy.
- Approximate context size and a way to remove an item.

Do not show internal embeddings, ranking scores, or index internals to ordinary users. Offer an “Explain selection” affordance for debugging retrieval.

### F. Incoming snapshot and diff review

- Treat each snapshot as a review item with author, lane, base commit, timestamp, and source branch/ref.
- Show file summary and diff before any apply action.
- Explicit actions: `Review`, `Apply to session worktree`, `Open merge tool`, `Reject/close`.
- If local changes exist, explain exactly what may conflict and offer stash/commit/compare choices; do not proceed silently.
- On conflict, show both source versions and the common base; never discard either side by default.
- Make “published” distinct from “applied,” and “applied” distinct from “merged/committed.”

### G. Shared memory

- Each item shows content, author, source, created/updated time, anchor path/symbol/commit, and freshness.
- Stale items get a warning label and are excluded from default agent context until refreshed/confirmed.
- Use proposal/approval actions rather than silently turning conversation into canonical project memory.
- Provide edit, refresh anchor, archive, and “why is this included?” controls.

### H. Invite and member management

- Show active members, role, current session/lane, and last active time where appropriate.
- Invite creation includes role ceiling, expiry, and optional use limit.
- Display raw invite code/link once; include a copy button and clear warning that it grants access.
- Provide immediate revoke and remove-member actions with confirmation for destructive changes.

## 6. Interaction rules and state language

### Prefer precise verbs

- `Start agent`, not `Go`.
- `Share snapshot`, not `Sync` when a Git snapshot is being published.
- `Review changes`, `Apply changes`, `Resolve conflict`, and `Commit merge` are distinct actions.
- `Share update` for a human-authored status; do not imply private transcript sharing.
- `Approve tool action` only when the provider integration actually gates that action.

### Standard states

Every asynchronous action should have: idle, in progress, success, recoverable failure, and retry/repair action. Every network-dependent surface should have connected, reconnecting, offline, and permission-revoked states.

| State | User-facing pattern |
|---|---|
| Offline | Keep local editor usable; explain which collaboration features are paused; queue only safe idempotent metadata actions |
| Reconnecting | Subtle persistent indicator; avoid modal unless user action is required |
| Agent running | State label + elapsed time; do not animate the whole row |
| Waiting for approval | Strong but non-alarming callout with the exact local action needing approval |
| Snapshot publishing | Progress + cancel/recovery guidance; preserve local snapshot on failure |
| Incoming changes | Notification badge plus review item; never auto-open every diff |
| Conflict | Persistent, high-priority state until resolved; explain that both versions are preserved |
| Memory stale | Warning with anchor and refresh/retire controls |
| Access revoked | Stop receiving events; show clear sign-out/access state without leaking workspace contents |

Use optimistic UI only where rollback is clear (e.g. presence or draft status). For plans, invitations, Git operations, approvals, and permissions, reflect server-confirmed state and show conflicts explicitly.

## 7. Component inventory

Build a small product design system rather than styling every screen independently.

- **Foundations:** theme tokens, typography, spacing, borders, focus ring, motion, semantic colors.
- **Navigation:** activity-bar contribution, tree rows, tabs, breadcrumbs, command palette entries.
- **People:** avatar, presence badge, role chip, participant row, lane owner label.
- **Agent:** provider badge, capability label, status indicator, action menu, event row, approval card.
- **Planning:** goal header, plan step, assignee picker, dependency marker, status control, path chip.
- **Collaboration:** activity item, comment thread, handoff note, invite form, permission matrix.
- **Git review:** snapshot header, changed-file list, diff summary, base indicator, apply panel, conflict resolver entry point.
- **Memory/context:** memory item, anchor chip, stale badge, context source row, context preview.
- **Feedback:** toast, inline error, empty state, loading skeleton, reconnect banner, confirmation dialog.

Each component must support keyboard navigation, loading/empty/error states, long paths/names, localization-safe wrapping, and light/dark/high-contrast themes.

## 8. Front-end implementation recommendations

### Native workbench first

Use VS Code extension APIs for activity-bar views, tree views, commands, status bar, webview panels only where needed, and theme-aware colors. Native workbench surfaces provide better fit than rebuilding IDE chrome inside a custom React shell. The official API supports extension views and file/workspace services; use its workspace abstractions instead of assuming every resource is a local filesystem path. See [VS Code Extension API](https://code.visualstudio.com/api/) and [virtual workspaces guidance](https://code.visualstudio.com/api/extension-guides/virtual-workspaces).

### Custom webview surfaces

For Mission Control or rich diff-adjacent views, use a small React + TypeScript application with:

- CSS variables mapped to VS Code theme tokens.
- Radix primitives for accessible dialogs, popovers, menus, and tooltips; customize their styling to fit the editor. [Radix overview](https://www.radix-ui.com/primitives/docs/overview/introduction)
- Codicons for native-looking editor actions and status. [Codicons](https://code.visualstudio.com/api/references/icons-in-labels)
- Either scoped CSS/CSS modules or Tailwind as a team choice—not both by default. If using Tailwind, map utility colors and spacing to semantic editor variables. [Tailwind utility styling](https://tailwindcss.com/docs/styling-with-utility-classes)
- shadcn/ui selectively as editable component source/patterns, not as the product’s visual identity. [shadcn/ui](https://ui.shadcn.com/docs/new)

Do **not** start new work on Microsoft’s archived VS Code Webview UI Toolkit; its repository was archived in January 2025. [Sunsetting notice](https://github.com/microsoft/vscode-webview-ui-toolkit/issues/561)

Keep webview capabilities narrow: validate every message between the webview and extension host, use a strict Content Security Policy, bundle scripts locally, and never let webview code directly launch arbitrary local processes. The extension host/local bridge owns those operations.

### Design token example

Use semantic CSS variables which resolve from the editor theme; exact variable access depends on whether the surface is native or a webview.

```css
:root {
  --cs-space-1: 4px;
  --cs-space-2: 8px;
  --cs-space-3: 12px;
  --cs-space-4: 16px;
  --cs-space-5: 24px;
  --cs-radius-small: 3px;
  --cs-border-width: 1px;
}

.collab-panel {
  color: var(--vscode-foreground);
  background: var(--vscode-sideBar-background);
  font-family: var(--vscode-font-family);
  font-size: var(--vscode-font-size);
}

.collab-panel :focus-visible {
  outline: 1px solid var(--vscode-focusBorder);
  outline-offset: 1px;
}
```

Do not hard-code the whole theme around dark mode. Ensure semantic tokens are tested in built-in light, dark, and high-contrast themes.

## 9. Accessibility and usability requirements

- Full keyboard navigation and visible focus; all critical actions have commands/shortcuts where appropriate.
- Screen-reader labels for people, agent state, progress, conflict, presence, and connection state; avoid relying on icon/color alone.
- Respect reduced-motion settings and editor zoom/font settings.
- Contrast-check semantic text and status chips in light, dark, and high-contrast themes.
- Keep actionable controls reachable without hover and without requiring precise drag-and-drop.
- Provide confirmation and recovery for destructive actions; focus returns predictably after dialogs close.
- Avoid continuously announcing presence churn to screen readers; summarize or use polite live regions.
- Support long repository paths, branch names, localized labels, and narrow panels without hiding critical actions.

## 10. Responsive and density behavior

This is a desktop IDE first, but panels can become narrow or be moved. Define breakpoints by available workbench width, not only physical screen size.

- At wide widths, show participant/lane summary and plan alongside the editor.
- At medium widths, collapse secondary metadata and use tabs for Overview / Lanes / Activity.
- At narrow panel widths, stack labels and controls; move secondary actions into menus; never truncate state without a tooltip/accessible label.
- At small window sizes, the editor remains primary; mission control can become a full editor tab or panel, not a mandatory split.
- Do not depend on hover-only controls, large fixed-width cards, or desktop-only drag-and-drop.

## 11. Content and microcopy

Use direct, concrete language. Explain system behavior without jargon where possible.

**Good:** “Snapshot published to the session branch. Your teammate can review it.”  
**Avoid:** “Synced!” when only metadata was sent or no teammate has applied it.

**Good:** “This note may be out of date because `src/auth.ts` changed.”  
**Avoid:** “Memory invalidated.”

**Good:** “Both versions are preserved. Resolve the conflict to continue.”  
**Avoid:** “Merge failed.”

**Good:** “OpenCode is running locally as Alex. The app shares status, not the private conversation.”  
**Avoid:** “The team’s AI is thinking.”

## 12. Motion, notifications, and interruption policy

- No animation for routine presence refresh or every agent token/event.
- Use subtle progress for indexing and Git operations; allow cancellation only when safe.
- Toasts are for completed low-risk actions; approvals, conflicts, and failed publication need persistent inline states.
- Batch high-frequency agent events into concise activity summaries; preserve detailed local event history where appropriate.
- Do not steal focus on an incoming snapshot, teammate joining, or agent completion.
- Notify at most once per meaningful state transition; deduplicate reconnect/retry notifications.

## 13. UI quality checklist for every feature

- [ ] The user knows where they are and what workspace/session is active.
- [ ] The editor remains usable; feature does not hide or hijack core IDE behavior.
- [ ] Human owner and local agent identity are clear.
- [ ] Shared vs private information is clearly marked before publication.
- [ ] State says whether work is local, published, reviewed, applied, merged, or conflicted.
- [ ] No operation can silently overwrite local changes.
- [ ] Loading, empty, error, offline, reconnect, and permission-revoked states are designed.
- [ ] Keyboard, screen-reader, light/dark/high-contrast, reduced-motion, and narrow-panel behavior are covered.
- [ ] Theme tokens/Codicons are used consistently; fixed colors/icons do not carry meaning alone.
- [ ] UI copy explains the next action and offers recovery, not just an error code.

## 14. Reference products and what to learn

- [VS Code](https://code.visualstudio.com/api/): familiar workbench, dense navigation, activity bar, command palette, and theme behavior.
- [Cursor Agent](https://prod.cursor.com/help/ai-features/agent): agent task framing, plans, and code-context workflows.
- [Amoeba](https://useamoeba.com/): shared sessions, lanes, and collaboration around agent work.
- [Linear](https://linear.app/): clear task ownership, status hierarchy, and quiet activity presentation.
- [Radix Primitives](https://www.radix-ui.com/primitives/docs/overview/introduction): accessible behavior for custom controls, not a visual style to copy.
- [shadcn/ui](https://ui.shadcn.com/docs/components): implementation patterns for common components; adapt to editor-native density and tokens.

Use these as interaction references. Do not copy proprietary assets, branding, exact layouts, or distinctive visual details.

## 15. MVP design scope

Design and implement these surfaces first:

1. Welcome/workspace setup and invite acceptance.
2. Collaboration sidebar with members, sessions, and lanes.
3. Session Mission Control with goal, shared plan, activity, and “needs attention.”
4. Agent lane card/panel with local provider, task, state, and explicit shared update.
5. Context preview before agent run.
6. Incoming snapshot review and clean apply/conflict handoff.
7. Shared memory list with anchor freshness.
8. Offline/reconnect/access revoked states.

Defer elaborate dashboards, global agent marketplace, chat-first shell, animated agent avatars, cloud console, and highly customized editor chrome. First validate that users can quickly see who is doing what, understand what is shared, and trust that their changes cannot disappear.

