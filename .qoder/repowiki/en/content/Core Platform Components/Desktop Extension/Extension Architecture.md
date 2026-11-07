# Extension Architecture

<cite>
**Referenced Files in This Document**   
- [extension.ts](file://apps/desktop-extension/src/extension.ts)
- [package.json](file://apps/desktop-extension/package.json)
- [esbuild.config.mjs](file://apps/desktop-extension/esbuild.config.mjs)
- [tsconfig.json](file://apps/desktop-extension/tsconfig.json)
- [activate.ts](file://apps/desktop-extension/src/shell/activate.ts)
- [vscode-host.ts](file://apps/desktop-extension/src/shell/vscode-host.ts)
- [host.ts](file://apps/desktop-extension/src/shell/host.ts)
- [commands.ts](file://apps/desktop-extension/src/shell/commands.ts)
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
10. [Appendices](#appendices)

## Introduction
This document explains the VS Code extension architecture for the desktop extension located under `apps/desktop-extension`. It covers the extension entry point, activation lifecycle, shell initialization, manifest configuration, build system, dependency injection patterns, cleanup behavior, packaging and distribution considerations, and debugging techniques specific to VS Code extensions.

The extension is intentionally lightweight at activation: it reads user settings, creates a host abstraction over VS Code, and starts a shell that paints UI surfaces and registers commands. Heavy work such as connecting to the local bridge, signing into the server, scanning repositories, launching agents, or opening remote streams happens only when the user asks for it.

## Project Structure
The extension is a small Node-based VS Code extension built with TypeScript and esbuild. Its source tree is organized around two concerns:

- **Extension bootstrap**: `extension.ts` initializes settings, optional API client, host, and shell.
- **Shell subsystem**: `shell/` contains the UI wiring, command handlers, state derivation, and VS Code host implementation.
- **Session subsystem**: `session/` contains lane lifecycle, agent transport, context preview, mission control, providers, and credential flows.
- **Bridge client**: `bridge-client/` handles the local bridge session connection.
- **Build metadata**: `package.json`, `esbuild.config.mjs`, and `tsconfig.json` describe the package, bundling, and type-checking configuration.

```mermaid
graph TB
  A["extension.ts<br/>Extension entry point"] --> B["activate.ts<br/>Shell factory and command wiring"]
  A --> C["vscode-host.ts<br/>VS Code host implementation"]
  B --> D["host.ts<br/>ShellHost interface"]
  B --> E["commands.ts<br/>Command IDs"]
  B --> F["session/*<br/>Lane, agent, preview, mission control"]
  B --> G["bridge-client/*<br/>Local bridge transport"]
  H["package.json<br/>Manifest, contributions, scripts"] --> A
  I["esbuild.config.mjs<br/>Bundling rules"] --> H
  J["tsconfig.json<br/>TypeScript build references"] --> H
```

**Diagram sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [esbuild.config.mjs:1-28](file://apps/desktop-extension/esbuild.config.mjs#L1-L28)
- [tsconfig.json:1-18](file://apps/desktop-extension/tsconfig.json#L1-L18)

**Section sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

## Core Components
The runtime is divided into three cooperating layers:

| Layer | Responsibility | Key files |
|---|---|---|
| Extension bootstrap | Reads settings, builds optional API client, creates host and shell, subscribes to disposal. | `extension.ts` |
| Shell | Owns state, command handlers, bridge lifecycle, account flow, preview pipeline, lane launch, status bar, and views. | `activate.ts` |
| Host | Implements VS Code-specific UI primitives behind a pure `ShellHost` interface. | `vscode-host.ts`, `host.ts` |
| Commands | Centralizes command identifiers so the manifest and registration stay synchronized. | `commands.ts` |
| Build metadata | Declares VS Code capabilities, contribution points, activation policy, dependencies, and build scripts. | `package.json` |
| Bundler | Compiles TypeScript into a CommonJS bundle with `vscode` externalized. | `esbuild.config.mjs` |
| Type checker | Extends shared base config, includes sources, and references workspace packages. | `tsconfig.json` |

**Section sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [esbuild.config.mjs:1-28](file://apps/desktop-extension/esbuild.config.mjs#L1-L28)
- [tsconfig.json:1-18](file://apps/desktop-extension/tsconfig.json#L1-L18)

## Architecture Overview
At a high level, the extension follows an activation-first, lazy-initialization pattern:

1. VS Code loads the extension through the manifest’s `main` field.
2. The `activate` function runs immediately because no activation events are declared.
3. Settings are read from the `codehaven` configuration namespace.
4. An optional API client is created only when a base URL is configured.
5. A VS Code host wraps editor APIs behind the `ShellHost` interface.
6. The shell is activated with the host and options; it registers commands, paints initial UI, and defers expensive operations until needed.
7. Disposal closes open transports, removes listeners, and stops background streams.

```mermaid
sequenceDiagram
  participant VSCode as "VS Code"
  participant Manifest as "package.json"
  participant Entry as "extension.ts"
  participant Host as "vscode-host.ts"
  participant Shell as "activate.ts"

  VSCode->>Manifest: Load extension
  Manifest-->>VSCode: main = dist/extension.cjs
  VSCode->>Entry: activate(context)
  Entry->>Entry: Read codehaven settings
  Entry->>Entry: Create optional API client
  Entry->>Host: createVsCodeHost(context)
  Entry->>Shell: activateShell(host, options)
  Shell->>Shell: Register commands and paint initial UI
  Shell-->>Entry: dispose handle
  Entry->>VSCode: context.subscriptions.push(dispose, host)
```

**Diagram sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)

## Detailed Component Analysis

### Extension Entry Point and Activation Lifecycle
The entry point exports an `activate` function receiving the VS Code extension context. Its responsibilities are deliberately narrow:

- Resolve the default bridge session path using the OS temporary directory and per-user bridge session directory.
- Read `codehaven.bridge.sessionFilePath`, `codehaven.provider`, and `codehaven.api.baseUrl`.
- Optionally construct an API client if the base URL is non-empty.
- Create the VS Code host.
- Activate the shell with connection and provider options.
- Push both the shell controller and host into `context.subscriptions` so VS Code disposes them automatically.

Activation does not connect to the local bridge or start any agent. That is deferred until the user invokes a command and the workspace trust allows it.

```mermaid
flowchart TD
  Start(["activate(context)"]) --> ReadSettings["Read codehaven settings"]
  ReadSettings --> SessionPath["Resolve bridge session file path"]
  ReadSettings --> ProviderId["Resolve provider id"]
  ReadSettings --> ApiBaseUrl["Read API base URL"]
  ApiBaseUrl --> HasUrl{"Base URL configured?"}
  HasUrl -->|Yes| TryClient["Try createApiClient(baseUrl)"]
  HasUrl -->|No| SkipClient["Skip API client"]
  TryClient --> ClientOk{"Client created?"}
  ClientOk -->|Yes| UseClient["Use API client"]
  ClientOk -->|No| ShowWarning["Show warning about invalid URL"]
  SkipClient --> NoAccount["No account"]
  UseClient --> Account["Account available"]
  ReadSettings --> CreateHost["createVsCodeHost(context)"]
  CreateHost --> ActivateShell["activateShell(host, options)"]
  ActivateShell --> Subscribe["Push dispose and host into context.subscriptions"]
  Subscribe --> End(["Extension activated"])
```

**Diagram sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

**Section sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

### Shell Initialization and Command Wiring
The shell is created by `activateShell(host, options)`. It returns a controller with a `dispose()` method. Internally, it owns:

- Bridge connection state and transport lifecycle.
- Optional account state and server interaction.
- Mission Control snapshot and lane event stream.
- Context preview pipeline.
- Workspace exclusions.
- Status bar and view painting.
- Command registrations for every contributed command.

The shell is designed around a `ShellHost` interface rather than direct imports of the VS Code API. This makes the shell testable without a live editor and keeps VS Code-specific behavior inside `vscode-host.ts`.

Key behaviors include:

- Initial paint shows the collaboration view and status bar without connecting anything.
- Bridge connection is refused in untrusted workspaces.
- Credential restoration is performed once at activation but does not block UI.
- Mission Control is loaded on demand when the user opens the relevant view.
- Lane launch requires sign-in, a connected bridge, and a verified context preview.
- Disposal closes the lane event stream, removes the workspace-trust listener, and closes the bridge client.

```mermaid
flowchart TD
  Init(["activateShell(host, options)"]) --> State["Create bridge manager and initial state"]
  Init --> PaintInitial["Paint status bar, collaboration view, mission control, preview"]
  Init --> RestoreAccount["Restore stored account once"]
  RestoreAccount --> LoadMissionControl["Load mission control on first meaningful request"]
  Init --> RegisterCommands["Register all COMMAND_IDS handlers"]
  RegisterCommands --> ConnectBridge["Connect / Disconnect bridge"]
  RegisterCommands --> SignInSignOut["Sign In / Sign Out"]
  RegisterCommands --> OpenViews["Open Mission Control / Context Preview"]
  RegisterCommands --> ToggleExclusion["Toggle context exclusion"]
  RegisterCommands --> StartLane["Start lane with preview and approval"]
  Dispose(["dispose()"]) --> StopStream["Stop lane event stream"]
  Dispose --> RemoveTrust["Remove workspace trust listener"]
  Dispose --> CloseBridge["Close bridge client"]
```

**Diagram sources**
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)

**Section sources**
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)

### VS Code Host Implementation
The host implements the `ShellHost` interface and maps shell requests to VS Code APIs:

- Collaboration view: a tree data provider backed by `vscode.TreeDataProvider`.
- Mission Control view: another tree showing sections, rows, summary, and next action.
- Context Preview view: a third tree dedicated to excerpts shown to the agent.
- Status bar: updates with current shell state.
- Commands: registered through `host.registerCommand`.
- User prompts: text input, item picker, and launch approval dialog.
- Secrets and storage: keychain access and global storage paths.
- Exclusions: per-workspace persistence for preview exclusions.
- Disposal: disposes event emitters and editor-owned resources.

The host also defines view IDs, status bar priority, severity colors, and the workspace exclusions key. Tree items carry labels, descriptions, tooltips, icons, and optional commands.

```mermaid
classDiagram
  class ShellHost {
    +workspaceFolders() readonly string[]
    +isWorkspaceTrusted() boolean
    +onWorkspaceTrustGranted(listener) () => void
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
    +input(options) Promise~string | undefined~
    +pick(items) Promise~string | undefined~
    +confirmLaunch(presentation) Promise~boolean~
  }

  class VsCodeHost {
    +dispose() void
  }

  class VsCodeTreeProvider {
    +getChildren(element) TreeItem[]
    +getTreeItem(element) TreeItem
    +onDidChangeTreeData Event
    +setItems(items) void
    +dispose() void
  }

  ShellHost <|.. VsCodeHost : "implemented by"
  VsCodeHost --> VsCodeTreeProvider : "creates trees"
```

**Diagram sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)

**Section sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [vscode-host.ts:1-499](file://apps/desktop-extension/src/shell/vscode-host.ts#L1-L499)

### Extension Manifest Configuration
The manifest defines how VS Code discovers, activates, and exposes the extension.

| Field or section | Meaning in this extension |
|---|---|
| `name` | Internal package name: `desktop-extension`. |
| `displayName` | Human-readable extension title: `CodeHaven`. |
| `description` | Short description describing collaborative local coding-agent sessions. |
| `version` | Semantic version: `0.1.0`. |
| `publisher` | VS Code publisher ID: `codehaven`. |
| `license` | License declaration; currently `UNLICENSED`. |
| `private` | Marks the package as internal to the repository. |
| `type` | Uses ES module syntax in source files. |
| `engines.vscode` | Requires VS Code version `^1.140.0`. |
| `categories` | Lists `Other`. |
| `main` | Points to the bundled CommonJS entry: `./dist/extension.cjs`. |
| `activationEvents` | Empty array, meaning activation is immediate when the extension is enabled. |
| `capabilities.untrustedWorkspaces.supported` | Allows the extension to run in untrusted workspaces. |
| `capabilities.untrustedWorkspaces.restrictedConfigurations` | Restricts `codehaven.bridge.sessionFilePath` in untrusted workspaces. |
| `exports` | Exposes internal modules for other workspace packages. |
| `contributes.viewsContainers.activitybar` | Adds a CodeHaven activity bar container. |
| `contributes.views.codehaven` | Registers collaboration, mission control, and context preview views. |
| `contributes.commands` | Registers connect, disconnect, sign-in, sign-out, mission control, context preview, exclusion toggle, and lane-start commands. |
| `contributes.configuration.properties` | Defines bridge session path, API base URL, and agent provider selection. |
| `contributes.menus.view/title` | Places the connect command in the collaboration view title. |
| `scripts.build` | Runs `node esbuild.config.mjs`. |
| `scripts.watch` | Runs esbuild in watch mode. |
| `scripts.typecheck` | Runs `tsc --build`. |
| `dependencies` | Workspace dependencies for agent-core, collaboration-domain, context-core, contracts, index-core, and memory-core. |
| `devDependencies` | Includes `@types/node`, `@types/vscode`, `esbuild`, and `typescript`. |

```mermaid
flowchart TD
  Pkg["package.json"] --> Main["main: dist/extension.cjs"]
  Pkg --> Events["activationEvents: []"]
  Pkg --> Caps["capabilities.untrustedWorkspaces"]
  Pkg --> Views["contributes.views"]
  Pkg --> Commands["contributes.commands"]
  Pkg --> Config["contributes.configuration"]
  Pkg --> Scripts["scripts.build / watch / typecheck"]
  Pkg --> Deps["dependencies"]
  Pkg --> DevDeps["devDependencies"]
```

**Diagram sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

### Build System: esbuild and TypeScript
The build system separates type checking from bundling:

- **TypeScript compilation**: `tsconfig.json` extends a shared base configuration, sets `rootDir` to `src`, outputs to `dist/tsc`, uses `dist/tsc/.tsbuildinfo`, includes Node and VS Code types, and references workspace packages.
- **Bundling**: `esbuild.config.mjs` bundles `src/extension.ts` into `dist/extension.cjs` as CommonJS for Node.
- **External dependencies**: `vscode` is marked external so the bundle assumes VS Code provides it at runtime.
- **Target and format**: Targets Node 20 and produces CommonJS output.
- **Source maps**: Enabled for debugging.
- **Minification**: Enabled when `NODE_ENV=production`.
- **Watch mode**: Supported via `--watch`.

```mermaid
flowchart TD
  TS["src/**/*.ts"] --> TSC["tsconfig.json<br/>typecheck + project references"]
  TSC --> Types["Node + VS Code types"]
  TS --> ESBuild["esbuild.config.mjs"]
  ESBuild --> Bundle["dist/extension.cjs"]
  ESBuild --> SourceMaps["Source maps"]
  ESBuild --> External["external: vscode"]
  Script["pnpm/npm script: node esbuild.config.mjs"] --> ESBuild
```

**Diagram sources**
- [tsconfig.json:1-18](file://apps/desktop-extension/tsconfig.json#L1-L18)
- [esbuild.config.mjs:1-28](file://apps/desktop-extension/esbuild.config.mjs#L1-L28)
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

**Section sources**
- [tsconfig.json:1-18](file://apps/desktop-extension/tsconfig.json#L1-L18)
- [esbuild.config.mjs:1-28](file://apps/desktop-extension/esbuild.config.mjs#L1-L28)
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

### Dependency Injection Patterns
The extension uses explicit dependency injection to keep the shell testable and to separate orchestration from implementation:

| Injected value | Purpose | Default or producer |
|---|---|---|
| `connect(sessionFilePath)` | Opens the local bridge transport. | Provided by `extension.ts` using `connectBridge`. |
| `now()` | Supplies time to models. | Defaults to `new Date()`. |
| `account.client` | Provides server API access for sign-in, loading, and realtime. | Created in `extension.ts` when `api.baseUrl` is set. |
| `observeWorkspace(root)` | Observes the local checkout for context preview. | Defaults to `collectLocalWorkspaceState`. |
| `openIndex({ root, indexPath })` | Opens the SQLite-backed local index cache. | Defaults to `openLocalIndex`. |
| `adapterFactory` | Resolves and launches the selected agent provider. | Defaults to `adapterFactoryFor(providerRegistry, providerId)`. |
| `providerId` | Selects the agent provider. | Defaults to `DEFAULT_PROVIDER_ID`. |
| `host` | Abstracts VS Code APIs. | Implemented by `vscode-host.ts`. |

This design means tests can inject fake hosts, fake clients, frozen clocks, stubbed workspace observers, and mock index openers without running VS Code, Git, SQLite, or real network calls.

```mermaid
graph LR
  Options["ActivateShellOptions"] --> Connect["connect(sessionFilePath)"]
  Options --> Now["now()"]
  Options --> Account["account.client"]
  Options --> Observe["observeWorkspace(root)"]
  Options --> OpenIndex["openIndex(options)"]
  Options --> AdapterFactory["adapterFactory"]
  Options --> ProviderId["providerId"]
  Host["ShellHost"] --> Shell["activate.ts shell"]
  Connect --> Manager["Bridge manager"]
  Account --> AccountFlow["Account flow"]
  Observe --> Preview["Context preview"]
  OpenIndex --> Preview
  AdapterFactory --> Lane["Lane launch"]
```

**Diagram sources**
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

**Section sources**
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

### Cleanup Procedures During Deactivation
Cleanup is centralized around disposal:

1. `extension.ts` pushes the shell controller and host into `context.subscriptions`.
2. The shell controller’s `dispose()` sets a disposed flag, stops the lane event stream, removes the workspace-trust listener, and closes the bridge client.
3. The host disposes its own editor-owned resources, including event emitters and tree providers.
4. Transport close operations are wrapped in try/catch blocks so cleanup failures do not break the state machine.
5. Stale completion sequences are tracked using counters so late-arriving results cannot overwrite newer state.

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Disposed : "dispose()"
  Disposed --> [*]
  Active --> Active : "background tasks guarded by disposed flag"
```

**Diagram sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)

**Section sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)

### Extension Initialization Patterns
The extension demonstrates several useful initialization patterns:

- **Lazy heavy work**: Activation only paints idle UI; bridge connection, server load, repository scanning, and agent launch happen later.
- **Fail-safe configuration**: Missing or malformed settings produce warnings instead of throwing during activation.
- **Separation of concerns**: The shell never imports VS Code directly; the host layer does.
- **Single responsibility controllers**: The shell returns a small controller exposing only `dispose()`.
- **Sequence guards**: Counters prevent stale callbacks from overwriting active state.
- **Defensive disposal**: All long-lived resources are closed in one place and protected against errors.

**Section sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)

## Dependency Analysis
The extension depends on:

- **VS Code API**: Through the `vscode` package, which is externalized by the bundler.
- **Workspace packages**: Agent core, collaboration domain, context core, contracts, index core, and memory core.
- **Node.js APIs**: `os`, `path`, and `process.env` are used for session paths, platform detection, and environment exposure.
- **Build tools**: esbuild and TypeScript.

```mermaid
graph TB
  Extension["desktop-extension"] --> Contracts["@codehaven/contracts"]
  Extension --> AgentCore["@codehaven/agent-core"]
  Extension --> Collaboration["@codehaven/collaboration-domain"]
  Extension --> ContextCore["@codehaven/context-core"]
  Extension --> IndexCore["@codehaven/index-core"]
  Extension --> MemoryCore["@codehaven/memory-core"]
  Extension --> VSCode["vscode (external)"]
  Extension --> Node["Node.js os/path/process"]
```

**Diagram sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [tsconfig.json:1-18](file://apps/desktop-extension/tsconfig.json#L1-L18)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [tsconfig.json:1-18](file://apps/desktop-extension/tsconfig.json#L1-L18)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

## Performance Considerations
- **Activation cost**: Activation is cheap because it avoids connecting to the bridge, server, or repository scanner.
- **Deferred work**: Repository observation, index opening, server requests, and agent process launches are triggered by user actions.
- **UI rendering**: The shell uses plain VS Code tree views rather than webviews, avoiding a second renderer, content security policy, and extra bundle overhead.
- **Streaming vs polling**: The lane event stream is opened only after a successful Mission Control load and is treated as an enhancement; degraded deployments fall back to explicit reloads.
- **Stale result protection**: Sequence counters prevent outdated asynchronous results from corrupting state.
- **Bundle size**: Only `vscode` is externalized; application logic is bundled for Node.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Extension Does Not Activate
Check whether the extension is enabled and whether VS Code reports an activation error. Because `activationEvents` is empty, enabling the extension triggers activation immediately. If activation fails due to a missing setting, the code tries to continue gracefully, but invalid configuration may still cause warnings or unavailable features.

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

### Local Bridge Cannot Connect
Common causes include:

- The workspace is not trusted.
- The configured session file path is incorrect.
- The local bridge process is not running or did not write the expected session file.
- The user disconnected the bridge.

The shell refuses to connect in untrusted workspaces and shows a warning. Trust changes reset the bridge state.

**Section sources**
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)

### Sign-In Is Unavailable
If `codehaven.api.baseUrl` is empty, sign-in is intentionally disabled. If the base URL is present but invalid, activation shows a warning and sign-in remains unavailable. If the server is unreachable, the shell marks the connection as unavailable rather than crashing.

**Section sources**
- [extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)

### Context Preview Shows Nothing
Possible reasons include:

- No folder is open.
- The folder is not a Git repository.
- Git is unavailable.
- The repository has no commits.
- The local index could not be opened.
- The user dismissed the prompt.
- The preview was not approved before lane launch.

The preview pipeline paints an empty preview for recoverable failures and keeps the last successful package only while it matches the current surface.

**Section sources**
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)

### Lane Launch Fails
Failure messages distinguish phases: join, create, verification, attachment, launch, or detection. A preview must exist and match the target session and lane. The bridge must be connected, and the user must approve the launch.

**Section sources**
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)

### Debugging Techniques Specific to VS Code Extensions
Recommended steps:

1. **Run the extension in development**: Use VS Code’s “Run and Debug” configuration for extensions.
2. **Attach the debugger**: Set breakpoints in `extension.ts` and `activate.ts`.
3. **Inspect the bundle**: Verify that `dist/extension.cjs` exists and that `vscode` is external.
4. **Enable source maps**: esbuild generates source maps, making stack traces easier to read.
5. **Check logs**: Use the VS Code Developer Tools console and the extension log channel.
6. **Validate settings**: Open the settings UI for `codehaven.bridge.sessionFilePath`, `codehaven.api.baseUrl`, and `codehaven.provider`.
7. **Verify contributions**: Confirm that commands and views appear in the palette and activity bar.
8. **Test trust behavior**: Open the same workspace in trusted and untrusted contexts.
9. **Isolate shell logic**: Because the shell uses `ShellHost`, consider writing tests with a fake host to avoid relying on a live editor.

**Section sources**
- [esbuild.config.mjs:1-28](file://apps/desktop-extension/esbuild.config.mjs#L1-L28)
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)

## Conclusion
The desktop extension follows a clean separation between bootstrap, shell orchestration, and VS Code host implementation. Activation is minimal and safe; most expensive operations are deferred until the user explicitly requests them. Dependency injection makes the shell testable without VS Code, Git, or the server. The manifest declares clear contribution points for views, commands, and configuration. The build system compiles TypeScript with esbuild and externalizes the VS Code runtime. Cleanup is centralized and defensive, reducing the risk of resource leaks during deactivation.

[No sources needed since this section summarizes without analyzing specific files]

## Appendices

### Extension Manifest Quick Reference
- Package identity: `name`, `displayName`, `publisher`, `version`, `license`, `private`.
- Runtime requirements: `engines.vscode`, `type`.
- Entry point: `main`.
- Activation policy: `activationEvents`.
- Workspace trust: `capabilities.untrustedWorkspaces`.
- UI contributions: `contributes.viewsContainers`, `contributes.views`, `contributes.commands`, `contributes.menus`.
- User settings: `contributes.configuration.properties`.
- Build scripts: `scripts.build`, `scripts.watch`, `scripts.typecheck`.
- Dependencies: workspace packages and dev dependencies.

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

### Command Surface Summary
| Command | Purpose |
|---|---|
| `codehaven.connectBridge` | Connect the local bridge when the workspace is trusted. |
| `codehaven.disconnectBridge` | Disconnect the local bridge. |
| `codehaven.signIn` | Sign in when the build has a configured API base URL. |
| `codehaven.signOut` | Sign out when signed in. |
| `codehaven.openMissionControl` | Reveal and optionally load the mission control view. |
| `codehaven.openContextPreview` | Reveal and run a context preview. |
| `codehaven.toggleContextExclusion` | Toggle a row’s inclusion in the agent’s context. |
| `codehaven.startLane` | Join a session, provision a worktree, and launch the agent after preview and approval. |

**Section sources**
- [package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [activate.ts:1-1139](file://apps/desktop-extension/src/shell/activate.ts#L1-L1139)