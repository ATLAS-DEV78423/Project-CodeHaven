# Claude Code over `claude --print` — what the interface offers

**Established:** 2026-10-29 against the CLI's `--help` and Anthropic's documentation; re-probed
2026-11-07 on installed **Claude Code `2.1.238`**.
**Why:** CP5.6 must not declare a capability `true` because a roadmap says so. Every row below is
either a documented envelope with a URL, or it says "not observed".
**How this document is different from `opencode-acp.md`:** that one is a probe with frames
reproduced from a live exchange. On 2026-11-07 the version probe and the stop path were observed;
the normal `claude -p` turn timed out and is **not observed**. §8 says what a person must run to
change that.

## 1. The interface

`https://code.claude.com/docs/en/headless.md` ("Run Claude Code programmatically"), read 2026-10-29;
`https://code.claude.com/docs/en/cli-reference.md` for the flags.

```bash
claude --print --output-format stream-json --verbose "<prompt>"
```

- `-p/--print` is non-interactive. The prompt is the command line's positional argument.
- `--output-format stream-json` emits **newline-delimited JSON**; the docs say `--verbose` goes with
  it ("Use `--output-format stream-json` with `--verbose` and `--include-partial-messages` to receive
  tokens as they are generated"). This CLI's `--help` also documents `--verbose` as "Override
  verbose mode setting from config", and `2.1.309` refuses `stream-json` without it.
- `--include-partial-messages` is **not** passed. Partial `stream_event` frames are token deltas —
  transcript in everything but name — and no normalized event needs them.
- The last line of a run is a `result` envelope: "The last line of the stream is a `result` message
  with the final response text, cost, and session metadata" (headless.md).

This adapter therefore speaks *single message* mode: one prompt, one turn, one result. The documented
*streaming input* mode (`--input-format stream-json`) is the channel that takes mid-run messages; it
is not used, and §5 says what that costs.

## 2. The envelopes

Types from `https://code.claude.com/docs/en/agent-sdk/typescript.md` ("Message Types"), which is the
SDK's reference for the same JSON the CLI writes; headless.md describes the same stream from the
CLI's side.

| Envelope | Documented shape | What the adapter does |
|---|---|---|
| `system` / `subtype: "init"` | `SDKSystemMessage`: `session_id`, `claude_code_version`, `model`, `permissionMode`, `tools`, `capabilities?` … | reads `session_id` and `claude_code_version`; emits nothing (`session_started` was already emitted at launch). headless.md: "The `system/init` event … is the first event in the stream unless startup events precede it" |
| `assistant` | `SDKAssistantMessage`: `message` is a `BetaMessage` with `content` blocks (`text`, `thinking`, `tool_use`) | `files_changed` when a `tool_use` names a file it writes, else one `progress_summary`. **No block's text is copied anywhere** |
| `user` | `SDKUserMessage`: the echoed prompt and `tool_result` blocks | ignored — transcript text |
| `result` | `SDKResultMessage`: `subtype: "success"` or `error_max_turns` / `error_during_execution` / `error_max_budget_usd` / `error_max_structured_output_retries`; `is_error`, `session_id`, `permission_denials` | the only clean finish: `session_finished(completed)` on `success` with `is_error !== true`, else `session_error` then `session_finished(failed)` |
| `system` / `subtype: "permission_denied"` | `SDKPermissionDeniedMessage`: `tool_name`, `tool_use_id`, `message` | one `status_changed` with the constant detail `"a tool call was denied"`; the `message` is what the model was told and stays out |
| `system` / `subtype: "api_retry"` | documented with `attempt`, `max_retries`, `retry_delay_ms`, `error` | one `status_changed`, detail `"the provider is retrying (attempt <n> of <m>)"` when both counters are positive integers, else `"the provider is retrying"`. The `error` text is upstream transcript and stays out. Observed live on 2026-11-07: an upstream 503 is retried ten times with backoff, which is minutes of stream that would otherwise look like a hang |
| anything else (partial `stream_event`, plugin install, hook events) | documented, but not a normalized fact | ignored |

**A stream that ends without a `result` is a crash**, and the adapter emits `session_error` and **no**
`session_finished`. That is the contract's rule, and it is why the exit code is never used to invent a
completion: `headless.md` says a `-p` run "exits with code 0 on success and a non-zero code when the
run fails", but an exit code cannot say *the turn completed* — only the `result` envelope can.

## 3. Session id and resume

`session_id` appears on `system/init` and on every `result` (typescript.md, `SDKSystemMessage` /
`SDKResultMessage`). `--resume <session-id>` is documented with the id-capture idiom:

```bash
session_id=$(claude -p "Start a review" --output-format json | jq -r '.session_id')
claude -p "Continue that review" --resume "$session_id"
```

(headless.md, "Continue conversations"). The adapter keeps the id off the wire — the run id it issues
is its own `claude-run-N`, and no event carries `session_id`. `--session-id <uuid>` exists for a caller
that wants to choose the id; this adapter does not, because a chosen id that already exists is a
different conversation under the same name.

A run that crashed before `system/init` has no id, so `start({resume})` refuses it with
`invalid_input` rather than starting a fresh conversation that only looks like a resume.

## 4. Tool use and file changes

`changedPaths` comes only from `tool_use` blocks whose input names a file the tool writes, using the
documented input types (typescript.md, "Tool input types"):

| Tool | Field | Source |
|---|---|---|
| `Edit` | `file_path` | `FileEditInput` |
| `Write` | `file_path` | `FileWriteInput` |
| `NotebookEdit` | `notebook_path` | `NotebookEditInput` |

`Read` reads, and `Bash` may write anything: neither yields a structured path, and a guessed path is
worse than none. Paths are made repository-relative against the lane's `workspaceRoot`; a path outside
it, a Windows drive path, an escaping `..`, or anything `repoRelativePathSchema` refuses is **dropped**,
not rewritten. At most 200 are reported per event (the contract's bound).

There is no documented "file changed" envelope. `files_changed` is an inference from a declared tool
input — the call was made, not necessarily the write succeeded.

## 5. Permissions under `--print`: nothing can be approved

- Since `2.1.302`, a `claude -p` run that sets no permission mode starts in **Manual** (headless.md).
  In Manual mode "a call that needs approval is denied unless something approves it, such as a
  `PermissionRequest` hook or a `--permission-prompt-tool`".
- Installed Claude Code **2.1.238 rejects `--permission-prompts` as an unknown option**, so the
  adapter does not send it. Its documented default is `host` (the SDK host, or the MCP prompt tool
  named by `--permission-prompt-tool`); without a host, a call needing approval is denied.
- The two documented answer paths are an in-process SDK callback (`canUseTool`) and an **MCP prompt
  tool** (`--permission-prompt-tool mcp__server__tool`). Neither exists here: this adapter is a CLI
  launcher, not an SDK host, and it loads no MCP server.

So **`approvals` is `false`**, and `send()` refuses an `approval` message with
`unsupported_capability`. It does not queue a decision nothing reads. The documented no-host default
denies calls requiring approval; the adapter reports a `permission_denied` as `status_changed`.

**The permission mode chosen: `--permission-mode acceptEdits`.** The lane exists to let an agent write
code in a worktree, and `acceptEdits` is documented as "Claude writes files without prompting" plus
auto-approval of common filesystem commands. It is **not** `bypassPermissions` and not
`--dangerously-skip-permissions`: shell commands outside the read-only set, network requests, and
writes to settings/git files still need an allow rule, and with nobody to answer they are denied.
Choosing a bypass silently would make the manifest's `approvals: false` a lie about what can happen.

## 6. Manifest flags, one by one

| Flag | Value | Basis |
|---|---|---|
| `structuredEvents` | **true** | `--output-format stream-json` + the documented envelope types (headless.md, typescript.md) |
| `approvals` | **false** | no documented round trip in this mode: the answer paths are an SDK callback or an MCP prompt tool, and the fallback is denial (headless.md §"Turn off permission prompts in unattended runs") |
| `cancellation` | **true, by terminating the process** | `stop` sends the port's SIGTERM; headless.md §"Stop a run with SIGTERM" says the run exits 143, leaves the turn unfinished and records no result. The provider never agrees, so `graceful: false` always |
| `resume` | **true** | `--resume <session-id>` (headless.md §"Continue conversations") fed by `session_id` from `system/init` |
| `hooks` | **false** | Claude Code has documented hooks, but this adapter configures none and the contract exposes no hook surface; a `true` here would promise a control nothing can observe |
| `modelSelection` | **true** | `--model <model>` (cli-reference.md) |
| `transcriptExport` | **false** | transcripts are stored locally under `~/.claude/projects/` and resumable by path (`sessions.md`); there is no export interface, and this adapter adds none |
| `localOnly` | **true, with a caveat** | the Claude Code process runs locally; the model is hosted by Anthropic (or Bedrock/Vertex/Foundry), so the prompt and the repository content in it leave this machine. See §7 |
| `memoryContext` | **false** | nothing in the interface carries the memory package; the prompt carries the rendered instructions (ADR-0006) |
| `structuredMemoryProposals` | **false** | no such envelope exists |

## 7. What this does not prove

- **No model call was made in this tree.** Every claim above is documentation plus the CLI's own
  `--help`. Nothing here has observed a real `system/init`, a real `result`, a real
  `permission_denied`, or a real resumed session from `2.1.309` on this machine. The unit tests in
  `packages/agent-core/test/claude.test.ts` prove the adapter reads these shapes; they do not prove
  Claude Code writes them.
- **`localOnly: true` is not obviously honest**, for the same reason as OpenCode. The manifest type is
  `z.literal(true)` — every provider must claim it — but Claude Code's model is hosted, so
  "the process runs here" and "no repository content leaves this machine" are different claims the
  contract cannot distinguish. Recorded in `AGENTS.md` §9 as an open item for a human.
- **Stdin: observed, not a hang.** The bridge's process port keeps the child's stdin as an open pipe
  (`headless.md` says non-interactive mode *reads* stdin — "Piped stdin is capped at 10MB"). **Measured
  on 2.1.309, 2026-10-29**: with an open, silent stdin pipe and the prompt already on the command line,
  `claude -p` prints `Warning: no stdin data received in 3s, proceeding without it` and starts the turn
  after **3 seconds**. It does not wait for EOF, so argv-prompt mode is safe — but it is 3 s of nothing
  for every run. The adapter therefore closes stdin immediately after launch (the port's `endInput`,
  bridge command `agent.endInput`). The streaming-input mode (`--input-format stream-json`) is still the
  documented channel for mid-run messages; it is not used here, and `send` still refuses.
- **The empty declared environment is untested against Claude Code.** `start` passes `env: {}`, the
  same declaration `opencode.ts` makes, because the bridge owns the closed allowlist (AGENTS.md §5.3).
  Claude Code reads credentials from `~/.claude` and the system keychain, which normally needs `HOME`;
  whether it finds them with no environment at all is unobserved, and the fix, if it does not, is an
  allowlist entry in the bridge — never merging the parent environment into an adapter.
- **`acceptEdits` has not been observed writing a file.** Its documented behaviour is quoted in §5; no
  run here has made one.
- **The installed CLI rejects `--permission-prompts`.** Claude Code 2.1.238 reports `error: unknown
  option`; the adapter no longer sends the flag, and the documented default (host, with no host ->
  denied) applies. The 2026-11-07 probe still timed out after the flag was removed, so the normal
  turn is **not observed**; only the version and stop paths are.

### 7.1 The 2026-11-07 probe

`node --test packages/agent-core/test/claude-live.ts` on Windows 11 / Node `v24.19.0`: **1 of 2
passed**. The version probe and the stop path ran; the normal stream run timed out after 180 s with
`Claude Code did not finish the live run`. The adapter no longer sends the unsupported flag, so this
is no longer the flag refusal. The remaining prerequisite — credentials/model availability in the
declared environment — is unproven, not a capability claim.

## 8. Turning "documented" into "observed"

A person with a signed-in Claude Code on this machine runs:

```bash
node --test packages/agent-core/test/claude-live.ts
```

That file (`packages/agent-core/test/claude-live.ts`) is deliberately **not** part of the default
suite — it spends tokens. It starts two short runs and one stopped run, and asserts:

1. `detect()` reports a real `x.y.z` version from `claude --version`;
2. a run reaches `session_finished(completed)` with `--print --output-format stream-json --verbose
   --permission-mode acceptEdits`, and no event contains the model's answer;
3. a second run passes `--resume <the first run's session id>`, which that run's `system/init`
   reported;
4. `stop()` terminates the process, the stream ends with `session_finished(cancelled)` and
   `graceful: false`.

Overriding the binary: `CODEHAVEN_CLAUDE_EXECUTABLE=/path/to/claude`. The stdin question §7 raised is
settled (3 s, not a hang) and the adapter closes stdin, so a probe that hangs before the first envelope
points at the declared environment (`env: {}` and `HOME`) rather than at the pipe.

When it passes, the rows it touched move from "documented" to "observed" — and this file's header should
say so, with the date.
