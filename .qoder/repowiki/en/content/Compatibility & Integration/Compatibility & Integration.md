# Compatibility & Integration

<cite>
**Referenced Files in This Document**   
- [claude-code.md](file://docs/compatibility/claude-code.md)
- [codex-cli.md](file://docs/compatibility/codex-cli.md)
- [opencode-acp.md](file://docs/compatibility/opencode-acp.md)
- [editor-os-git-matrix.md](file://docs/compatibility/editor-os-git-matrix.md)
- [editor-smoke-tests.md](file://docs/compatibility/editor-smoke-tests.md)
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [index.ts](file://packages/agent-core/src/index.ts)
- [claude.ts](file://packages/agent-core/src/claude.ts)
- [codex.ts](file://packages/agent-core/src/codex.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [email.ts](file://apps/api/src/credentials/email.ts)
- [ratelimit.ts](file://apps/api/src/ratelimit.ts)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Supported AI Providers](#supported-ai-providers)
3. [Editor and Platform Compatibility Matrix](#editor-and-platform-compatibility-matrix)
4. [Operating System Support](#operating-system-support)
5. [External Integrations](#external-integrations)
6. [Plugin Development Guide](#plugin-development-guide)
7. [Version Compatibility and Upgrade Paths](#version-compatibility-and-upgrade-paths)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Performance Considerations](#performance-considerations)
10. [Conclusion](#conclusion)

## Introduction
This document consolidates CodeHaven's compatibility and integration surface as implemented at this snapshot. It covers three agent providers (Claude Code, Codex CLI, OpenCode ACP), the VS Code extension boundary, supported operating systems, external integration points, plugin development seams for agent adapters, email delivery backends, and rate limiters, plus versioning guidance and troubleshooting.

The repository deliberately documents provider capabilities as either **documented** (based on published provider documentation or the provider's own `--help`/schema) or **observed** (exercised against a live binary). Capability flags are not inferred from roadmaps; every true value is backed by a source.

## Supported AI Providers
CodeHaven exposes one common adapter contract and ships three real implementations: Claude Code, Codex CLI, and OpenCode ACP. The shared contract defines detection, capability declaration, run lifecycle (`start`, `send`, `stop`), and normalized events. Each adapter reports only what its provider actually offers.

```mermaid
graph TB
  Contract["AgentAdapter contract<br/>detection, capabilities, start/send/stop, events"]
  Claude["Claude Code adapter"]
  Codex["Codex CLI adapter"]
  OpenCode["OpenCode ACP adapter"]
  Contracts["@codehaven/contracts<br/>capability manifest, event types"]

  Contract --> Claude
  Contract --> Codex
  Contract --> OpenCode
  Claude --> Contracts
  Codex --> Contracts
  OpenCode --> Contracts
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)

### Common Adapter Contract
- Detection returns whether a provider is available and its version when known.
- Capabilities return a manifest that gates optional inputs such as model selection, resume, and approvals.
- Runs are identified by an adapter-owned `runId`; provider-specific session identifiers are internal.
- Events are normalized. If structured events are unavailable, only coarse lifecycle events are emitted.
- A failed stream emits `session_error` without `session_finished`; a completed stream emits `session_finished`. These two endings must stay distinct.

Key implementation references:
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)

### Claude Code
| Area | Behavior |
|---|---|
| Transport | Non-interactive CLI invoked with `--print --output-format stream-json --verbose`; stdout is newline-delimited JSON envelopes. |
| Mode | Single-message mode: one prompt, one turn, one result. Mid-run streaming input is documented but not used here. |
| Structured events | Yes, through the documented envelope types. |
| Approvals | No. `acceptEdits` allows Claude to write files without prompting, but it is not a permission-bypass and no approval round-trip exists. |
| Cancellation | Process termination via SIGTERM; graceful is false because the provider does not agree to cancel. |
| Resume | Yes, using `--resume <session-id>` obtained from `system/init`. |
| Model selection | Yes, via `--model`. |
| Transcript export | No; transcripts are stored under `~/.claude/projects/` and resumed by path, not exported. |
| Local-only | True in the literal sense that the process runs locally; the hosted model receives prompts and repository content. |
| Memory context | No; memory instructions are rendered into the prompt text. |
| Known limitation | Stdin remains open until immediately closed after launch; otherwise there is a ~3 second delay before the first prompt proceeds. |

Configuration highlights:
- Capability manifest: structured events, cancellation, resume, model selection, local-only, and denial of approvals, hooks, transcript export, memory context, and structured memory proposals.
- Permission mode: `acceptEdits`; no `--dangerously-skip-permissions`.
- Executable resolution supports platform-specific names and rejects `.cmd`/`.bat` shims.
- Environment is passed explicitly; nothing is inherited unless declared.

Operational notes:
- A stream ending without a `result` envelope is treated as a crash.
- Tool-use file paths are extracted only for tools whose inputs name files; other tools do not yield safe paths.
- A resumed run refuses `start({resume})` if no `session_id` was captured.

References:
- [claude-code.md:1-183](file://docs/compatibility/claude-code.md#L1-L183)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)

### Codex CLI
| Area | Behavior |
|---|---|
| Transport | `codex exec --json` prints JSON Lines events. |
| Mode | One-time prompt argument; stdin is closed immediately after launch to avoid a hang. |
| Structured events | Yes, through the documented thread/event schema. |
| Approvals | No. `--approve-for-me` routes decisions to an automatic reviewer, not a person. |
| Cancellation | Process termination via SIGTERM followed by SIGKILL after 2 seconds; graceful is false. |
| Resume | Yes, using `thread_id` from `thread.started`; the command is `codex exec resume [SESSION_ID] [PROMPT]`. |
| Model selection | Yes, via `-m/--model`. |
| Sandbox | `workspace-write`, the least privilege that permits lane writes while rejecting broader access. |
| Transcript export | No. Output-last-message writes only the final message, not a transcript. |
| Local-only | True in the literal sense that the process runs locally; hosted models still receive prompts. |
| Memory context | No; memory is rendered into the prompt. |

Configuration highlights:
- Capability manifest mirrors Claude Code's conservative set: structured events, cancellation, resume, model selection, local-only, and denial of approvals, hooks, transcript export, memory context, and structured memory proposals.
- Version detection accepts only the `codex-cli <semver>` shape.
- File-change paths are defensively normalized: scheme stripping, workspace-root prefix removal, and validation through the repository-relative path schema.

References:
- [codex-cli.md:1-227](file://docs/compatibility/codex-cli.md#L1-L227)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)

### OpenCode ACP
| Area | Behavior |
|---|---|
| Transport | JSON-RPC 2.0 over stdio to the `acp` server entry. |
| Session lifecycle | `initialize`, `session/new`, `session/prompt`, `session/load`, `session/cancel`. |
| Structured events | Yes, through `session/update` notifications and typed tool calls. |
| Approvals | Not observed in default configuration; no `session/request_permission` appeared during probing. |
| Cancellation | `session/cancel` is a notification; a successful acknowledgment settles the pending prompt with `stopReason: "cancelled"`. If the acknowledgment deadline expires, the process is terminated and graceful is false. |
| Resume | Yes, `session/load` replays prior sessions across processes. |
| Model selection | Yes, through `configOptions` carrying a model select. |
| Transcript export | No; loading replays but does not export. |
| Local-only | True in the literal sense that the agent process is local; hosted models receive prompts. |
| Authentication | Interactive login is named in the handshake; credentials are not passed through the adapter. |
| Executable resolution | On Windows, the npm shim cannot be spawned directly; resolution targets the real executable path. |

References:
- [opencode-acp.md:1-134](file://docs/compatibility/opencode-acp.md#L1-L134)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)

### Provider Capability Summary
| Capability | Claude Code | Codex CLI | OpenCode ACP |
|---|---:|---:|---:|
| Structured events | True | True | True |
| Approvals | False | False | False |
| Cancellation | True (process termination) | True (process termination) | True (protocol cancel, fallback termination) |
| Resume | True | True | True |
| Hooks | False | False | False |
| Model selection | True | True | True |
| Transcript export | False | False | False |
| Local-only | True (literal) | True (literal) | True (literal) |
| Memory context | False | False | False |
| Structured memory proposals | False | False | False |

**Section sources**
- [claude-code.md:1-183](file://docs/compatibility/claude-code.md#L1-L183)
- [codex-cli.md:1-227](file://docs/compatibility/codex-cli.md#L1-L227)
- [opencode-acp.md:1-134](file://docs/compatibility/opencode-acp.md#L1-L134)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)

## Editor and Platform Compatibility Matrix
The extension is built against a vendored editor tree rather than a published distribution. The current state is source-only; no runnable editor build pipeline is present in this repository.

| Item | Value | Status |
|---|---|---|
| Pinned editor source | `1.143.0` (`code-oss-dev`) | Vendored |
| Extension API types | `@types/vscode` `1.140.0` | Declared |
| Declared engine range | `^1.140.0` | Declared |
| Extension API surface used | Workspace, window, commands, tree data, status bar, lifecycle | Small and stable |
| Runnable editor build | Not produced by this repository | Unverified |
| Extension-hosted smoke tests | Planned for CI under xvfb | Written, not yet executed |

The extension imports only a narrow subset of the VS Code API: workspace trust, views, status bar, commands, tree data, theme objects, and basic Node-style event/disposal patterns. This makes upgrade review focused rather than full-API-wide.

Known limitations:
- The extension-hosted smoke tests have not been run on a display-capable machine.
- Untrusted-workspace behavior is covered by unit tests rather than editor-hosted tests because VS Code forces trust through a user prompt with no testable forced-restricted flag.
- Initial OS support is undecided; only Linux is currently an authoritative CI target.
- Git hosting providers are unsupported until a dedicated CI leg exercises them.

**Section sources**
- [editor-os-git-matrix.md:1-98](file://docs/compatibility/editor-os-git-matrix.md#L1-L98)
- [editor-smoke-tests.md:1-30](file://docs/compatibility/editor-smoke-tests.md#L1-L30)

## Operating System Support
| Platform | Bridge and tests | Verdict |
|---|---|---|
| Linux | CI target; bridge suites expected to pass | Supported as the authoritative platform today |
| macOS | Not run | Undecided |
| Windows | Package-level suites may pass, but the bridge fails | Unsupported for the bridge |

Windows failure is caused by the bridge transport relying on Unix domain sockets and POSIX file modes. Supporting Windows would require a named-pipe transport and ACL-based permission checks — a design decision, not a simple port.

Toolchain notes:
- Declared Node.js runtime floor is `>=26.7.0`.
- Current CI uses Node `26`.
- A local Windows developer box may run a lower Node version and still pass package tests, but those results are indicative rather than authoritative.

**Section sources**
- [editor-os-git-matrix.md:1-98](file://docs/compatibility/editor-os-git-matrix.md#L1-L98)

## External Integrations
At this snapshot, CodeHaven's explicit integration surface includes:

| Integration Category | Surface | Notes |
|---|---|---|
| Agent providers | Claude Code, Codex CLI, OpenCode ACP | Implemented as adapters behind the common `AgentAdapter` contract |
| Email delivery | `EmailDeliveryPort` | Pluggable; recording port provided for tests and development |
| Rate limiting | In-memory fixed-window limiter | Used by identity flows; key strategy belongs to callers |
| Git operations | Local `git.status` through the bridge | No Git hosting provider is contacted |
| Authentication | Identity and credential ports | OTP, device/session storage, membership, and account persistence are modeled as ports |
| Notifications | Lane-event activity and realtime stream | Durable event-backed notification read; no third-party notification service is implemented |

Important boundaries:
- Git host providers such as GitHub, GitLab, Bitbucket, and self-managed servers are not claimed as supported.
- Notification systems beyond the application's own lane-event activity stream are not implemented.
- Email delivery is abstracted so SMTP, cloud APIs, or other transports can be swapped without changing account services.

**Section sources**
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [editor-os-git-matrix.md:60-98](file://docs/compatibility/editor-os-git-matrix.md#L60-L98)

## Plugin Development Guide

### Extending Agent Adapters
New providers should implement the `AgentAdapter` interface rather than bypassing it. The interface is intentionally thin because different providers expose different protocols; honesty lives in the capability manifest.

Implementation checklist:
1. Detect availability and version without reading repository content.
2. Return a capability manifest that matches the provider's real protocol.
3. Start a single-turn or multi-turn process depending on what the provider documents.
4. Normalize provider events into the common `AgentEvent` types.
5. Preserve the distinction between completion and crash:
   - Completed: emit `session_finished`.
   - Crash: emit `session_error` and no finish.
6. Reject unsupported operations with refusal reasons instead of silently ignoring them.
7. Never copy raw transcript text into normalized event detail fields.

```mermaid
flowchart TD
  Start(["Create new adapter"]) --> Detect["Implement detect()"]
  Detect --> Manifest["Return honest capabilities()"]
  Manifest --> Lifecycle["Implement start/send/stop()"]
  Lifecycle --> Events["Normalize provider events"]
  Events --> Finish{"Provider finished?"}
  Finish -->|Yes| SessionFinished["Emit session_finished"]
  Finish -->|No| SessionError["Emit session_error without finish"]
  SessionFinished --> End(["Adapter ready"])
  SessionError --> End
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

Reference adapters:
- Claude Code: line-delimited JSON envelopes, `acceptEdits` permission mode, session-id resume.
- Codex CLI: JSONL event stream, sandbox mode, thread-id resume, defensive file-path normalization.
- OpenCode ACP: JSON-RPC session lifecycle, cancel acknowledgment, executable resolution.

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)

### Implementing an Email Delivery Backend
The email subsystem defines a minimal delivery port:

- `OutgoingEmail`: recipient, subject, body.
- `EmailDeliveryPort.send`: asynchronous send operation.
- `normalizeEmail`: trim and lowercase; used consistently across registration, sign-in, verification, reset, and uniqueness checks.
- `RecordingEmailPort`: in-memory backend for tests and development.

To implement a production backend:
1. Implement `EmailDeliveryPort`.
2. Keep secrets out of logs, audit payloads, and telemetry.
3. Use `normalizeEmail` before storing or looking up addresses.
4. Replace the recording port at deployment wiring rather than inside business logic.

```mermaid
flowchart TD
  AccountService["Account service"] --> Normalize["normalizeEmail(address)"]
  Normalize --> Port["EmailDeliveryPort.send(message)"]
  Port --> Backend["SMTP / API / Recording"]
  Backend --> Result["Success or error"]
```

**Diagram sources**
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)

**Section sources**
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)

### Implementing a Rate Limiter
The built-in rate limiter is a fixed-window counter:
- Configured by `windowMs` and `limit`.
- Keys are chosen by the caller, allowing per-actor, per-action budgets.
- A fresh window always admits its first request.
- Time is injected so tests can step deterministically.

To extend:
- Choose keys that isolate unrelated actions.
- Do not assume token-bucket or sliding-window semantics.
- Provide a deterministic clock in tests.
- Guard against invalid configurations such as a limit below one.

```mermaid
flowchart TD
  Request["Incoming request"] --> Key["Caller chooses key"]
  Key --> Window{"Window expired?"}
  Window -->|Yes| Reset["Reset count to 1"]
  Window -->|No| Increment["Increment count"]
  Reset --> Allowed{"Count <= limit?"}
  Increment --> Allowed
  Allowed -->|Yes| Allow["Allow"]
  Allowed -->|No| Deny["Deny"]
```

**Diagram sources**
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

**Section sources**
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

## Version Compatibility and Upgrade Paths

### Editor Extension Upgrade Path
When upgrading the editor:
1. Re-vendor the editor tree at the new tag and diff it against the previous version.
2. Bump `@types/vscode` and `engines.vscode` to exact pins in the extension package.
3. Review only the eleven extension API entries actually imported by the extension.
4. Run TypeScript type checking.
5. Build the desktop extension bundle and run its tests.
6. Update the compatibility matrix if the build or test state changes.

### Provider Version Pinning
Each provider compatibility document records the exact binary version probed:
- Claude Code: `2.1.309`.
- Codex CLI: `0.163.0`.
- OpenCode ACP: `v2.0.32`, with cancellation re-probed on `v2.1.3`.

Upgrading providers requires re-running the documented probe steps rather than assuming backward compatibility.

### Deprecation and Migration Policy
There is no deprecation timeline for provider features in the current repository. Instead, capability manifests gate optional behaviors:
- If a provider stops offering a feature, the adapter should change its manifest to `false`.
- Callers must refuse inputs gated by that capability.
- Tests should assert both success and refusal paths.

Database migrations are versioned and idempotent, and the migration runner refuses missing or empty directories. New schema changes should follow the existing pattern: migration, port, adapter, route, and tests.

**Section sources**
- [editor-os-git-matrix.md:83-98](file://docs/compatibility/editor-os-git-matrix.md#L83-L98)
- [claude-code.md:1-183](file://docs/compatibility/claude-code.md#L1-L183)
- [codex-cli.md:1-227](file://docs/compatibility/codex-cli.md#L1-L227)
- [opencode-acp.md:1-134](file://docs/compatibility/opencode-acp.md#L1-L134)
- [adapter.ts:140-181](file://packages/agent-core/src/adapter.ts#L140-L181)

## Troubleshooting Guide

### Claude Code Fails to Launch
- Check that the resolved executable is not a `.cmd` or `.bat` shim.
- Confirm the binary is reachable through the configured `PATH` or explicit executable path.
- Verify environment variables needed by Claude Code (such as `HOME`) are explicitly allowed by the bridge.
- If the first prompt is delayed about 3 seconds, ensure stdin is closed after launch.

### Claude Code Does Not Complete
- A missing `result` envelope means the process crashed; look for `session_error` without `session_finished`.
- If permissions are required, remember that `acceptEdits` is not a permission bypass and no approval round-trip exists.

### Codex Hangs Before Starting
- If the prompt is supplied as an argument, close stdin immediately after launch.
- Ensure `codex --version` outputs exactly the recognized `codex-cli <semver>` shape.
- Validate that the executable is not a `.cmd` shim.

### Codex File Changes Are Missing
- The provider's path base is documented-uncertain; the adapter defensively accepts repo-relative, absolute-inside-workspace, and `file://` forms.
- Invalid paths are dropped rather than rewritten.

### OpenCode Cannot Find Its Executable
- On Windows, the npm shim cannot be spawned directly; resolve the real `opencode.exe`.
- Credentials come from the interactive login flow, not from adapter configuration.

### OpenCode Cancel Is Not Graceful
- If `session/cancel` does not settle within the timeout, the adapter falls back to terminating the process with graceful false.
- Connection loss is reported as a failure; reconnect recovery is not exercised.

### Workspace Trust Blocks Bridge Connection
- Restricted workspaces prevent bridge connection.
- The untrusted state is verified by unit tests because VS Code has no supported flag to force restricted mode in automation.

### Git Host Is Not Working
- Only local Git status is implemented at this time.
- No CI leg contacts GitHub, GitLab, Bitbucket, or self-managed hosts.

**Section sources**
- [claude-code.md:1-183](file://docs/compatibility/claude-code.md#L1-L183)
- [codex-cli.md:1-227](file://docs/compatibility/codex-cli.md#L1-L227)
- [opencode-acp.md:1-134](file://docs/compatibility/opencode-acp.md#L1-L134)
- [editor-smoke-tests.md:1-30](file://docs/compatibility/editor-smoke-tests.md#L1-L30)
- [editor-os-git-matrix.md:60-98](file://docs/compatibility/editor-os-git-matrix.md#L60-L98)

## Performance Considerations
- Avoid copying transcript text into normalized events. Claude Code, Codex, and OpenCode all keep model reasoning and messages out of the adapter contract.
- Prefer repository-relative paths and validate them through the shared path schema rather than guessing file locations.
- Close stdin immediately after launch for providers that wait for EOF.
- Use the capability manifest to avoid expensive operations that a provider cannot perform.
- For rate limiting, use fine-grained keys so unrelated actions share no budget.
- Remember that the in-memory rate limiter resets counts per window; plan scaling accordingly.

[No sources needed since this section provides general guidance]

## Conclusion
CodeHaven's compatibility surface is intentionally conservative. Three agent adapters share one contract, declare capabilities honestly, and normalize provider output without leaking transcript text. Editor support is source-pinned and narrowly scoped to stable VS Code APIs. OS support centers on Linux, with Windows requiring a transport redesign. External integrations include pluggable email delivery and in-memory rate limiting, while Git hosting and third-party notification systems remain outside the current scope. Upgrades should follow the documented editor, provider, and migration procedures, and new plugins should extend the adapter, email, or rate-limit interfaces rather than bypassing them.

[No sources needed since this section summarizes without analyzing specific files]