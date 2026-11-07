# Shell Command System

<cite>
**Referenced Files in This Document**
- [commands.ts](file://apps/desktop-extension/src/shell/commands.ts)
- [activate.ts](file://apps/desktop-extension/src/shell/activate.ts)
- [host.ts](file://apps/desktop-extension/src/shell/host.ts)
- [vscode-host.ts](file://apps/desktop-extension/src/shell/vscode-host.ts)
- [model.ts](file://apps/desktop-extension/src/shell/model.ts)
- [package.json](file://apps/desktop-extension/package.json)
- [manifest.test.ts](file://apps/desktop-extension/test/manifest.test.ts)
- [activate.test.ts](file://apps/desktop-extension/test/activate.test.ts)
- [mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
- [lane-stream.ts](file://apps/desktop-extension/src/session/lane-stream.ts)
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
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
This document explains the shell command system that bridges VS Code commands to local agent operations. The system is implemented as a desktop extension whose shell owns the user-facing state, registers VS Code commands, and delegates domain work to session services such as lane running, bridge management, account handling, context previewing, and mission control.

The design separates editor-specific concerns from domain logic through a `ShellHost` abstraction. VS Code-specific behavior is implemented by `VsCodeHost`, while tests can supply fake hosts. Commands are declared in one place, contributed through the extension manifest, registered at activation, and wired to handlers that validate inputs, show user feedback, and manage long-running operations.

## Project Structure
The relevant code lives under the desktop extension package:

- `apps/desktop-extension/src/shell/commands.ts` defines the single source of truth for command identifiers.
- `apps/desktop-extension/src/shell/activate.ts` activates the shell, wires command handlers, manages lifecycle, and coordinates session work.
- `apps/desktop-extension/src/shell/host.ts` defines the host interface used by all shell logic.
- `apps/desktop-extension/src/shell/vscode-host.ts` implements the host against VS Code APIs.
- `apps/desktop-extension/src/shell/model.ts` derives UI models and view items from editor state.
- `apps/desktop-extension/package.json` declares views, commands, menus, and settings.
- Test files verify that the manifest, registration, and command behaviors match the implementation.

```mermaid
graph TB
  Manifest["Extension manifest<br/>package.json"] --> CommandIds["Command IDs<br/>commands.ts"]
  CommandIds --> Activation["Shell activation<br/>activate.ts"]
  Activation --> HostInterface["Host interface<br/>host.ts"]
  HostInterface --> VsCodeHost["VS Code host<br/>vscode-host.ts"]
  Activation --> Model["Shell model<br/>model.ts"]
  Activation --> Session["Session services<br/>lane/stream/mission-control"]
  VsCodeHost --> VsCodeAPI["VS Code API"]
```

**Diagram sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)

**Section sources**
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

## Core Components
The command system has five core responsibilities:

1. **Command identity**: A single `COMMAND_IDS` constant enumerates every command the shell contributes.
2. **Manifest declaration**: The extension manifest contributes the same command identifiers, titles, icons, and menu entries.
3. **Registration**: At activation, the shell registers each command with the VS Code command service through the host.
4. **Validation and handling**: Each handler checks workspace trust, account state, bridge connectivity, and required data before invoking domain logic.
5. **Presentation**: The host paints status bar entries, collaboration rows, Mission Control, and context preview surfaces.

Key types include:
- `ShellState`: derived workspace and bridge state.
- `ShellViewItem`: row definitions for the collaboration tree.
- `StatusBarPresentation`: visual status bar contract.
- `ShellHost`: editor seam for commands, input, secrets, storage, and UI painting.
- `VsCodeHost`: concrete VS Code implementation.

**Section sources**
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-200](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L200)

## Architecture Overview
The shell command flow follows a clear separation between UI wiring and domain execution:

```mermaid
sequenceDiagram
  participant User as "User"
  participant VSCode as "VS Code"
  participant Manifest as "Extension manifest"
  participant Shell as "Shell activation"
  participant Host as "ShellHost / VsCodeHost"
  participant Domain as "Session services"

  User->>VSCode: Open palette or click menu
  VSCode->>Manifest: Resolve command id
  Manifest-->>VSCode: Title, icon, group
  VSCode->>Shell: Execute registered handler
  Shell->>Host: Validate workspace, account, bridge
  alt Valid path
    Shell->>Domain: Start preview, start lane, connect bridge
    Domain-->>Shell: Result or stream events
    Shell->>Host: Show information/warning
    Shell->>Host: Paint status bar, view, mission control
  else Invalid path
    Shell->>Host: Show warning or informational message
  end
```

**Diagram sources**
- [package.json:60-120](file://apps/desktop-extension/package.json#L60-L120)
- [activate.ts:740-1139](file://apps/desktop-extension/src/shell/activate.ts#L740-L1139)
- [vscode-host.ts:380-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L380-L499)

The architecture enforces three important boundaries:
- The shell never imports the VS Code API directly except through `VsCodeHost`.
- The manifest and `COMMAND_IDS` must stay in sync; tests assert this.
- Long-running work is delegated to session services; the command handler remains responsive and reports user-visible state through the host.

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [manifest.test.ts:1-122](file://apps/desktop-extension/test/manifest.test.ts#L1-L122)
- [activate.test.ts:630-740](file://apps/desktop-extension/test/activate.test.ts#L630-L740)

## Detailed Component Analysis

### Command Identity and Registration Pattern
Command identities are centralized in `commands.ts`. Every value is exported from a single `as const` object so both the manifest and runtime registration share one source.

Registration happens during shell activation. For each command ID, the shell calls `host.registerCommand(id, handler)`. The VS Code host wraps `vscode.commands.registerCommand` and stores disposables so commands can be disposed when the shell is disposed.

Tests assert two properties:
- Activation registers exactly the contributed command IDs.
- No extra command is registered outside the known set.

```mermaid
flowchart TD
  Start(["Activation"]) --> ReadIds["Read COMMAND_IDS"]
  ReadIds --> RegisterConnect["Register connectBridge handler"]
  RegisterConnect --> RegisterDisconnect["Register disconnectBridge handler"]
  RegisterDisconnect --> RegisterSignIn["Register signIn handler"]
  RegisterSignIn --> RegisterSignOut["Register signOut handler"]
  RegisterSignOut --> RegisterMissionControl["Register openMissionControl handler"]
  RegisterMissionControl --> RegisterContextPreview["Register openContextPreview handler"]
  RegisterContextPreview --> RegisterToggle["Register toggleContextExclusion handler"]
  RegisterToggle --> RegisterStartLane["Register startLane handler"]
  RegisterStartLane --> End(["Shell ready"])
```

**Diagram sources**
- [commands.ts:8-17](file://apps/desktop-extension/src/shell/commands.ts#L8-L17)
- [activate.ts:753-1040](file://apps/desktop-extension/src/shell/activate.ts#L753-L1040)
- [vscode-host.ts:390-398](file://apps/desktop-extension/src/shell/vscode-host.ts#L390-L398)

**Section sources**
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [activate.ts:740-1040](file://apps/desktop-extension/src/shell/activate.ts#L740-L1040)
- [vscode-host.ts:380-410](file://apps/desktop-extension/src/shell/vscode-host.ts#L380-L410)
- [activate.test.ts:630-660](file://apps/desktop-extension/test/activate.test.ts#L630-L660)

### Parameter Validation Strategy
Commands accept either no argument or a typed argument depending on their purpose:

| Command | Expected parameter | Validation rule |
|---|---:|---|
| `connectBridge` | None | Refuse if workspace is untrusted; otherwise connect through the manager. |
| `disconnectBridge` | None | Disconnect the bridge client. |
| `signIn` | None | Refuse if no server is configured or already signed in. |
| `signOut` | None | Refuse if not signed in. |
| `openMissionControl` | None | Reveal the view, then load snapshot if signed in with a workspace. |
| `openContextPreview` | None | Reveal the view, require sign-in, current session, workspace, and a non-empty prompt. |
| `toggleContextExclusion` | String hit ID | Require a string argument; palette invocations without an argument are ignored. |
| `startLane` | None | Require server configuration, sign-in, connected bridge, approved preview, and matching lane. |

For `toggleContextExclusion`, the handler explicitly checks whether the argument is a string. This allows the same command to be bound to tree rows carrying row IDs while remaining safe when invoked from the palette.

```mermaid
flowchart TD
  Entry["toggleContextExclusion(argument)"] --> CheckDisposed{"Shell disposed?"}
  CheckDisposed -->|Yes| Exit["Return silently"]
  CheckDisposed -->|No| ExtractId["Extract string id"]
  ExtractId --> HasId{"Argument is a string?"}
  HasId -->|No| Exit
  HasId -->|Yes| Toggle["Update exclusions store"]
  Toggle --> HasRun{"A preview run exists?"}
  HasRun -->|No| Return["Return"]
  HasRun -->|Yes| Repaint["Rerun preview with updated exclusions"]
  Repaint --> Exit
```

**Diagram sources**
- [activate.ts:934-955](file://apps/desktop-extension/src/shell/activate.ts#L934-L955)

**Section sources**
- [activate.ts:753-1040](file://apps/desktop-extension/src/shell/activate.ts#L753-L1040)
- [activate.test.ts:1440-1485](file://apps/desktop-extension/test/activate.test.ts#L1440-L1485)

### Error Handling and User Feedback
The shell uses three kinds of user feedback:

1. **Information messages** for normal state transitions or missing prerequisites.
2. **Warning messages** for actions blocked by trust, launch refusal, or event-reporting failures.
3. **UI repaints** for state-driven surfaces: status bar, collaboration rows, Mission Control, and context preview.

Error handling follows consistent rules:
- Handlers guard against disposal so a stale command does not leak transports or paint after shutdown.
- Missing server configuration produces an information message rather than throwing.
- Sign-in/sign-out are idempotent and avoid redundant prompts.
- Lane-start refuses early, in an order the user can act on: server configuration, sign-in, bridge connection, preview approval, session/lane availability.
- Lane-run results distinguish phase-specific failure messages and report event-reporting problems once without exposing provider internals.

```mermaid
flowchart TD
  Start(["Command handler"]) --> DisposedCheck["Check disposed"]
  DisposedCheck --> PreconditionChecks["Validate environment and user state"]
  PreconditionChecks --> Blocked{"Blocked?"}
  Blocked -->|Yes| ShowFeedback["Show information or warning"]
  Blocked -->|No| InvokeDomain["Invoke domain operation"]
  InvokeDomain --> Result{"Result ok?"}
  Result -->|No| PhaseMessage["Show phase-specific warning"]
  Result -->|Yes| UpdateUI["Paint status, view, or mission control"]
  UpdateUI --> Done(["Done"])
  PhaseMessage --> Done
  ShowFeedback --> Done
```

**Diagram sources**
- [activate.ts:753-1040](file://apps/desktop-extension/src/shell/activate.ts#L753-L1040)
- [activate.ts:1050-1139](file://apps/desktop-extension/src/shell/activate.ts#L1050-L1139)

**Section sources**
- [activate.ts:740-1139](file://apps/desktop-extension/src/shell/activate.ts#L740-L1139)

### Host Abstraction Layer
The host layer is the only boundary between shell domain logic and VS Code.

`ShellHost` exposes:
- Workspace queries: folders and trust state.
- Trust change subscription.
- Command registration.
- UI painting: status bar, collaboration view, Mission Control, context preview.
- User input: text input, quick pick, and launch approval.
- Secrets storage.
- Global storage paths.
- Per-workspace exclusion persistence.

`VsCodeHost` implements these using:
- `vscode.workspace` for folders and trust.
- `vscode.commands` for registration and view focus.
- `vscode.window` for messages, input boxes, quick picks, and warnings.
- `vscode.context.secrets` for credentials.
- `vscode.context.globalStorageUri` for persistent machine-local data.
- `vscode.context.workspaceState` for per-workspace exclusion lists.

```mermaid
classDiagram
  class ShellHost {
    +workspaceFolders() readonly string[]
    +isWorkspaceTrusted() boolean
    +onWorkspaceTrustGranted(listener) function
    +registerCommand(id, handler) void
    +setStatusBar(presentation) void
    +setViewItems(items) void
    +setMissionControl(presentation) void
    +revealMissionControl() void
    +setContextPreview(presentation) void
    +revealContextPreview() void
    +showInformation(message) void
    +showWarning(message) void
    +secrets SecretStore
    +storagePath(name) string
    +exclusions ExclusionStore
    +input(options) Promise~string|undefined~
    +pick(items) Promise~string|undefined~
    +confirmLaunch(presentation) Promise~boolean~
  }

  class VsCodeHost {
    +dispose() void
  }

  class SecretStore {
    +get(key) Promise~string|undefined~
    +store(key, value) Promise~void~
    +delete(key) Promise~void~
  }

  class ExclusionStore {
    +read() Promise~string[]~
    +write(ids) Promise~void~
  }

  ShellHost <|-- VsCodeHost
  VsCodeHost --> SecretStore : "wraps vscode.context.secrets"
  VsCodeHost --> ExclusionStore : "wraps workspace state"
```

**Diagram sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)

**Section sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)

### Command Model: Definitions, Parameters, and Responses
The command model is intentionally small and explicit:

- **Definitions**: `COMMAND_IDS` provides stable identifiers.
- **Parameters**: Most commands take no argument. `toggleContextExclusion` takes a string ID from a tree row.
- **Responses**: Commands do not return values to callers. They communicate through:
  - Status messages via `showInformation` and `showWarning`.
  - Surface repaints via `setStatusBar`, `setViewItems`, `setMissionControl`, and `setContextPreview`.
  - Side effects such as connecting/disconnecting the bridge, updating exclusions, or launching lanes.

```mermaid
erDiagram
  COMMAND_ID {
    string id PK
    string title
    string icon
  }

  SHELL_VIEW_ITEM {
    string id PK
    string label
    string description
    string tooltip
    string iconId
    boolean warning
    string commandId
  }

  STATUS_BAR_PRESENTATION {
    string text
    string tooltip
    string iconId
    string themeColorId
  }

  COMMAND_ID ||--o{ SHELL_VIEW_ITEM : "may appear as next action"
  STATUS_BAR_PRESENTATION ||--o{ COMMAND_ID : "status bar may open mission control"
```

**Diagram sources**
- [commands.ts:8-17](file://apps/desktop-extension/src/shell/commands.ts#L8-L17)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)
- [vscode-host.ts:395-405](file://apps/desktop-extension/src/shell/vscode-host.ts#L395-L405)

**Section sources**
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)
- [vscode-host.ts:390-410](file://apps/desktop-extension/src/shell/vscode-host.ts#L390-L410)

### Integration with VS Code UI
The extension integrates through the extension manifest:

- **Activity bar container**: A CodeHaven activity bar section.
- **Views**: Collaboration, Mission Control, and Context Preview.
- **Commands**: All eight commands are declared with titles and codicons.
- **Menus**: The Connect Local Bridge command appears in the collaboration view title bar.
- **Configuration**: Bridge session file path, API base URL, and provider selection.

Keyboard shortcuts are not defined in the examined manifest; commands are exposed through the command palette, activity bar, view title menu, and clickable rows.

```mermaid
graph LR
  Palette["Command Palette"] --> Connect["Connect Local Bridge"]
  Palette --> Disconnect["Disconnect Local Bridge"]
  Palette --> SignIn["Sign In"]
  Palette --> SignOut["Sign Out"]
  Palette --> Mission["Open Mission Control"]
  Palette --> Preview["Open Context Preview"]
  Palette --> Toggle["Take Out of Context Preview"]
  Palette --> Start["Start Lane"]

  ViewTitle["Collaboration view title"] --> Connect
  TreeRows["Collaboration tree rows"] --> Connect
  TreeRows --> SignIn
  TreeRows --> Mission
```

**Diagram sources**
- [package.json:40-120](file://apps/desktop-extension/package.json#L40-L120)
- [model.ts:100-200](file://apps/desktop-extension/src/shell/model.ts#L100-L200)

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [manifest.test.ts:1-122](file://apps/desktop-extension/test/manifest.test.ts#L1-L122)
- [model.ts:100-200](file://apps/desktop-extension/src/shell/model.ts#L100-L200)

### Implementing a New Command
To add a new command, follow this pattern:

1. Add the identifier to `COMMAND_IDS` in `commands.ts`.
2. Declare the command in `package.json` under `contributes.commands`.
3. Optionally add it to a menu under `contributes.menus`.
4. Register a handler in `activate.ts` using `host.registerCommand`.
5. Validate prerequisites through the host instead of calling VS Code APIs directly.
6. Use `showInformation` or `showWarning` for user feedback.
7. Paint relevant surfaces through `setStatusBar`, `setViewItems`, `setMissionControl`, or `setContextPreview`.
8. Add tests verifying:
   - The manifest contains the command.
   - Activation registers exactly the expected command IDs.
   - The handler validates inputs and shows appropriate messages.

Existing tests demonstrate this contract by asserting that contributed commands match `COMMAND_IDS` and that activation registers only known IDs.

**Section sources**
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [package.json:60-120](file://apps/desktop-extension/package.json#L60-L120)
- [activate.ts:753-1040](file://apps/desktop-extension/src/shell/activate.ts#L753-L1040)
- [manifest.test.ts:70-75](file://apps/desktop-extension/test/manifest.test.ts#L70-L75)
- [activate.test.ts:630-660](file://apps/desktop-extension/test/activate.test.ts#L630-L660)

### Handling User Input
Input flows through `ShellHost.input` and `ShellHost.pick`. The VS Code implementation:
- Uses `showInputBox` with `ignoreFocusOut` so partial input is not lost accidentally.
- Supports password-mode input.
- Returns `undefined` when the user cancels, which handlers treat as cancellation, not an error.
- Uses `showQuickPick` for list selection.

Launch approval goes through `ShellHost.confirmLaunch`. It presents the executable, arguments, and working directory, and returns `true` only when the user approves.

**Section sources**
- [host.ts:100-134](file://apps/desktop-extension/src/shell/host.ts#L100-L134)
- [vscode-host.ts:430-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L430-L499)
- [activate.ts:960-1010](file://apps/desktop-extension/src/shell/activate.ts#L960-L1010)
- [activate.test.ts:1360-1380](file://apps/desktop-extension/test/activate.test.ts#L1360-L1380)

### Processing Command Results
Most commands do not return results to callers. Instead, they:
- Update shell state through the bridge manager or account state.
- Paint surfaces through the host.
- Launch long-lived operations through session services.

For example, `openContextPreview` reveals the view first, validates account and session state, asks for a prompt, and then runs the preview. Cancellation of the prompt is silent and does not report failure.

`startLane` performs staged validation, launches the lane, and attaches post-event reporting. If event recording fails, it warns once and repainting depends on whether a live stream is available.

**Section sources**
- [activate.ts:834-1040](file://apps/desktop-extension/src/shell/activate.ts#L834-L1040)
- [activate.ts:1050-1139](file://apps/desktop-extension/src/shell/activate.ts#L1050-L1139)

### Command Lifecycle Management
The shell tracks disposal through a `disposed` flag. Command handlers check this flag before doing work, preventing transport leaks or UI updates after the shell is torn down.

On dispose:
- The lane stream is stopped.
- The workspace-trust listener is removed.
- The bridge client is closed.

Workspace trust changes also update the shell:
- If the bridge was refused because the workspace was untrusted, the shell disconnects and resets state.
- Otherwise, the shell repaints based on the current bridge state.

**Section sources**
- [activate.ts:1090-1139](file://apps/desktop-extension/src/shell/activate.ts#L1090-L1139)

### Cancellation Handling
Cancellation appears in several layers:

1. **User input cancellation**: `host.input` returning `undefined` is treated as cancellation.
2. **Account workflow cancellation**: Tests assert that cancelling a credential prompt is not a failure.
3. **Agent lane cancellation**: Mission control distinguishes provider cancellation from bridge termination and maps them into visible endings.
4. **Stream cleanup**: The lane stream handle cancels its reader when being disposed.
5. **HTTP response body cancellation**: The API client cancels response bodies where supported.

```mermaid
flowchart TD
  CancelSource["Cancellation source"] --> InputCancel["User cancels input"]
  CancelSource --> AccountCancel["Credential prompt cancelled"]
  CancelSource --> ProviderCancel["Agent provider cancels lane"]
  CancelSource --> StreamDispose["Lane stream disposed"]
  CancelSource --> HttpCancel["HTTP response body cancelled"]

  InputCancel --> Silent["Silent exit, no error"]
  AccountCancel --> Silent
  ProviderCancel --> MissionControl["Map to 'cancelled' ending"]
  StreamDispose --> ReaderCancel["Cancel underlying reader"]
  HttpCancel --> BodyCancel["Cancel response body"]
```

**Diagram sources**
- [activate.ts:960-1010](file://apps/desktop-extension/src/shell/activate.ts#L960-L1010)
- [mission-control.ts:73-90](file://apps/desktop-extension/src/session/mission-control.ts#L73-L90)
- [mission-control.ts:421-444](file://apps/desktop-extension/src/session/mission-control.ts#L421-L444)
- [lane-stream.ts:275](file://apps/desktop-extension/src/session/lane-stream.ts#L275)
- [api-client.ts:578-655](file://apps/desktop-extension/src/session/api-client.ts#L578-L655)

**Section sources**
- [activate.test.ts:240-250](file://apps/desktop-extension/test/activate.test.ts#L240-L250)
- [activate.test.ts:1360-1380](file://apps/desktop-extension/test/activate.test.ts#L1360-L1380)
- [mission-control.ts:73-90](file://apps/desktop-extension/src/session/mission-control.ts#L73-L90)
- [mission-control.ts:421-444](file://apps/desktop-extension/src/session/mission-control.ts#L421-L444)
- [lane-stream.ts:270-330](file://apps/desktop-extension/src/session/lane-stream.ts#L270-L330)
- [api-client.ts:578-655](file://apps/desktop-extension/src/session/api-client.ts#L578-L655)

### Progress Reporting Patterns
Progress is reported primarily through UI surfaces rather than a generic progress reporter:

- **Status bar**: Shows bridge state and can open Mission Control.
- **Collaboration view**: Shows workspace, trust, bridge status, sign-in, and Mission Control entry points.
- **Mission Control**: Shows summary, next action, sections, and rows with severity levels.
- **Context Preview**: Shows excerpts and actions related to the previewed agent context.

Long-running operations like lane runs use the Mission Control surface and lane stream events. When event reporting is degraded, the shell falls back to reading Mission Control again after the run settles.

**Section sources**
- [model.ts:100-200](file://apps/desktop-extension/src/shell/model.ts#L100-L200)
- [mission-control.ts:400-500](file://apps/desktop-extension/src/session/mission-control.ts#L400-L500)
- [activate.ts:1050-1139](file://apps/desktop-extension/src/shell/activate.ts#L1050-L1139)

## Dependency Analysis
The main dependency relationships are:

```mermaid
graph LR
  Commands["commands.ts"] --> Activate["activate.ts"]
  Activate --> Host["host.ts"]
  Activate --> Model["model.ts"]
  Activate --> Session["session services"]
  VsCodeHost["vscode-host.ts"] --> Host
  VsCodeHost --> Manifest["package.json"]
  Manifest --> Commands
  Tests["tests"] --> Commands
  Tests --> Activate
```

**Diagram sources**
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

Coupling is intentionally low:
- `activate.ts` depends on `commands.ts`, `host.ts`, and `model.ts`.
- `vscode-host.ts` depends on `host.ts`, `commands.ts`, and VS Code APIs.
- Domain services are called indirectly through the activation layer and session abstractions.
- Tests depend on the public command identifiers and activation behavior.

**Section sources**
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)
- [manifest.test.ts:1-122](file://apps/desktop-extension/test/manifest.test.ts#L1-L122)

## Performance Considerations
- **Reveal-before-load**: Both Mission Control and context preview reveal their views before performing network or I/O work so the requested surface appears promptly.
- **Single initial paint**: The shell paints Mission Control and context preview once at activation to avoid showing an empty “not loaded” state.
- **Avoid polling**: Event-driven updates from lane streams replace redundant reads; when a stream is unavailable, a single read occurs on result settlement.
- **Minimize sensitive exposure**: Credentials go through `SecretStore`, and launch approvals expose executable paths, arguments, and working directory but not environment variables.
- **Disposal safety**: Commands and listeners guard against disposal to prevent unnecessary work after teardown.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common issues and their signals:

| Symptom | Likely cause | What to check |
|---|---|---|
| Connect button does nothing | Workspace is untrusted | Check bridge row and warning message. |
| Sign-in says server is not configured | `codehaven.api.baseUrl` is empty | Verify configuration and build capabilities. |
| Preview cannot run | Not signed in, no session, no lane, or empty prompt | Follow the sequence shown by the command handler. |
| Lane cannot start | Bridge disconnected or preview not approved | Run connect, then open context preview, approve, then start lane. |
| Events appear incomplete | Durable event reporting failed | Look for the event-reporting warning and rely on the last painted state. |
| Command appears in palette but does nothing | Wrong argument type | Ensure tree-row commands pass a string ID. |

Useful test references:
- Activation registers exactly the contributed commands.
- Connecting in an untrusted workspace warns and refuses.
- Disconnecting closes the transport and returns the bridge to idle.
- Cancelling a prompt does not report an error.
- Mission Control painting and command-driven repainting are covered by tests.

**Section sources**
- [activate.test.ts:630-740](file://apps/desktop-extension/test/activate.test.ts#L630-L740)
- [activate.test.ts:1360-1380](file://apps/desktop-extension/test/activate.test.ts#L1360-L1380)
- [activate.ts:740-1139](file://apps/desktop-extension/src/shell/activate.ts#L740-L1139)

## Conclusion
The shell command system is a focused integration layer between VS Code’s command infrastructure and the extension’s domain logic. Its strength lies in centralizing command identities, enforcing strict validation, isolating VS Code dependencies behind `ShellHost`, and using user-visible surfaces for feedback and progress. Adding a new command means editing one constant, one manifest block, and one activation handler, while tests ensure the three pieces remain synchronized. Long-running operations are handled asynchronously, cancellations are treated as normal control flow, and resource cleanup is explicit through disposal.