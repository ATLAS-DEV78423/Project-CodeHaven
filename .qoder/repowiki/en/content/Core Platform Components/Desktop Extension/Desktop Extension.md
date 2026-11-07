# Desktop Extension

<cite>
**Referenced Files in This Document**   
- [package.json](file://apps/desktop-extension/package.json)
- [extension.ts](file://apps/desktop-extension/src/extension.ts)
- [activate.ts](file://apps/desktop-extension/src/shell/activate.ts)
- [host.ts](file://apps/desktop-extension/src/shell/host.ts)
- [vscode-host.ts](file://apps/desktop-extension/src/shell/vscode-host.ts)
- [bridge-manager.ts](file://apps/desktop-extension/src/shell/bridge-manager.ts)
- [model.ts](file://apps/desktop-extension/src/shell/model.ts)
- [commands.ts](file://apps/desktop-extension/src/shell/commands.ts)
- [account.ts](file://apps/desktop-extension/src/shell/account.ts)
- [exclusions.ts](file://apps/desktop-extension/src/shell/exclusions.ts)
- [client.ts](file://apps/desktop-extension/src/bridge-client/client.ts)
- [errors.ts](file://apps/desktop-extension/src/bridge-client/errors.ts)
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [credential.ts](file://apps/desktop-extension/src/session/credential.ts)
- [providers.ts](file://apps/desktop-extension/src/session/providers.ts)
- [context-preview.ts](file://apps/desktop-extension/src/session/context-preview.ts)
- [main.ts](file://apps/local-agent-bridge/src/main.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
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
The CodeHaven desktop extension is a VS Code extension that lets users collaborate with local coding agents through Git-backed lanes. It does not activate on startup; instead, it initializes configuration, creates a host abstraction for the editor, and starts a shell whose UI remains idle until the user connects to the local agent bridge. The extension exposes views, commands, status bar integration, context menus, and an account flow, while delegating local file and process operations to a separate local agent bridge process.

## Project Structure
The desktop extension lives under `apps/desktop-extension`. Its main entry point exports `activate`, which reads settings, resolves the default bridge session path, constructs an API client when a server base URL is configured, and hands control to the shell. The shell layer is intentionally isolated from the VS Code API by a `ShellHost` interface, so its state machines can be tested without a live editor.

```mermaid
graph TB
  Extension["extension.ts<br/>Extension entry"] --> Host["shell/host.ts<br/>ShellHost interface"]
  Extension --> BridgeClient["bridge-client/client.ts<br/>Local IPC client"]
  Extension --> ApiClient["session/api-client.ts<br/>Server API client"]
  Host --> VsCodeHost["shell/vscode-host.ts<br/>VS Code implementation"]
  Host --> Model["shell/model.ts<br/>Shell state and view model"]
  Host --> Account["shell/account.ts<br/>Sign-in and workspace selection"]
  Host --> BridgeManager["shell/bridge-manager.ts<br/>Bridge connection state machine"]
  VsCodeHost --> Views["Views: Collaboration, Mission Control, Context Preview"]
  VsCodeHost --> StatusBar["Status Bar Integration"]
  VsCodeHost --> Commands["Command Registration"]
```

**Diagram sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-200](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L200)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)
- [account.ts:1-200](file://apps/desktop-extension/src/shell/account.ts#L1-L200)
- [bridge-manager.ts:1-139](file://apps/desktop-extension/src/shell/bridge-manager.ts#L1-L139)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

## Core Components
- **Extension entry**: Resolves configuration, computes a per-user bridge session file path, optionally creates an API client, builds a VS Code host, and activates the shell.
- **Shell activation**: Owns all user-facing state, command handlers, view updates, and coordination between the bridge, account, provider registry, and session flows.
- **Shell host abstraction**: Defines every editor interaction the shell needs: workspace folders, trust, commands, status bar, views, messages, secrets, storage, exclusions, input, picker, and launch approval.
- **VS Code host**: Implements the shell host using VS Code APIs, tree data providers, status bar entries, global/workspace storage, and secret storage.
- **Bridge manager**: A thread-safe state machine for connecting to or disconnecting from the local bridge, guarding against stale completions and untrusted workspaces.
- **Shell model**: Derives the collaboration view rows, status bar presentation, and workspace/trust/bridge labels from raw editor state.
- **Account service**: Manages sign-in, token refresh, workspace selection, and control-plane reads; persists credentials in the OS keychain via the editor’s secret store.
- **Exclusions store**: Persists per-workspace preview exclusions in editor workspace state and serializes toggle operations so rapid clicks cannot lose changes.
- **Bridge client**: A typed Unix-domain socket client that validates protocol versions, handshake results, payloads, and responses against shared contracts.
- **API client**: A network client for the remote CodeHaven service that enforces origin safety, typed failures, and strict credential handling.

**Section sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-200](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L200)
- [bridge-manager.ts:1-139](file://apps/desktop-extension/src/shell/bridge-manager.ts#L1-L139)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)
- [account.ts:1-200](file://apps/desktop-extension/src/shell/account.ts#L1-L200)
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

## Architecture Overview
The extension follows a layered architecture:

1. **Extension manifest and entry**: Declares activation events (none), commands, views, menus, and settings. The `activate` function performs minimal initialization and delegates rendering to the shell.
2. **Shell layer**: Pure orchestration and state derivation. It owns UI updates and user flows but never imports the VS Code API directly.
3. **Host layer**: A thin adapter over VS Code APIs. Tests can supply a fake host because the shell depends only on the `ShellHost` interface.
4. **Session services**: Account management, provider registry, context preview derivation, lane execution, and remote API access.
5. **Transport layers**:
   - Local bridge client communicates with the local agent bridge over a Unix domain socket.
   - Remote API client communicates with the backend service over HTTPS.

```mermaid
graph TB
  User["User"] --> VSCode["VS Code Editor"]
  VSCode --> ExtensionEntry["extension.ts"]
  ExtensionEntry --> ShellActivate["shell/activate.ts"]
  ShellActivate --> ShellModel["shell/model.ts"]
  ShellActivate --> AccountService["shell/account.ts"]
  ShellActivate --> BridgeManager["shell/bridge-manager.ts"]
  ShellActivate --> ProviderRegistry["session/providers.ts"]
  ShellActivate --> ContextPreview["session/context-preview.ts"]
  ShellActivate --> VsCodeHost["shell/vscode-host.ts"]
  VsCodeHost --> Views["Collaboration View<br/>Mission Control Panel<br/>Context Preview View"]
  VsCodeHost --> StatusBar["Status Bar"]
  VsCodeHost --> ContextMenus["View Title Menu"]
  ShellActivate --> BridgeClient["bridge-client/client.ts"]
  BridgeClient --> LocalBridge["local-agent-bridge/server.ts"]
  LocalBridge --> Filesystem["Git Worktrees<br/>Snapshots<br/>Processes"]
  ShellActivate --> ApiClient["session/api-client.ts"]
  ApiClient --> Backend["CodeHaven Backend Service"]
```

**Diagram sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)
- [vscode-host.ts:1-200](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L200)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

## Detailed Component Analysis

### Extension Activation and Configuration Schema
The extension manifest declares:
- No automatic activation events.
- An activity bar container named Codehaven.
- Three views: Collaboration, Mission Control, and Context Preview.
- Eight commands covering bridge lifecycle, authentication, view navigation, context exclusion, and lane launching.
- A configuration section with three properties:
  - `codehaven.bridge.sessionFilePath`: Path to the local bridge session file.
  - `codehaven.api.baseUrl`: Base URL for the backend; empty means no server and sign-in is unavailable.
  - `codehaven.provider`: Agent provider enum with a default of `opencode`.
- A menu item attaching the connect command to the Collaboration view title.

The runtime activation:
- Reads `codehaven.bridge.sessionFilePath`; if empty, it computes a per-user temporary directory path.
- Reads `codehaven.provider` and falls back to the default provider id.
- Optionally reads `codehaven.api.baseUrl`, warns if it is not a valid HTTP(S) URL, and creates an API client when present.
- Creates a VS Code host and activates the shell, subscribing both the shell controller and host to the extension context.

```mermaid
flowchart TD
  Start(["Extension activate"]) --> ReadConfig["Read codehaven settings"]
  ReadConfig --> SessionPath{"Session file path set?"}
  SessionPath -->|Yes| UseConfig["Use configured session path"]
  SessionPath -->|No| DefaultPath["Compute per-user session path"]
  UseConfig --> Provider["Read provider setting"]
  DefaultPath --> Provider
  Provider --> ApiUrl{"Backend base URL set?"}
  ApiUrl -->|No| CreateHost["Create VS Code host"]
  ApiUrl -->|Yes| ValidateUrl["Validate URL"]
  ValidateUrl --> UrlOk{"URL valid?"}
  UrlOk -->|No| WarnUrl["Show warning about invalid URL"]
  UrlOk -->|Yes| CreateApiClient["Create API client"]
  WarnUrl --> CreateHost
  CreateApiClient --> CreateHost
  CreateHost --> ActivateShell["Activate shell with host and connect callback"]
  ActivateShell --> Subscribe["Subscribe controller and host to extension context"]
  Subscribe --> End(["Extension initialized"])
```

**Diagram sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

### Shell Command System and Registration Pattern
The command system has two synchronized parts:
- The manifest declares command identifiers and titles.
- The shell registers handlers for exactly those identifiers.

This prevents palette and view rows from invoking commands the shell does not know how to handle. The command IDs are centralized in `commands.ts` and include bridge connection, sign-in/out, view opening, context exclusion toggling, and lane launching.

Activation wiring:
- The shell registers each command through `host.registerCommand`.
- Commands may receive an optional argument, commonly a row identifier from a tree view.
- Handlers validate arguments and surface errors through the host’s message methods rather than throwing into VS Code.

```mermaid
sequenceDiagram
  participant Manifest as "Extension Manifest"
  participant Shell as "shell/activate.ts"
  participant Host as "shell/vscode-host.ts"
  participant Manager as "shell/bridge-manager.ts"
  participant Client as "bridge-client/client.ts"

  Manifest->>Shell: Declare command ids and titles
  Shell->>Host: registerCommand(id, handler)
  User->>Host: Invoke command from palette or view
  Host->>Shell: Handler(argument?)
  Shell->>Manager: connectNow() or disconnect()
  Manager-->>Shell: State change
  Shell->>Client: Connect to local bridge
  Client-->>Manager: Connection result
  Manager-->>Shell: Final bridge state
  Shell->>Host: Update view, status bar, and messages
```

**Diagram sources**
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)
- [vscode-host.ts:1-200](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L200)
- [bridge-manager.ts:1-139](file://apps/desktop-extension/src/shell/bridge-manager.ts#L1-L139)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

**Section sources**
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)

### Local Agent Bridge Bridge
The local agent bridge is a separate Node process that listens on a Unix domain socket. The extension’s bridge client connects to this socket, reads a session file, negotiates protocol version and token, and then routes typed requests and responses.

Key responsibilities:
- Client-side validation of payload and response schemas.
- Error classification into codes such as `not_found`, `unsupported`, `invalid_request`, and internal failures.
- Request/response correlation through generated identifiers.
- Agent process lifecycle support: launch, write stdin, end input, stop, and event stream subscription.
- Git operations: status, identity, diff, snapshot creation, snapshot application, worktree creation/list/remove.

```mermaid
sequenceDiagram
  participant Extension as "desktop extension"
  participant BridgeClient as "bridge-client/client.ts"
  participant Socket as "Unix domain socket"
  participant BridgeMain as "local-agent-bridge/main.ts"
  participant BridgeServer as "local-agent-bridge/server.ts"

  Extension->>BridgeClient: connectBridge(sessionFilePath)
  BridgeClient->>Socket: openSocket(path)
  BridgeClient->>Socket: readSessionFile()
  BridgeClient->>Socket: handshake(protocolVersion, token)
  Socket-->>BridgeClient: handshakeResult
  Extension->>BridgeClient: request(command, payload)
  BridgeClient->>Socket: sendRequest(requestId, payload)
  Socket-->>BridgeClient: response or error
  BridgeClient-->>Extension: Typed result or BridgeError
```

**Diagram sources**
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)
- [main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)

**Section sources**
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)
- [errors.ts:1-31](file://apps/desktop-extension/src/bridge-client/errors.ts#L1-L31)
- [main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)

### UI Components: Views, Panels, Status Bar, and Context Menus
The extension contributes three views and one status bar entry:

- **Collaboration view**: A tree showing workspace state, trust status, local bridge status, sign-in action, and Mission Control shortcut.
- **Mission Control panel**: A tree showing session overview, next actions, and lane-related sections.
- **Context Preview view**: A tree showing memory entries, index hits, excluded items, byte budgets, and removal marks.
- **Status bar**: Shows bridge status and workspace trust, with warning colors when action is required.
- **Context menu**: The Collaboration view title includes a Connect Local Bridge action.

The VS Code host converts shell models into VS Code tree items, assigns icons, tooltips, descriptions, severity colors, and command bindings. It also manages event emitters for tree repainting and disposes resources when the extension shuts down.

```mermaid
classDiagram
  class ShellHost {
    +workspaceFolders()
    +isWorkspaceTrusted()
    +onWorkspaceTrustGranted(listener)
    +registerCommand(id, handler)
    +setStatusBar(presentation)
    +setViewItems(items)
    +setMissionControl(presentation)
    +revealMissionControl()
    +setContextPreview(presentation)
    +revealContextPreview()
    +showInformation(message)
    +showWarning(message)
    +secrets
    +storagePath(name)
    +exclusions
    +input(options)
    +pick(items)
    +confirmLaunch(presentation)
  }

  class VsCodeHost {
    +dispose()
  }

  class ShellState {
    +workspace
    +workspaceLabel
    +workspaceDetail
    +isTrusted
    +bridge
    +bridgeDetail
  }

  class StatusBarPresentation {
    +text
    +tooltip
    +iconId
    +themeColorId
  }

  ShellHost <|-- VsCodeHost : "implements"
  VsCodeHost --> ShellState : "renders"
  VsCodeHost --> StatusBarPresentation : "updates"
```

**Diagram sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-200](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L200)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [vscode-host.ts:1-200](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L200)
- [model.ts:1-253](file://apps/desktop-extension/src/shell/model.ts#L1-L253)

### Client-Side State Management
State is separated into focused components:

- **Bridge state**: Managed by `createBridgeManager`, which tracks `idle`, `connecting`, `connected`, `failed`, and `refused`. It guards against concurrent connections, stale asynchronous results, and workspace trust changes during connection.
- **Shell state**: Derived from workspace folders, trust, and bridge status. Labels and details are computed centrally so UI code stays declarative.
- **Account state**: Tracks signed-out and signed-in states, including reachable status, workspace binding, role, notices, and current session. Refresh logic clears dead credentials and avoids retry storms.
- **Exclusions state**: A per-workspace list of preview exclusions serialized through a queue so concurrent toggles do not overwrite each other.

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Connecting : "connectNow()"
  Connecting --> Connected : "connection succeeds"
  Connecting --> Refused : "workspace not trusted"
  Connecting --> Failed : "connection error"
  Connected --> Idle : "disconnect()"
  Failed --> Idle : "disconnect()"
  Refused --> Idle : "disconnect()"
```

**Diagram sources**
- [bridge-manager.ts:1-139](file://apps/desktop-extension/src/shell/bridge-manager.ts#L1-L139)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)

**Section sources**
- [bridge-manager.ts:1-139](file://apps/desktop-extension/src/shell/bridge-manager.ts#L1-L139)
- [model.ts:1-253](file://apps/desktop-extension/src/shell/model.ts#L1-L253)
- [account.ts:1-200](file://apps/desktop-extension/src/shell/account.ts#L1-L200)
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)

### Context Preview and Exclusions
The context preview derives rows from memory entries and index hits, preserving removed items as marked rows rather than deleting them. It separates memory bytes and index bytes so budget failures remain visible. Exclusions are stored per workspace and use prefixed identifiers so the exclusion store can split them into memory and hit lists.

```mermaid
flowchart TD
  Input["Context preview data"] --> MemoryRows["Derive memory rows"]
  Input --> IndexRows["Derive index hit rows"]
  Input --> ExcludedRows["Derive server-excluded rows"]
  MemoryRows --> Marked["Mark removed entries"]
  IndexRows --> Marked
  Marked --> Presentation["Build presentation with budgets and removed ids"]
  Presentation --> Store["Persist exclusion ids per workspace"]
```

**Diagram sources**
- [context-preview.ts:1-200](file://apps/desktop-extension/src/session/context-preview.ts#L1-L200)
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)

**Section sources**
- [context-preview.ts:1-200](file://apps/desktop-extension/src/session/context-preview.ts#L1-L200)
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)

### Provider Registry and Agent Launch Coordination
The provider registry maps provider identifiers to adapter factories. OpenCode is required and is the default; Codex and Claude Code are optional. The factory pattern ensures the adapter is constructed only after the gated process port exists. The extension reads the selected provider from settings and uses the registry to build adapters at lane start time.

```mermaid
flowchart TD
  Settings["Provider setting"] --> Registry["createProviderRegistry()"]
  Registry --> Factory["adapterFactoryFor(providerId)"]
  Factory --> Adapter["AgentAdapter(port)"]
  Adapter --> LaneStart["Lane start flow"]
```

**Diagram sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

**Section sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

### Credentials and Persistence
Credentials are persisted in the editor’s secret store, not in settings files. The credential store writes and reads the full device session, including access and refresh tokens and expiry timestamps. It cleans up unreadable or malformed blobs. Token refresh happens before use, with a small skew to avoid expiration mid-request. A failed refresh signs the user out locally.

```mermaid
sequenceDiagram
  participant Account as "shell/account.ts"
  participant CredentialStore as "session/credential.ts"
  participant Secrets as "VS Code Secret Storage"
  participant ApiClient as "session/api-client.ts"

  Account->>CredentialStore: restore()
  CredentialStore->>Secrets: get("codehaven.deviceSession")
  Secrets-->>CredentialStore: Stored session or none
  CredentialStore-->>Account: Parsed session or undefined
  Account->>ApiClient: refresh(refreshToken) when needed
  ApiClient-->>Account: New session or failure
  Account->>CredentialStore: write(new session)
```

**Diagram sources**
- [account.ts:1-200](file://apps/desktop-extension/src/shell/account.ts#L1-L200)
- [credential.ts:1-162](file://apps/desktop-extension/src/session/credential.ts#L1-L162)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

**Section sources**
- [credential.ts:1-162](file://apps/desktop-extension/src/session/credential.ts#L1-L162)
- [account.ts:1-200](file://apps/desktop-extension/src/shell/account.ts#L1-L200)

## Dependency Analysis
The extension depends on shared packages for domain types, contracts, agent core, context core, indexing, memory, and collaboration. Its internal dependencies form a clear separation:

- `extension.ts` depends on the bridge client, API client, provider defaults, shell activation, and VS Code host.
- The shell depends on session services and the host abstraction.
- The VS Code host depends only on VS Code APIs and shell models.
- The bridge client depends on shared contracts and its own error type.
- The API client depends on shared contracts and typed failure shapes.

```mermaid
graph LR
  Extension["extension.ts"] --> BridgeClient["bridge-client/client.ts"]
  Extension --> ApiClient["session/api-client.ts"]
  Extension --> Providers["session/providers.ts"]
  Extension --> ShellActivate["shell/activate.ts"]
  ShellActivate --> HostAbstraction["shell/host.ts"]
  ShellActivate --> Model["shell/model.ts"]
  ShellActivate --> Account["shell/account.ts"]
  ShellActivate --> Exclusions["shell/exclusions.ts"]
  HostAbstraction --> VsCodeHost["shell/vscode-host.ts"]
  BridgeClient --> Contracts["@codehaven/contracts"]
  ApiClient --> Contracts
  Providers --> AgentCore["@codehaven/agent-core"]
```

**Diagram sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

## Performance Considerations
- **Lazy activation**: The extension declares no activation events and paints nothing until the shell runs, avoiding expensive initialization at editor startup.
- **Event-driven UI**: Tree views repaint only when state changes, reducing unnecessary re-renders.
- **Queued exclusions**: Per-workspace exclusions serialize reads and toggles to prevent race conditions without introducing an in-memory cache that could drift.
- **Bounded preview text**: Context preview rows truncate labels and keep excerpts scoped to individual rows rather than concatenating large source blobs.
- **Single connection guard**: The bridge manager prevents multiple simultaneous connections and discards stale completion results.
- **Origin-safe API client**: Network requests resolve paths against the configured base URL and refuse cross-origin destinations, preventing accidental proxy misuse and reducing retry-related load.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common issues and their likely causes:

- **Local bridge not running**: The collaboration view shows the bridge as idle. Start the local bridge and connect again.
- **Local bridge unavailable**: The bridge process is failing or the session file points to the wrong location. Check the bridge logs and verify the configured session file path.
- **Workspace not trusted**: The bridge refuses to connect. Trust the workspace in VS Code before reconnecting.
- **Invalid backend URL**: Sign-in is disabled when `codehaven.api.baseUrl` is empty or not a valid HTTP(S) URL. The extension warns but continues activation.
- **Expired or revoked credential**: The account service clears the stored session after a failed refresh and presents a signed-out state.
- **No workspace selected**: The account is signed in, but the user belongs to no workspace or dismissed the workspace picker.
- **Context preview empty**: There may be no memory entries, no index hits, or everything was taken out of the preview.
- **Agent events not recorded**: The lane may still be running, but its durable history is incomplete if the event reporting route failed.

**Section sources**
- [activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)
- [bridge-manager.ts:1-139](file://apps/desktop-extension/src/shell/bridge-manager.ts#L1-L139)
- [account.ts:1-200](file://apps/desktop-extension/src/shell/account.ts#L1-L200)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)
- [errors.ts:1-31](file://apps/desktop-extension/src/bridge-client/errors.ts#L1-L31)

## Conclusion
The CodeHaven desktop extension separates concerns cleanly between VS Code integration, shell orchestration, session services, and transport layers. Its shell is testable without VS Code because it depends on an abstract host. The local bridge handles filesystem and process operations safely, while the remote API client enforces origin safety and typed failures. Users interact through stable commands, views, and status bar feedback, while the extension keeps sensitive credentials out of settings and coordinates complex state through focused, testable components.

[No sources needed since this section summarizes without analyzing specific files]