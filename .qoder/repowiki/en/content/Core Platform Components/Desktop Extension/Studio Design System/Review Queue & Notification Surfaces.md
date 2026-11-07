# Review Queue & Notification Surfaces

<cite>
**Referenced Files in This Document**
- [notifications.ts](file://design/studio/src/lib/notifications.ts)
- [api.ts](file://design/studio/src/lib/api.ts)
- [MemoryQueue.tsx](file://design/studio/src/pages/MemoryQueue.tsx)
- [Notifications.tsx](file://design/studio/src/pages/account/Notifications.tsx)
- [NotificationsPopover.tsx](file://design/studio/src/ui/NotificationsPopover.tsx)
- [notification-card.tsx](file://design/studio/src/ui/notification-card.tsx)
- [notification-stack.tsx](file://design/studio/src/components/kokonut/notification-stack.tsx)
- [notifications.test.ts](file://design/studio/test/lib/notifications.test.ts)
- [review.test.tsx](file://design/studio/test/pages/review.test.tsx)
- [dashboard.test.tsx](file://design/studio/test/pages/dashboard.test.tsx)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)
7. [Performance Considerations](#performance-considerations)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Conclusion](#conclusion)

## Introduction
This document explains how the Studio's review queue and notification surfaces now call real BFF endpoints instead of relying on fixtures, and how a centralized `notifications.ts` helper keeps their wording, ordering, time formatting, and read acknowledgment behavior consistent. It also documents how dashboard sidebar labels derive from provenance rather than hardcoding counts.

The key change is architectural: UI components no longer invent rows or counts. The title-bar bell and the account notifications page both fetch notifications from `/bff/api/workspaces/:workspaceId/notifications`, while the memory review queue fetches proposals from `/bff/api/workspaces/:workspaceId/memories`. Shared helpers generate sentences for notification kinds, format timestamps, sort unread-first by newest, and merge server-acknowledged rows back into local state.

## Project Structure
The relevant code lives under the Studio application (`design/studio`) and is organized by responsibility:

- `src/lib/notifications.ts`: Pure helper for notification sentences, time formatting, ordering, read merging, and the shared ack flow.
- `src/lib/api.ts`: HTTP client that calls BFF endpoints; defines wire types used by pages.
- `src/pages/MemoryQueue.tsx`: Memory review queue page with real reads and decision flows.
- `src/pages/account/Notifications.tsx`: Account settings page showing the user's notifications list.
- `src/ui/NotificationsPopover.tsx`: Title-bar bell popover rendering unread notifications.
- `src/ui/notification-card.tsx`: Visual card adapter mapping a server notification row to the stack's card shape.
- `src/components/kokonut/notification-stack.tsx`: Vendored presentation component for stacked notification cards.
- Tests validate sentence generation, time formatting, review queue wiring, and dashboard provenance labeling.

```mermaid
graph TB
  subgraph "Studio Pages"
    MQ["MemoryQueue.tsx"]
    AccNotif["Account Notifications.tsx"]
    Popover["NotificationsPopover.tsx"]
  end

  subgraph "Shared Helpers"
    NotifLib["notifications.ts"]
    Card["notification-card.tsx"]
    Stack["notification-stack.tsx"]
  end

  subgraph "API Layer"
    Api["api.ts"]
  end

  MQ --> Api
  AccNotif --> Api
  Popover --> Api

  AccNotif --> NotifLib
  Popover --> NotifLib
  Card --> NotifLib

  Popover --> Card
  Card --> Stack
```

**Diagram sources**
- [MemoryQueue.tsx:1-499](file://design/studio/src/pages/MemoryQueue.tsx#L1-L499)
- [Notifications.tsx:1-288](file://design/studio/src/pages/account/Notifications.tsx#L1-L288)
- [NotificationsPopover.tsx:1-152](file://design/studio/src/ui/NotificationsPopover.tsx#L1-L152)
- [notifications.ts:1-103](file://design/studio/src/lib/notifications.ts#L1-L103)
- [notification-card.tsx:1-73](file://design/studio/src/ui/notification-card.tsx#L1-L73)
- [notification-stack.tsx:1-145](file://design/studio/src/components/kokonut/notification-stack.tsx#L1-L145)
- [api.ts:1-200](file://design/studio/src/lib/api.ts#L1-L200)

**Section sources**
- [notifications.ts:1-103](file://design/studio/src/lib/notifications.ts#L1-L103)
- [MemoryQueue.tsx:1-499](file://design/studio/src/pages/MemoryQueue.tsx#L1-L499)
- [Notifications.tsx:1-288](file://design/studio/src/pages/account/Notifications.tsx#L1-L288)
- [NotificationsPopover.tsx:1-152](file://design/studio/src/ui/NotificationsPopover.tsx#L1-L152)
- [notification-card.tsx:1-73](file://design/studio/src/ui/notification-card.tsx#L1-L73)
- [notification-stack.tsx:1-145](file://design/studio/src/components/kokonut/notification-stack.tsx#L1-L145)
- [api.ts:1-200](file://design/studio/src/lib/api.ts#L1-L200)

## Core Components
This section summarizes the responsibilities of each file and how they interact.

| Component | Responsibility | Key Inputs | Key Outputs / Effects |
|---|---|---|---|
| `lib/notifications.ts` | Produces one sentence per notification kind, formats relative time, sorts unread-first by newest, merges acknowledged rows, and performs the shared read acknowledgment POST. | `NotificationRecord`, workspace ID, callback. | Sentence object, formatted time string, sorted order, updated row array, acknowledged record. |
| `lib/api.ts` | Calls BFF endpoints under `/bff/api`, handles JSON responses, and maps refusal responses to readable errors. | Workspace ID, entity IDs, method bodies. | Typed server payloads or thrown `SessionError`. |
| `pages/MemoryQueue.tsx` | Reads workspace memories, filters proposals, lets owners decide approved/rejected/archived/superseded states, and displays withheld chunks as shapes. | Active workspace, optional initial data for tests. | Proposal list, settled status updates, sidebar counts derived from proposals. |
| `pages/account/Notifications.tsx` | Reads notifications, renders them with shared sentences and times, and marks rows read through the shared ack flow. | Optional initial workspace + rows for test rendering. | Ordered notification list with read/unread state. |
| `ui/NotificationsPopover.tsx` | Renders the title-bar bell badge, loads notifications, shows unread-only cards, and dismisses only after successful ack. | Optional initial workspace + rows. | Unread count, dismissable notification cards. |
| `ui/notification-card.tsx` | Converts a server `NotificationRecord` into the stack's `StackNotification` shape and provides the icon glyph and shared refusal message. | Server notification row. | Presentable card fields and visual mark. |
| `components/kokonut/notification-stack.tsx` | Presents a stack of notification cards with expand, hover, focus, and dismiss interactions. | Caller-owned list of `StackNotification`. | Dismiss events and expanded view. |

**Section sources**
- [notifications.ts:1-103](file://design/studio/src/lib/notifications.ts#L1-L103)
- [api.ts:1-200](file://design/studio/src/lib/api.ts#L1-L200)
- [MemoryQueue.tsx:1-499](file://design/studio/src/pages/MemoryQueue.tsx#L1-L499)
- [Notifications.tsx:1-288](file://design/studio/src/pages/account/Notifications.tsx#L1-L288)
- [NotificationsPopover.tsx:1-152](file://design/studio/src/ui/NotificationsPopover.tsx#L1-L152)
- [notification-card.tsx:1-73](file://design/studio/src/ui/notification-card.tsx#L1-L73)
- [notification-stack.tsx:1-145](file://design/studio/src/components/kokonut/notification-stack.tsx#L1-L145)

## Architecture Overview
At runtime, the Studio app has three major paths:

1. **Read notifications**: Both the account page and the title-bar bell call `readNotifications(workspaceId)` through `api.ts`, which proxies to the BFF.
2. **Render notification surface**: `notifications.ts` turns each row into a human-readable sentence and timestamp; `notification-card.tsx` turns it into a presentable card.
3. **Acknowledge a notification**: Both surfaces call `markNotificationRead`, then use `applyRead` to update local rows with the server-provided `readAt`.

```mermaid
sequenceDiagram
  participant User as "User"
  participant Page as "Notifications.tsx"
  participant Popover as "NotificationsPopover.tsx"
  participant API as "api.ts"
  participant Helper as "notifications.ts"
  participant BFF as "BFF endpoint"

  User->>Page: Open account notifications
  Page->>API: resolveWorkspace()
  API-->>Page: ActiveWorkspace
  Page->>API: readNotifications(workspaceId)
  API->>BFF: GET /bff/api/workspaces/:id/notifications
  BFF-->>API: { notifications }
  API-->>Page: NotificationRecord[]
  Page->>Helper: notificationSentence(), notificationTime()
  Page-->>User: Ordered notification list

  User->>Popover: Open bell
  Popover->>API: readNotifications(workspaceId)
  API->>BFF: GET /bff/api/workspaces/:id/notifications
  BFF-->>API: { notifications }
  API-->>Popover: NotificationRecord[]
  Popover->>Helper: byUnreadThenNewest()
  Popover-->>User: Unread cards

  User->>Popover: Dismiss card
  Popover->>API: markNotificationRead(workspaceId, id)
  API->>BFF: POST /bff/api/notifications/:id/read
  BFF-->>API: NotificationRecord with readAt
  API-->>Popover: Acknowledged record
  Popover->>Helper: applyRead(rows, id, readAt)
  Popover-->>User: Row removed after successful ack
```

**Diagram sources**
- [Notifications.tsx:1-288](file://design/studio/src/pages/account/Notifications.tsx#L1-L288)
- [NotificationsPopover.tsx:1-152](file://design/studio/src/ui/NotificationsPopover.tsx#L1-L152)
- [notifications.ts:1-103](file://design/studio/src/lib/notifications.ts#L1-L103)
- [api.ts:1-200](file://design/studio/src/lib/api.ts#L1-L200)

## Detailed Component Analysis

### Centralized Notification Helper
`notifications.ts` is the single source of truth for how notification rows are understood and mutated. It does not render JSX; it returns plain values so both the title-bar bell and the account page can share identical logic.

Key behaviors:

| Function | Purpose | Important Rules |
|---|---|---|
| `notificationSentence(row)` | Maps a closed `NotificationKind` to an app name, title, and body. | Unknown kinds fall back to an unrecognised message rather than blank text. |
| `notificationTime(iso)` | Formats a creation or read timestamp into short relative time. | Invalid ISO strings produce an empty string instead of a fabricated time. |
| `byUnreadThenNewest(a, b)` | Sorts notifications so unread items appear first, then newest first. | Uses `readAt === null` and `createdAt`. |
| `applyRead(rows, notificationId, readAt)` | Replaces one row's `readAt` without mutating the input array. | Used by both surfaces to fold a server ack into local state. |
| `ackNotification(workspaceId, notificationId, onRead)` | Posts the read acknowledgment and reports the server's answer through `onRead`. | Throws on refusal; nothing is reported to `onRead` unless the server succeeds. |

```mermaid
flowchart TD
  Start([Ack Flow Entry]) --> Post["POST markNotificationRead(workspaceId, notificationId)"]
  Post --> Success{"Server OK?"}
  Success -->|No| Throw["Throw refusal<br/>Caller reports describe(reason)"]
  Success -->|Yes| Callback["Call onRead(notificationId, readAt)"]
  Callback --> Merge["Caller runs applyRead(rows, id, readAt)"]
  Merge --> End([Acknowledged Row Merged])
  Throw --> End
```

**Diagram sources**
- [notifications.ts:64-103](file://design/studio/src/lib/notifications.ts#L64-L103)

**Section sources**
- [notifications.ts:1-103](file://design/studio/src/lib/notifications.ts#L1-L103)

### Memory Review Queue
The memory review queue is the Studio's workspace-level proposal surface. It reads memories from the BFF and separates:

- **Proposals**: Rows whose status is `proposed`. These drive the sidebar label and the waiting count.
- **Settled rows**: A row that was just decided stays visible long enough for the person to see the server's final status.
- **Withheld chunks**: Example rows labeled explicitly as a shape, not a read.

Important design rules:

- Sidebar counts derive from the number of proposals returned by the server, not from hardcoded numbers.
- Status lines such as “Connected · review queue” and the badge count are computed from loaded data.
- Only owners can approve, reject, archive, or supersede a shared memory; non-owners see a refusal explanation.
- Decisions post to the real decision endpoint and paint the server's status, not the clicked button.
- Withheld chunks are intentionally shown as examples because no route reports index withheld chunks; they are labeled accordingly.

```mermaid
flowchart TD
  Load["Load active workspace and memories"] --> Filter["Filter proposed memories"]
  Filter --> Count["Compute waiting count from proposals"]
  Count --> Render["Render proposals and settled rows"]
  Render --> Decide{"Owner clicks Approve/Reject?"}
  Decide -->|No| ShowRole["Show role limitation if applicable"]
  Decide -->|Yes| PostDecision["POST decision for memoryId"]
  PostDecision --> ServerStatus{"Server response OK?"}
  ServerStatus -->|No| Refusal["Show DecisionRefusal"]
  ServerStatus -->|Yes| Update["Update row with server status via settleInto"]
  Update --> KeepVisible["Keep row visible until next reload"]
```

**Diagram sources**
- [MemoryQueue.tsx:1-499](file://design/studio/src/pages/MemoryQueue.tsx#L1-L499)

**Section sources**
- [MemoryQueue.tsx:1-499](file://design/studio/src/pages/MemoryQueue.tsx#L1-L499)

### Account Notifications Page
The account notifications page is the durable inbox for in-app notifications. It:

1. Resolves the active workspace.
2. Reads all notifications for that workspace.
3. Sorts them unread-first by newest.
4. Renders each row using `notificationSentence` and `notificationTime`.
5. Offers a “Mark read” action that calls the shared `ackNotification` flow.
6. Displays disabled preference toggles because no backend route exists yet.

Unlike its previous fixture-driven version, this page no longer pretends to be a full notification preferences editor. The alert explicitly says `PATCH /v1/account/notifications` does not exist, and the right-hand panel is the real list.

```mermaid
classDiagram
  class NotificationRow {
    +notification: NotificationRecord
    +workspaceId: string
    +onRead(id, readAt) void
    -saving: boolean
    -error: string | null
    +ack() Promise<void>
  }

  class Notifications {
    +initial: object | null
    -rows: NotificationRecord[] | null
    -workspaceId: string
    -loadError: string | null
    +load() Promise<void>
    +markRead(id, readAt) void
  }

  NotificationRow --> "uses" notifications.ts : "sentence, time, ack"
  Notifications --> "uses" notifications.ts : "sort, merge"
  Notifications --> "uses" api.ts : "resolveWorkspace, readNotifications"
```

**Diagram sources**
- [Notifications.tsx:1-288](file://design/studio/src/pages/account/Notifications.tsx#L1-L288)
- [notifications.ts:1-103](file://design/studio/src/lib/notifications.ts#L1-L103)
- [api.ts:1-200](file://design/studio/src/lib/api.ts#L1-L200)

**Section sources**
- [Notifications.tsx:1-288](file://design/studio/src/pages/account/Notifications.tsx#L1-L288)

### Title-Bar Bell and Notification Stack
The bell popover shares the same data path as the account page but presents only unread notifications. Its important contract is that dismissing a card is an acknowledgment, not merely hiding it.

Behavior summary:

- Loads notifications when opened.
- Computes unread count by filtering `readAt === null`.
- Renders unread cards through `notificationCard`, which uses the shared sentence helper.
- Calls `ackNotification` on dismiss.
- Removes the card only after `applyRead` successfully merges the server's `readAt`.
- Shows a refusal message through `AckRefusal` when the server rejects the ack.

```mermaid
sequenceDiagram
  participant Popover as "NotificationsPopover.tsx"
  participant API as "api.ts"
  participant Helper as "notifications.ts"
  participant Card as "notification-card.tsx"
  participant Stack as "notification-stack.tsx"

  Popover->>API: readNotifications(workspaceId)
  API-->>Popover: NotificationRecord[]
  Popover->>Card: notificationCard(row)
  Card->>Helper: notificationSentence(row)
  Card->>Helper: notificationTime(row.createdAt)
  Card-->>Popover: StackNotification
  Popover->>Stack: render unread cards
  User->>Stack: click dismiss
  Stack-->>Popover: onDismiss(id)
  Popover->>API: markNotificationRead(workspaceId, id)
  API-->>Popover: acknowledged NotificationRecord
  Popover->>Helper: applyRead(rows, id, readAt)
  Popover-->>Stack: re-render without row
```

**Diagram sources**
- [NotificationsPopover.tsx:1-152](file://design/studio/src/ui/NotificationsPopover.tsx#L1-L152)
- [notification-card.tsx:1-73](file://design/studio/src/ui/notification-card.tsx#L1-L73)
- [notifications.ts:1-103](file://design/studio/src/lib/notifications.ts#L1-L103)
- [notification-stack.tsx:1-145](file://design/studio/src/components/kokonut/notification-stack.tsx#L1-L145)

**Section sources**
- [NotificationsPopover.tsx:1-152](file://design/studio/src/ui/NotificationsPopover.tsx#L1-L152)
- [notification-card.tsx:1-73](file://design/studio/src/ui/notification-card.tsx#L1-L73)
- [notification-stack.tsx:1-145](file://design/studio/src/components/kokonut/notification-stack.tsx#L1-L145)

### Dashboard Sidebar Provenance
The dashboard tests document a related correction: dashboard sidebar labels should derive from provenance rather than hardcoding counts. The tests assert that:

- Wired panels render values supplied by the caller.
- Hardcoded sidebar content is labeled as a shape, not a read.
- Fabricated one-line summaries and chrome counts are removed where they cannot carry a provenance sentence.
- The live indicator appears only over real reads, not over mock shapes.

This principle applies alongside the review queue and notifications: counts and labels must either come from the server or be clearly labeled as design shapes.

**Section sources**
- [dashboard.test.tsx:1-200](file://design/studio/test/pages/dashboard.test.tsx#L1-L200)

## Dependency Analysis
The following diagram shows the import and usage relationships among the core files.

```mermaid
graph LR
  Api["api.ts"] -->|"exports"| Types["NotificationRecord, MemoryRecord, ActiveWorkspace"]
  Notif["notifications.ts"] --> Api
  Card["notification-card.tsx"] --> Notif
  Stack["notification-stack.tsx"] -->|"presented by"| Card
  Popover["NotificationsPopover.tsx"] --> Api
  Popover --> Notif
  Popover --> Card
  Acc["Account Notifications.tsx"] --> Api
  Acc --> Notif
  Acc --> Card
  MQ["MemoryQueue.tsx"] --> Api
```

**Diagram sources**
- [api.ts:1-200](file://design/studio/src/lib/api.ts#L1-L200)
- [notifications.ts:1-103](file://design/studio/src/lib/notifications.ts#L1-L103)
- [notification-card.tsx:1-73](file://design/studio/src/ui/notification-card.tsx#L1-L73)
- [notification-stack.tsx:1-145](file://design/studio/src/components/kokonut/notification-stack.tsx#L1-L145)
- [NotificationsPopover.tsx:1-152](file://design/studio/src/ui/NotificationsPopover.tsx#L1-L152)
- [Notifications.tsx:1-288](file://design/studio/src/pages/account/Notifications.tsx#L1-L288)
- [MemoryQueue.tsx:1-499](file://design/studio/src/pages/MemoryQueue.tsx#L1-L499)

### Coupling and Cohesion
- `notifications.ts` is deliberately low-coupling: it imports only API types and the read acknowledgment function, and exports pure functions. This makes it easy to test without React or DOM.
- `notification-card.tsx` is the boundary between domain data and presentation; it converts `NotificationRecord` into `StackNotification` and chooses icons based on the app name produced by the shared helper.
- `NotificationsPopover.tsx` and `Notifications.tsx` are separate surfaces but share the same write flow through `ackNotification` and `applyRead`, reducing duplication and preventing divergent behavior.
- `MemoryQueue.tsx` owns workspace-memory business logic locally (filtering, settling, role checks) while delegating HTTP to `api.ts`.

### External Dependencies
- BFF endpoints under `/bff/api/*` are the single source of truth for workspace membership, notifications, and memories.
- The browser's `Date` constructor is used for relative time formatting.
- The vendored `notification-stack.tsx` provides visual stacking behavior but delegates ownership of dismissal to callers.

**Section sources**
- [notifications.ts:1-103](file://design/studio/src/lib/notifications.ts#L1-L103)
- [notification-card.tsx:1-73](file://design/studio/src/ui/notification-card.tsx#L1-L73)
- [NotificationsPopover.tsx:1-152](file://design/studio/src/ui/NotificationsPopover.tsx#L1-L152)
- [Notifications.tsx:1-288](file://design/studio/src/pages/account/Notifications.tsx#L1-L288)
- [MemoryQueue.tsx:1-499](file://design/studio/src/pages/MemoryQueue.tsx#L1-L499)
- [api.ts:1-200](file://design/studio/src/lib/api.ts#L1-L200)

## Performance Considerations
- Notification lists are small and rendered synchronously after a single fetch, so the current sorting and mapping approach is acceptable.
- `byUnreadThenNewest` creates two `Date` objects per comparison during sort; for typical in-app notification lists this cost is negligible.
- `notificationTime` parses ISO strings once per row and falls back to an empty string for invalid values, avoiding unnecessary computation.
- The bell popover computes unread rows from the full list each time it opens; this is fine for a small list but could be memoized if the list grows significantly.
- The memory review queue filters twice — once for proposals and once for the combined proposal/settled view — which is simple and cheap for a bounded set of workspace memories.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### A notification looks read on one screen but unread on another
This indicates a lost acknowledgment. The implementation avoids this by requiring the server's `readAt` to be merged through `applyRead`; a local “clicked” flag is never used as truth.

Check:

- Whether the ack POST succeeded.
- Whether `onRead` was called with the server's answer.
- Whether the calling surface ran `applyRead` with the returned `notificationId` and `readAt`.
- Whether the network request reached `/bff/api/notifications/:id/read`.

Relevant code paths:

- Shared ack function: `ackNotification`.
- Merge function: `applyRead`.
- Popover dismiss handler.
- Account page row ack handler.

**Section sources**
- [notifications.ts:64-103](file://design/studio/src/lib/notifications.ts#L64-L103)
- [NotificationsPopover.tsx:66-110](file://design/studio/src/ui/NotificationsPopover.tsx#L66-L110)
- [Notifications.tsx:117-170](file://design/studio/src/pages/account/Notifications.tsx#L117-L170)

### The bell badge shows a count even when there are no notifications
The bell badge reflects unread rows filtered from the server response. If it remains misleading, check whether:

- The initial prop contains stale rows.
- The read failed and left `rows` at a previous value.
- An earlier ack partially succeeded but did not update local state.

**Section sources**
- [NotificationsPopover.tsx:37-85](file://design/studio/src/ui/NotificationsPopover.tsx#L37-L85)

### The account page shows no notifications but the bell still rings
Both surfaces call the same `readNotifications` endpoint, but the bell may have cached a previous result or the account page may be loading. Verify:

- Whether the workspace resolved correctly.
- Whether the response contained an empty array or a load error.
- Whether the user switched workspaces without refreshing the popover.

**Section sources**
- [Notifications.tsx:172-210](file://design/studio/src/pages/account/Notifications.tsx#L172-L210)
- [NotificationsPopover.tsx:37-85](file://design/studio/src/ui/NotificationsPopover.tsx#L37-L85)

### A memory proposal does not disappear after approval
A settled row stays visible so the user sees the server's final status. It remains in the local `settled` list until the next full refresh. This is intentional.

If the wrong memory changed status, verify that the decision posted the correct `memoryId` and that `settleInto` updated the correct row.

**Section sources**
- [MemoryQueue.tsx:121-172](file://design/studio/src/pages/MemoryQueue.tsx#L121-L172)
- [MemoryQueue.tsx:260-310](file://design/studio/src/pages/MemoryQueue.tsx#L260-L310)

### A notification sentence is blank or wrong
`notificationSentence` returns an unrecognised fallback for unknown kinds. This is defensive behavior intended to avoid painting a blank row that could look like “nothing waiting.”

Add a new entry to `SENTENCES` whenever the wire enum gains a supported kind.

**Section sources**
- [notifications.ts:7-43](file://design/studio/src/lib/notifications.ts#L7-L43)

### Dashboard sidebar labels show invented counts
Dashboard tests enforce that hardcoded sidebar content is labeled as a shape, not a read, and that counts derived from the caller's data are not falsely claimed as live. When adding sidebar sections, ensure the label derives from actual data or carries a clear “shape, not a read” statement.

**Section sources**
- [dashboard.test.tsx:109-200](file://design/studio/test/pages/dashboard.test.tsx#L109-L200)

## Conclusion
The Studio's review queue and notification surfaces have moved from fixtures to real BFF endpoints. The centralization of notification logic in `notifications.ts` ensures that both the title-bar bell and the account page agree on what a notification means, when it arrived, how it is ordered, and what happens when it is acknowledged. The memory review queue derives its sidebar counts from server-provided proposals, and the dashboard tests enforce that provenance labels replace hardcoded counts wherever possible.

The most important invariant is consistency: a row that changes state must reflect the server's answer, not a local guess. That invariant is enforced through shared helpers, explicit refusal messages, and tests that pin both the API call and the resulting UI claim.