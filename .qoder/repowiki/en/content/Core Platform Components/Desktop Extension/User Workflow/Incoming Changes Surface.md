# Incoming Changes Surface

<cite>
**Referenced Files in This Document**
- [incoming-changes-read.ts](file://apps/desktop-extension/src/session/incoming-changes-read.ts)
- [incoming-changes.ts](file://apps/desktop-extension/src/session/incoming-changes.ts)
- [host.ts](file://apps/desktop-extension/src/shell/host.ts)
- [vscode-host.ts](file://apps/desktop-extension/src/shell/vscode-host.ts)
- [routes.ts](file://design/studio/src/lib/routes.ts)
- [IncomingChanges.tsx](file://design/studio/src/pages/IncomingChanges.tsx)
</cite>

## Update Summary
**Changes Made**
- Updated the Desktop Extension Architecture section to reflect the new required `setIncomingChanges` host interface and per-host paint responsibility.
- Added documentation for the ten-per-lane snapshot paging strategy and commit-to-commit diff computation.
- Documented the signed-out surface behavior that repaints with zero rows when credentials change.
- Clarified the separation between the desktop extension's data model (which handles real API calls and bridge operations) and the studio page (which presents mock data).
- Updated diagrams to show the complete flow from shell through read layer to presentation.

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Desktop Extension Implementation](#desktop-extension-implementation)
7. [Studio Page Implementation](#studio-page-implementation)
8. [Dependency Analysis](#dependency-analysis)
9. [Performance Considerations](#performance-considerations)
10. [Troubleshooting Guide](#troubleshooting-guide)
11. [Conclusion](#conclusion)

## Introduction
The incoming changes surface exists in two complementary implementations: a production-ready desktop extension that reads real snapshots from the CodeHaven server and computes diffs using the local Git bridge, and a studio page that demonstrates the same review workflow with mock data. The desktop extension is the authoritative implementation for live sessions, while the studio page serves as a development and demonstration surface.

The desktop extension's incoming changes system consists of a pure data model (`incoming-changes.ts`) that derives presentation rows from server snapshots and local Git state, a read layer (`incoming-changes-read.ts`) that fetches snapshots and computes diffs, and a shell host interface that requires every editor implementation to paint the resulting view.

**Updated** The architecture now includes a required host painting contract and a signed-out surface that clears previous session data when credentials change.

## Project Structure
The incoming changes system spans both the desktop extension (production) and studio (development/demonstration):

| File | Responsibility |
|---|---|
| [`incoming-changes.ts`](file://apps/desktop-extension/src/session/incoming-changes.ts) | Pure data model that derives presentation rows from snapshots and Git state |
| [`incoming-changes-read.ts`](file://apps/desktop-extension/src/session/incoming-changes-read.ts) | Data fetching layer with pagination, diff computation, and preview generation |
| [`host.ts`](file://apps/desktop-extension/src/shell/host.ts) | Required shell interface including `setIncomingChanges` painting method |
| [`vscode-host.ts`](file://apps/desktop-extension/src/shell/vscode-host.ts) | VSCode implementation that paints the tree view |
| [`routes.ts`](file://design/studio/src/lib/routes.ts) | Studio route registration for `/incoming-changes` |
| [`IncomingChanges.tsx`](file://design/studio/src/pages/IncomingChanges.tsx) | Studio page with mock data and UI components |

```mermaid
graph TB
  subgraph "Desktop Extension"
    Read["incoming-changes-read.ts<br/>Fetch & compute"]
    Model["incoming-changes.ts<br/>Pure data model"]
    Host["host.ts<br/>Required interface"]
    Vscode["vscode-host.ts<br/>Tree view painter"]
  end
  
  subgraph "Studio"
    Routes["routes.ts<br/>Route registry"]
    Page["IncomingChanges.tsx<br/>Mock presentation"]
  end
  
  Read --> Model
  Model --> Host
  Host --> Vscode
  Routes --> Page
```

**Diagram sources**
- [incoming-changes-read.ts:1-358](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L1-L358)
- [incoming-changes.ts:1-592](file://apps/desktop-extension/src/session/incoming-changes.ts#L1-L592)
- [host.ts:1-149](file://apps/desktop-extension/src/shell/host.ts#L1-L149)
- [vscode-host.ts:1-659](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L659)
- [routes.ts:1-48](file://design/studio/src/lib/routes.ts#L1-L48)
- [IncomingChanges.tsx:1-201](file://design/studio/src/pages/IncomingChanges.tsx#L1-L201)

**Section sources**
- [incoming-changes-read.ts:1-358](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L1-L358)
- [incoming-changes.ts:1-592](file://apps/desktop-extension/src/session/incoming-changes.ts#L1-L592)
- [host.ts:1-149](file://apps/desktop-extension/src/shell/host.ts#L1-L149)
- [vscode-host.ts:1-659](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L659)
- [routes.ts:1-48](file://design/studio/src/lib/routes.ts#L1-L48)
- [IncomingChanges.tsx:1-201](file://design/studio/src/pages/IncomingChanges.tsx#L1-L201)

## Core Components
The incoming changes system has three primary layers:

### Pure Data Model
The `incoming-changes.ts` module defines the complete data structure for presenting incoming snapshots. It contains no network or filesystem access — only pure functions that derive user-facing text from server metadata and local Git state. Key responsibilities include:

- **Row derivation**: Converts snapshot states (published, reviewed, applied, conflicted) into user actions
- **Diff interpretation**: Explains why apply is unavailable for each absence reason
- **Preview synthesis**: Generates merge outcome descriptions
- **Signed-out presentation**: Provides a safe zero-row display when credentials are absent

### Read Layer
The `incoming-changes-read.ts` module handles all external dependencies:

- **API client injection**: Fetches snapshots from the CodeHaven server
- **Bridge client injection**: Computes diffs and previews using local Git
- **Pagination control**: Limits results to 10 snapshots per lane to prevent excessive subprocess calls
- **Error handling**: Distinguishes between missing commits, unavailable bridges, and Git failures

### Shell Interface
The `host.ts` interface requires every editor implementation to provide:

- **Painting contract**: A mandatory `setIncomingChanges` method that displays the derived presentation
- **Navigation support**: Methods to reveal and focus the incoming changes view
- **Command registration**: Integration with the editor's command palette

**Updated** The interface is now required rather than optional, making it impossible to run the shell without implementing the incoming changes surface.

**Section sources**
- [incoming-changes.ts:1-200](file://apps/desktop-extension/src/session/incoming-changes.ts#L1-L200)
- [incoming-changes-read.ts:1-120](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L1-L120)
- [host.ts:70-120](file://apps/desktop-extension/src/shell/host.ts#L70-L120)

## Architecture Overview
The incoming changes flow moves from server data through a pure model to a required host painting interface.

```mermaid
sequenceDiagram
  participant User as "User"
  participant Shell as "Shell Controller"
  participant Read as "readIncomingChanges"
  participant Api as "ApiClient"
  participant Bridge as "BridgeClient"
  participant Model as "deriveIncomingChanges"
  participant Host as "ShellHost.setIncomingChanges"
  participant View as "VSCode Tree View"

  User->>Shell: Open incoming changes
  Shell->>Read: Fetch snapshots & diffs
  Read->>Api: GET /sessions/:id/snapshots (per lane, limit=10)
  Api-->>Read: Return snapshot metadata
  Read->>Bridge: git.diff (for actionable snapshots)
  Bridge-->>Read: Return file counts & paths
  Read->>Model: Derive presentation rows
  Model-->>Read: Return IncomingChangesPresentation
  Read->>Host: setIncomingChanges(presentation)
  Host->>View: Paint tree with rows & next action
  View-->>User: Display incoming changes
```

**Diagram sources**
- [incoming-changes-read.ts:280-358](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L280-L358)
- [incoming-changes.ts:520-592](file://apps/desktop-extension/src/session/incoming-changes.ts#L520-L592)
- [host.ts:100-120](file://apps/desktop-extension/src/shell/host.ts#L100-L120)
- [vscode-host.ts:350-450](file://apps/desktop-extension/src/shell/vscode-host.ts#L350-L450)

## Detailed Component Analysis

### Data Model: `incoming-changes.ts`
The pure model defines the complete vocabulary for presenting incoming changes:

#### Row States and Actions
Each snapshot state maps to specific user actions:

| State | Action | Condition |
|---|---|---|
| `published` | Review | Author is not the viewer |
| `reviewed` | Apply | Diff was computed and base is current |
| `applied` | None | Already landed in target lane |
| `conflicted` | Resolve | Conflicts exist in viewer's own lane |

#### Absence Reasons
When diffs cannot be computed, the model provides specific guidance:

- `commit_not_local`: The snapshot's commit doesn't exist locally
- `bridge_unavailable`: The local Git bridge isn't running
- `no_folder_open`: No workspace folder is open in the editor
- `no_matching_workspace`: The bridge has no approved workspace for the folder
- `git_failed`: The repository couldn't be read

#### Signed-Out Presentation
A special presentation handles credential changes by showing zero rows with the message "Nothing was read: you are signed out" and directing users to sign in again.

**Section sources**
- [incoming-changes.ts:1-200](file://apps/desktop-extension/src/session/incoming-changes.ts#L1-L200)
- [incoming-changes.ts:584-592](file://apps/desktop-extension/src/session/incoming-changes.ts#L584-L592)

### Read Layer: `incoming-changes-read.ts`
The read layer manages external dependencies with careful error handling:

#### Ten-Per-Lane Pagination
The constant `PAGE = 10` limits each lane's snapshot query to prevent excessive network calls and subprocess spawns. Without this limit, a lane with many snapshots could trigger one Git subprocess per snapshot on each paint operation.

#### Commit-to-Commit Diffs
Diffs are computed using `baseCommit..headCommit` rather than worktree paths because snapshots may outlive their original worktrees and come from other machines. This ensures the diff accurately represents what the snapshot captured.

#### Selective Preview Computation
Merge previews are only attempted for `reviewed` snapshots where the diff was successfully computed. A failed preview degrades gracefully to no preview sentence rather than failing the entire read.

#### Parallel Execution
Lane reads and diff computations run in parallel to minimize paint latency while maintaining independent error handling.

**Section sources**
- [incoming-changes-read.ts:120-200](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L120-L200)
- [incoming-changes-read.ts:280-358](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L280-L358)

### Shell Interface: `host.ts`
The shell interface defines the minimum contract for editor implementations:

#### Required Painting Method
`setIncomingChanges(presentation: IncomingChangesPresentation)` is now mandatory. The interface comment explicitly states that "a host that cannot paint it cannot run the shell," making this a hard requirement rather than an optional enhancement.

#### View Management
The interface includes both painting and navigation methods:
- `setIncomingChanges`: Updates the view with new data
- `revealIncomingChanges`: Brings the incoming changes view into focus

#### Command Integration
Hosts must register commands for review and apply actions, allowing the incoming changes surface to integrate with the editor's command palette and keyboard shortcuts.

**Section sources**
- [host.ts:90-120](file://apps/desktop-extension/src/shell/host.ts#L90-L120)

### VSCode Implementation: `vscode-host.ts`
The VSCode-specific implementation creates a tree view that mirrors the structure of other shell surfaces:

#### Tree Structure
Each incoming changes view follows the same pattern as Mission Control and context preview:
- Summary node with title and subtitle
- Next action node with prominent styling
- Notice node when there are no rows
- Individual row nodes with expandable details

#### Row Details
Each row can expand to show:
- Block reasons (why apply is unavailable)
- Preview outcomes (what merging would do)
- Conflict status and resolution guidance

**Section sources**
- [vscode-host.ts:350-450](file://apps/desktop-extension/src/shell/vscode-host.ts#L350-L450)
- [vscode-host.ts:450-659](file://apps/desktop-extension/src/shell/vscode-host.ts#L450-L659)

## Desktop Extension Implementation
The desktop extension provides the production implementation with full API and Git integration:

### Client Injection Pattern
Both `ApiClient` and optional `BridgeClient` are injected as function parameters rather than global dependencies. This design enables:
- Unit testing without network or Git dependencies
- Live testing against real servers and bridges
- Clear separation between pure logic and side effects

### Error Boundary Strategy
The system distinguishes between different types of failures:
- Lane read failures terminate the entire operation (partial truth is worse than no truth)
- Diff computation failures degrade to absence sentences
- Preview failures are ignored since they're optional information
- Bridge availability affects only whether local Git operations can run

### Credential Change Handling
When authentication changes, the system repaints with the signed-out presentation instead of retaining stale data from the previous session. This prevents displaying another user's session rows after logout.

**Section sources**
- [incoming-changes-read.ts:1-120](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L1-L120)
- [incoming-changes.ts:584-592](file://apps/desktop-extension/src/session/incoming-changes.ts#L584-L592)

## Studio Page Implementation
The studio page provides a development and demonstration surface using mock data:

### Mock Data Strategy
All snapshot data, diffs, and conflict information are hardcoded constants rather than fetched from APIs. This allows the studio page to demonstrate the complete UI flow without backend dependencies.

### UI Components
The page uses shared studio components:
- `AiDiffReview` for file-level diff visualization
- `Badge` and `Button` for consistent styling
- `IdeShell` for layout consistency with other studio pages

### Route Integration
The studio registers `/incoming-changes` as one of 31 routes in the shared route table, making it accessible from the dashboard and memory queue tabs.

**Section sources**
- [IncomingChanges.tsx:1-201](file://design/studio/src/pages/IncomingChanges.tsx#L1-L201)
- [routes.ts:1-48](file://design/studio/src/lib/routes.ts#L1-L48)

## Dependency Analysis
The incoming changes system has clear dependency boundaries:

```mermaid
graph LR
  subgraph "External Dependencies"
    Api["ApiClient<br/>Server API"]
    Bridge["BridgeClient<br/>Local Git"]
  end
  
  subgraph "Core System"
    Read["incoming-changes-read.ts<br/>Data fetching"]
    Model["incoming-changes.ts<br/>Pure model"]
    Host["host.ts<br/>Interface"]
  end
  
  subgraph "Implementations"
    Vscode["vscode-host.ts<br/>VSCode UI"]
    Studio["IncomingChanges.tsx<br/>Studio UI"]
  end
  
  Api --> Read
  Bridge --> Read
  Read --> Model
  Model --> Host
  Host --> Vscode
  Host -.-> Studio
```

**Diagram sources**
- [incoming-changes-read.ts:1-50](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L1-L50)
- [incoming-changes.ts:1-100](file://apps/desktop-extension/src/session/incoming-changes.ts#L1-L100)
- [host.ts:1-50](file://apps/desktop-extension/src/shell/host.ts#L1-L50)

### Coupling Characteristics
- **Low coupling to UI**: The pure model has no dependencies on any UI framework
- **High cohesion**: Each module has a single, well-defined responsibility
- **Testability**: External dependencies are injected for easy mocking
- **Extensibility**: New host implementations only need to satisfy the interface contract

**Section sources**
- [incoming-changes-read.ts:1-120](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L1-L120)
- [incoming-changes.ts:1-100](file://apps/desktop-extension/src/session/incoming-changes.ts#L1-L100)
- [host.ts:1-50](file://apps/desktop-extension/src/shell/host.ts#L1-L50)

## Performance Considerations
The incoming changes system is designed for responsive interaction during frequent repaints:

### Pagination Strategy
The ten-per-lane limit prevents exponential growth in subprocess calls. Without pagination, a lane with 50 snapshots would spawn 50 Git processes on each paint operation.

### Parallel Operations
Independent lane reads and diff computations execute concurrently to minimize total latency while preserving error isolation.

### Selective Computation
Only actionable snapshots (published or reviewed) get diffs computed. Applied and conflicted snapshots skip expensive Git operations since their state is already determined.

### Memory Efficiency
The system avoids caching between reads, treating each call as a fresh snapshot of server state. This trades memory for accuracy but simplifies the overall architecture.

**Updated** The signed-out presentation prevents memory leaks by clearing previous session data rather than retaining stale rows from disconnected users.

[No sources needed since this section summarizes design principles already analyzed above]

## Troubleshooting Guide

### Symptom: Shell won't start without incoming changes implementation
**Cause:** The `setIncomingChanges` method is now required by the shell interface.  
**Meaning:** Every host implementation must provide the incoming changes painting capability.  
**Resolution:** Implement `setIncomingChanges` in your host class, even if it just stores the presentation for later display.

**Section sources**
- [host.ts:100-120](file://apps/desktop-extension/src/shell/host.ts#L100-L120)

### Symptom: Too many Git subprocesses spawning
**Cause:** The pagination limit may have been removed or increased beyond the default of 10.  
**Meaning:** Each actionable snapshot triggers a Git subprocess for diff computation.  
**Resolution:** Ensure `PAGE = 10` remains unchanged and verify that `readSnapshots` receives the correct limit parameter.

**Section sources**
- [incoming-changes-read.ts:120-140](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L120-L140)

### Symptom: Apply button shows but fails immediately
**Cause:** The snapshot's commit isn't available locally, or the base commit is stale.  
**Meaning:** The diff computation succeeded but the actual merge would fail.  
**Resolution:** Pull the necessary commits from the remote repository or update the local branch.

**Section sources**
- [incoming-changes.ts:200-400](file://apps/desktop-extension/src/session/incoming-changes.ts#L200-L400)

### Symptom: Stale data appears after logout
**Cause:** The signed-out presentation isn't being painted when credentials change.  
**Meaning:** Previous session data persists in the view instead of being cleared.  
**Resolution:** Ensure `signedOutIncomingChanges` is called when authentication state changes, providing the zero-row presentation.

**Section sources**
- [incoming-changes.ts:584-592](file://apps/desktop-extension/src/session/incoming-changes.ts#L584-L592)

### Symptom: Studio page works but desktop extension shows nothing
**Cause:** The two implementations serve different purposes - studio uses mock data, extension needs real API access.  
**Meaning:** The studio page is for development/demo; the extension is for production use.  
**Resolution:** Verify API connectivity and bridge availability for the desktop extension, or use the studio page for UI testing.

**Section sources**
- [IncomingChanges.tsx:1-201](file://design/studio/src/pages/IncomingChanges.tsx#L1-L201)
- [incoming-changes-read.ts:1-120](file://apps/desktop-extension/src/session/incoming-changes-read.ts#L1-L120)

## Conclusion
The incoming changes surface has evolved from a simple studio page into a comprehensive system with distinct production and development implementations. The desktop extension provides a robust, testable architecture with proper error handling, pagination, and credential management, while the studio page offers a convenient development environment for UI iteration.

Key architectural decisions include the pure data model pattern, required host painting interface, selective Git diff computation, and signed-out surface handling. These choices enable reliable operation across different environments while maintaining clear separation between business logic and presentation concerns.

The system's design supports both immediate usability (responsive UI with parallel operations) and long-term maintainability (clear interfaces, testable components, and explicit error handling). As the platform evolves, this foundation allows new editor implementations to integrate seamlessly while preserving the core incoming changes workflow.