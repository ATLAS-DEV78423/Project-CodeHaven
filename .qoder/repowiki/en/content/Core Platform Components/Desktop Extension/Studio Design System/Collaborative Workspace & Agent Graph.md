# Collaborative Workspace & Agent Graph

<cite>
**Referenced Files in This Document**
- [CollaborativeWorkspace.tsx](file://design/studio/src/pages/CollaborativeWorkspace.tsx)
- [agent-connection-map.tsx](file://design/studio/src/components/kokonut/agent-connection-map.tsx)
- [agent-workspace-card.tsx](file://design/studio/src/components/kokonut/agent-workspace-card.tsx)
- [shared-resource-card.tsx](file://design/studio/src/components/kokonut/shared-resource-card.tsx)
- [collaborative-workspace.test.tsx](file://design/studio/test/pages/collaborative-workspace.test.tsx)
- [App.tsx](file://design/studio/src/App.tsx)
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
This document describes a new design-surface topic for the Studio Design System: the **Collaborative Workspace**. It visualizes multi-agent collaboration between two lanes — Alex and Sarah — by combining three kokonut components with a page-level controller:

- **Agent connection map**: SVG pathways showing how agents connect to shared resources and each other.
- **Agent workspace card**: Per-agent panel showing tasks, file activity, diff hints, and current activity.
- **Shared resource card**: Resource panels for memory, browser, and installed skills, including per-agent activation.

The page is not a generic layout example; it is a dedicated surface for representing lane-to-lane collaboration where two agents share state, preview surfaces, and capabilities.

## Project Structure
The collaborative workspace lives inside the `design/studio` application as a dedicated page and kokonut component set:

```mermaid
graph TB
  App["App.tsx<br/>Route registry"] --> Page["CollaborativeWorkspace.tsx<br/>Page controller"]
  Page --> ConnectionMap["agent-connection-map.tsx<br/>SVG pathway layer"]
  Page --> AgentCard["agent-workspace-card.tsx<br/>Per-agent panel"]
  Page --> ResourceCard["shared-resource-card.tsx<br/>Shared resource panel"]
  Page --> Shell["IdeShell<br/>(external layout)"]
  Page --> Badge["Badge<br/>(external UI)"]
  Page --> Button["Button<br/>(external UI)"]
  Page --> Cn["cn<br/>(utility)"]
```

**Diagram sources**
- [App.tsx:61-85](file://design/studio/src/App.tsx#L61-L85)
- [CollaborativeWorkspace.tsx:1-20](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L1-L20)

**Section sources**
- [App.tsx:61-85](file://design/studio/src/App.tsx#L61-L85)
- [CollaborativeWorkspace.tsx:1-20](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L1-L20)

## Core Components
The collaborative workspace is composed of one page controller and three kokonut components.

| Component | Role | Key Props or Types | Interaction Model |
|---|---|---|---|
| `CollaborativeWorkspace` | Orchestrates agent state, active link, live playback, sidebar, tabs, and status bar | None exported beyond React element | Renders graph, nodes, and resource cards |
| `AgentConnectionMap` | Draws static curved SVG paths for agent-resource and peer links; highlights the active link | `activeLink: LinkId` | Pure visualization; no user interaction |
| `AgentWorkspaceCard` | Displays an agent’s tasks, files, diff summary, and current activity | `id`, `name`, `agent`, `initials`, `tasks`, `files`, `activity`, `activityDetail`, `diff`, `onTaskToggle` | Task toggle callback |
| `SharedResourceCard` | Displays a shared resource (memory, browser, skills) and lets the user select which agent is interacting with it | `kind`, `activeAgent`, `onActivate` | Activates an agent for the resource |

**Section sources**
- [CollaborativeWorkspace.tsx:1-183](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L1-L183)
- [agent-connection-map.tsx:1-52](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L1-L52)
- [agent-workspace-card.tsx:1-134](file://design/studio/src/components/kokonut/agent-workspace-card.tsx#L1-L134)
- [shared-resource-card.tsx:1-76](file://design/studio/src/components/kokonut/shared-resource-card.tsx#L1-L76)

## Architecture Overview
At runtime, the page owns mutable state and delegates rendering to small, focused components. The key idea is that **the active link determines both the visual highlight on the graph and the contextual information shown in the agent cards and status area**.

```mermaid
sequenceDiagram
  participant User as "User"
  participant Page as "CollaborativeWorkspace"
  participant Map as "AgentConnectionMap"
  participant Alex as "AgentWorkspaceCard (Alex)"
  participant Sarah as "AgentWorkspaceCard (Sarah)"
  participant Memory as "SharedResourceCard (memory)"
  participant Browser as "SharedResourceCard (browser)"
  participant Skills as "SharedResourceCard (skills)"

  User->>Page: Click "Live trace"
  Page->>Page: Start interval advancing activeLink
  Page->>Map: Render with activeLink
  Page->>Alex: Update activity when selected agent matches
  Page->>Sarah: Update activity when selected agent matches
  User->>Memory: Click memory resource
  Memory->>Page: onActivate("memory")
  Page->>Page: Set activeLink to "alex-memory" or "sarah-memory"
  Page->>Page: Stop live playback
  Page->>Map: Re-render with new activeLink
```

**Diagram sources**
- [CollaborativeWorkspace.tsx:41-183](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L41-L183)
- [agent-connection-map.tsx:29-52](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L29-L52)
- [shared-resource-card.tsx:31-76](file://design/studio/src/components/kokonut/shared-resource-card.tsx#L31-L76)

## Detailed Component Analysis

### CollaborativeWorkspace Page
The page is the single source of truth for:

- Initial task lists for Alex and Sarah.
- Initial file change lists.
- Playback order of connection IDs.
- Current activity label derived from the active link.
- Sidebar content and IDE shell configuration.
- Live trace timer.
- Task toggling.
- Resource activation.

Key responsibilities:

1. **State ownership**: `tasks`, `activeLink`, and `isPlaying` are held in the page.
2. **Playback loop**: When playing, a `setInterval` cycles through predefined `LinkId`s every 2200 milliseconds.
3. **Activity resolution**: A helper function maps a link ID to a human-readable title and detail string.
4. **Agent selection**: The active link prefix determines whether Alex or Sarah is currently selected.
5. **Task mutation**: Tasks are immutable records keyed by agent ID; toggling returns a new record.
6. **Resource activation**: Selecting a resource clears the playback and updates the active link through `linkForResource`.

```mermaid
flowchart TD
  Start(["Page render"]) --> CheckPlaying{"Is live trace playing?"}
  CheckPlaying -->|No| Idle["Keep current activeLink"]
  CheckPlaying -->|Yes| Advance["Advance index through PLAYBACK array"]
  Advance --> SetActive["Set activeLink to next link"]
  SetActive --> Render["Re-render page and children"]
  Idle --> Render
  Render --> Activity["Compute activity from activeLink"]
  Activity --> SelectAgent["Select Alex or Sarah"]
  SelectAgent --> Children["Render graph, agent cards, resource cards"]
```

**Diagram sources**
- [CollaborativeWorkspace.tsx:21-100](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L21-L100)

**Section sources**
- [CollaborativeWorkspace.tsx:21-183](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L21-L183)

### AgentConnectionMap
This component draws seven connection pathways using absolute SVG paths inside a fixed viewport:

- Alex ↔ installed skills
- Sarah ↔ installed skills
- Alex ↔ browser
- Sarah ↔ browser
- Alex ↔ memory
- Sarah ↔ memory
- Alex ↔ Sarah

It does not own state. Instead, it compares `activeLink` with each link definition and applies an active class so styling can highlight the correct path. It also includes an `aria-live="polite"` region describing the active connection for assistive technology.

Important implementation details:

- `LinkId` is a union type covering all supported connections.
- `linkForResource` derives a link ID from an agent ID and resource ID.
- Active paths receive both a base line and a blurred, glowing duplicate.
- The SVG is marked as `role="img"` with descriptive labels per connection group.

```mermaid
classDiagram
  class AgentConnectionMap {
    +props.activeLink : LinkId
    +render() SVG
  }

  class LinkDefinition {
    +id : LinkId
    +label : string
    +path : string
  }

  class LinkId {
    <<union>>
    "alex-memory"
    "sarah-memory"
    "alex-browser"
    "sarah-browser"
    "alex-skills"
    "sarah-skills"
    "peer"
  }

  AgentConnectionMap --> LinkDefinition : "iterates"
  AgentConnectionMap --> LinkId : "consumes"
```

**Diagram sources**
- [agent-connection-map.tsx:1-52](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L1-L52)

**Section sources**
- [agent-connection-map.tsx:1-52](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L1-L52)

### AgentWorkspaceCard
The agent workspace card represents one lane’s agent. Its data model has three parts:

| Concept | Type | Meaning |
|---|---|---|
| `AgentId` | `"alex" \| "sarah"` | Lane identity used across components |
| `AgentTask` | `{ id, label, done }` | Checklist item |
| `AgentFile` | `{ path, change }` | File touched, with change kind |

The card renders:

- Header with initials, name, online indicator, agent label, and live badge.
- Task checklist with completion count and toggleable items.
- Code activity section with sample diff lines and addition/deletion counts.
- Files touched list with change-type coloring.
- Current activity banner describing what the agent is doing.

Accessibility notes:

- Each section uses `aria-labelledby` pointing to its heading.
- Task buttons use `aria-pressed` and descriptive labels.
- Status indicators include visible text and semantic badges.

```mermaid
classDiagram
  class AgentWorkspaceCard {
    +props.id : AgentId
    +props.name : string
    +props.agent : string
    +props.initials : string
    +props.tasks : AgentTask[]
    +props.files : AgentFile[]
    +props.activity : string
    +props.activityDetail : string
    +props.diff.additions : number
    +props.diff.deletions : number
    +onTaskToggle(taskId)
  }

  class AgentTask {
    +id : string
    +label : string
    +done : boolean
  }

  class AgentFile {
    +path : string
    +change : "added"|"modified"|"review"
  }

  AgentWorkspaceCard --> AgentTask : "renders"
  AgentWorkspaceCard --> AgentFile : "renders"
```

**Diagram sources**
- [agent-workspace-card.tsx:1-134](file://design/studio/src/components/kokonut/agent-workspace-card.tsx#L1-L134)

**Section sources**
- [agent-workspace-card.tsx:1-134](file://design/studio/src/components/kokonut/agent-workspace-card.tsx#L1-L134)

### SharedResourceCard
The shared resource card models three kinds of shared surfaces:

| Resource kind | Title | Subtitle | Purpose |
|---|---|---|---|
| `memory` | Central memory | Shared state for both lanes | Shows version, history, and metadata counts |
| `browser` | Shared browser | One preview surface for the session | Shows a mock preview frame |
| `skills` | Installed skills | Capabilities available to every agent | Lists available skills |

Behavior:

- When `activeAgent` is present, the card becomes visually active.
- The footer contains per-agent activation buttons.
- Selecting an agent calls `onActivate(agent)` so the page can update the active link.
- The resource icon changes according to the resource kind.

```mermaid
flowchart TD
  Render["Render SharedResourceCard"] --> Kind{"Resource kind"}
  Kind -->|memory| ShowMemory["Show shared state, history, metadata"]
  Kind -->|browser| ShowBrowser["Show mock browser preview"]
  Kind -->|skills| ShowSkills["Show installed skills grid"]
  ShowMemory --> Footer["Per-agent activation footer"]
  ShowBrowser --> Footer
  ShowSkills --> Footer
  Footer --> OnActivate["Call onActivate(agent)"]
```

**Diagram sources**
- [shared-resource-card.tsx:1-76](file://design/studio/src/components/kokonut/shared-resource-card.tsx#L1-L76)

**Section sources**
- [shared-resource-card.tsx:1-76](file://design/studio/src/components/kokonut/shared-resource-card.tsx#L1-L76)

### Route Registration
The page is registered under `/collaborative-workspace`. The route table intentionally prevents unknown routes from falling back to unrelated pages.

```mermaid
graph LR
  Router["useRoute()"] --> Match["Find matching ROUTES entry"]
  Match --> NotFound{"Match found?"}
  NotFound -->|No| NotFoundPage["NotFound page"]
  NotFound -->|Yes| RenderTable["RENDER[match.path]()"]
  RenderTable --> Collaborative["/collaborative-workspace → CollaborativeWorkspace"]
```

**Diagram sources**
- [App.tsx:61-85](file://design/studio/src/App.tsx#L61-L85)

**Section sources**
- [App.tsx:61-85](file://design/studio/src/App.tsx#L61-L85)

## Dependency Analysis
The collaborative workspace introduces a small but deliberate dependency boundary:

- The page imports the three kokonut components.
- The page imports external layout, badge, button, and utility modules.
- `AgentConnectionMap` imports only types from the other two kokonut components; it does not import the page.
- `SharedResourceCard` imports the `AgentId` type from `AgentWorkspaceCard`.
- `AgentWorkspaceCard` has no kokonut dependencies of its own.

```mermaid
graph TD
  Page["CollaborativeWorkspace.tsx"] --> Conn["agent-connection-map.tsx"]
  Page --> Agent["agent-workspace-card.tsx"]
  Page --> Res["shared-resource-card.tsx"]
  Conn --> AgentTypes["AgentId type"]
  Res --> AgentTypes
```

**Diagram sources**
- [CollaborativeWorkspace.tsx:1-20](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L1-L20)
- [agent-connection-map.tsx:1-5](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L1-L5)
- [shared-resource-card.tsx:1-5](file://design/studio/src/components/kokonut/shared-resource-card.tsx#L1-L5)

There is no circular runtime dependency because:

- `AgentConnectionMap` consumes only the `AgentId` type, not the component.
- `SharedResourceCard` consumes only the `AgentId` type.
- The page imports both components and both link/resource types.

**Section sources**
- [CollaborativeWorkspace.tsx:1-20](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L1-L20)
- [agent-connection-map.tsx:1-5](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L1-L5)
- [shared-resource-card.tsx:1-5](file://design/studio/src/components/kokonut/shared-resource-card.tsx#L1-L5)

## Performance Considerations
- **Graph rendering**: The SVG pathway layer is static except for CSS-driven active highlighting. There is no animation loop running in the SVG itself, which avoids unnecessary reflows.
- **Playback timer**: The live trace uses `setInterval` with cleanup via `useEffect` return value. Stopping playback is important when the user manually selects a resource.
- **State granularity**: Task state is keyed by agent ID and updated immutably, avoiding deep object mutation.
- **Memoization**: `activity` is memoized against `activeLink`, preventing recomputation unless the active link changes.
- **Layout cost**: The page positions agent nodes and resource cards absolutely inside a relative container. This is appropriate for a fixed collaborative graph but should be reconsidered if the layout becomes responsive at large breakpoints without careful bounds testing.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### The graph shows no highlighted connection
Check whether `activeLink` is defined and matches one of the expected `LinkId` values. If the page is paused, the active link remains whatever was last selected or initialized.

**Section sources**
- [CollaborativeWorkspace.tsx:41-80](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L41-L80)
- [agent-connection-map.tsx:29-52](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L29-L52)

### Selecting a resource does not change the graph
Ensure `onActivate` is wired to call `selectResource(agent, resource)`, which sets `activeLink` to `linkForResource(agent, resource)` and stops playback. If the URL route is involved, verify that `/collaborative-workspace` still resolves to `CollaborativeWorkspace`.

**Section sources**
- [CollaborativeWorkspace.tsx:82-110](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L82-L110)
- [agent-connection-map.tsx:24-27](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L24-L27)
- [App.tsx:61-85](file://design/studio/src/App.tsx#L61-L85)

### Task toggles do not persist across re-renders
Task state is local to the page component. Toggling creates a new record; if you later move tasks into a store or backend, ensure the new state shape preserves the existing `id`, `label`, and `done` fields.

**Section sources**
- [CollaborativeWorkspace.tsx:21-40](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L21-L40)
- [agent-workspace-card.tsx:5-35](file://design/studio/src/components/kokonut/agent-workspace-card.tsx#L5-L35)

### Accessibility labels are missing for screen readers
The connection map includes an `aria-live="polite"` region and descriptive `aria-label` attributes per connection group. If you add new links, add both a visible label and an accessible label.

**Section sources**
- [agent-connection-map.tsx:29-52](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L29-L52)

### Tests fail after renaming agents or resources
The test asserts presence of page headings, agent names, shared resource titles, connection labels, and node sections. Renaming `Alex`, `Sarah`, `Central memory`, `Shared browser`, or `Installed skills` requires updating the test expectations.

**Section sources**
- [collaborative-workspace.test.tsx:1-35](file://design/studio/test/pages/collaborative-workspace.test.tsx#L1-L35)

## Conclusion
The Collaborative Workspace is a new, purpose-built design surface for visualizing two-agent lane collaboration. It combines:

- A page-level controller managing playback, activity, tasks, and resource selection.
- An SVG-based agent connection map for pathway visualization.
- Per-agent workspace cards for task and code context.
- Shared resource cards for memory, browser, and skills.

Its architecture favors small props interfaces, clear link IDs, and explicit accessibility annotations. The most important contract is that `activeLink` is the single source of truth connecting the graph, the status area, and the agent cards. Future extensions should preserve that contract rather than introducing hidden state between the components.