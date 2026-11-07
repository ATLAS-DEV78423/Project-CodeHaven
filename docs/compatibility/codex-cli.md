# Codex CLI — what `codex exec --json` actually offers

**Probed:** first 2026-10-29 on `codex-cli 0.163.0` (Linux); the live probe was run 2026-11-07 on
**`codex-cli 0.167.0`** (Windows), from the npm package at
`%APPDATA%/npm/node_modules/@openai/codex`.
**Why:** CP5.6 must not declare a capability `true` because a README says so. Every row below is
marked **documented** (with the URL and the version it was read at) or **observed** (a command run
here), and nothing is listed as either when it is neither.
**How:** `codex --version`, `codex exec --help`, `codex exec resume --help`, the provider's published
event schema, and on 2026-11-07 the deliberate live probe (one small turn, a resume and a stop). See
§11.

## 1. The version probe — observed

```
$ codex --version
codex-cli 0.163.0
```

Exit code `0`, one line, stdout. That is the whole of `detect()`: it runs this command through the
process port and accepts only the `codex-cli <semver>` shape. Anything else — a path in the output, a
different word, a build suffix that is not semver — is not treated as a version, and the manifest says
`"unknown"` rather than inventing one. The adapter does not read `--version` from the interactive
`codex` invocation, and it never guesses a version from a feature's presence.

## 2. `exec --json` — the event stream, documented

**Documented:** <https://developers.openai.com/codex/non-interactive-mode> (read 2026-10-29) and the
provider's schema, `codex-rs/exec/src/exec_events.rs` at tag
[`rust-v0.163.0`](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/exec/src/exec_events.rs)
— the tag for the installed version, not `main`.

The page states: *"When you enable `--json`, `stdout` becomes a JSON Lines (JSONL) stream"*, with
event types `thread.started`, `turn.started`, `turn.completed`, `turn.failed`, `item.*` and `error`,
and item types "agent messages, reasoning, command executions, file changes, MCP tool calls, web
searches, and plan updates". Its sample, verbatim:

```
{"type":"thread.started","thread_id":"0199a213-81c0-7800-8aa1-bbab2a035a53"}
{"type":"turn.started"}
{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"bash -lc ls","status":"in_progress"}}
{"type":"item.completed","item":{"id":"item_3","type":"agent_message","text":"Repo contains docs, sdk, and examples directories."}}
{"type":"turn.completed","usage":{"input_tokens":24763,"cached_input_tokens":24448,"output_tokens":122,"reasoning_output_tokens":0}}
```

The Rust enum is the authority for the parts the prose only summarises: `ThreadEvent` is tagged
`type`, the eight variants are the eight names above, and `ThreadItemDetails` is tagged `type` with
`agent_message`, `reasoning`, `command_execution`, `file_change`, `mcp_tool_call`,
`collab_tool_call`, `web_search`, `todo_list` and `error`. The schema's own comments say two things
this matrix relies on:

- `thread.started`'s `thread_id` "can be used to resume the thread later".
- the top-level `error` event is an "unrecoverable error emitted directly by the event stream", while
  an `error` *item* "describes a non-fatal error surfaced as an item". They are different facts and
  the adapter maps them differently.

`codex exec --help` (0.163.0) confirms the flag: `--json  Print events to stdout as JSONL`.

## 3. What the adapter maps, one documented event at a time

| Provider event | Normalized event | Why |
|---|---|---|
| `thread.started` | *nothing* | It carries the provider's thread id, an internal identifier the contract has no field for. Stored for `exec resume`, never emitted. |
| `turn.started` | `status_changed(running)` | The turn began. |
| `item.started` (any type but `reasoning`) | `progress_summary(running)` | An item is in progress. |
| `item.completed` / `item.updated` (command, MCP, collab, web search, to-do) | `status_changed(running)` | It moved on. The command, its output and the tool's arguments are transcript text and are not copied. |
| `item.completed` `file_change` | `files_changed(running, changedPaths)` | The one structured file-change item; see §4 for the path question. |
| `item.completed` `agent_message` | `progress_summary(running)` | A message arrived. Its `text` never travels. |
| `item.completed` / `item.updated` `reasoning` | *nothing* | The model's reasoning text. Mapping it would forward a transcript, which is exactly what the contract's `detail` comment forbids. |
| `item.completed` `error` | `status_changed(running)` | Documented as non-fatal. Calling it `session_error` would invent a failure. |
| `turn.completed` | *nothing yet* | It sets "the provider said the turn completed"; the finish is emitted on a clean exit (§5). |
| `turn.failed` | `session_error(failed)`, then **no finish** | The provider said the turn failed. |
| `error` | `session_error(failed)`, then **no finish** | Documented as unrecoverable. Its `message` is *not* copied into `detail`. |
| any other `type` | *nothing* | A future event must not be guessed into a normalized one. |

`detail` is a fixed status line (`"the provider reported an error"`) and nothing else. The provider's
message text is transcript text by the contract's own definition.

## 4. `file_change` paths — documented-uncertain, handled defensively

The schema documents `FileUpdateChange { path: String, kind: add|delete|update }` and **not what the
path is relative to**. The provider builds it from its own path type, so it may arrive absolute. The
adapter therefore: strips a `file://` scheme, strips the run's `workspaceRoot` prefix when present,
and then accepts the result only if `repoRelativePathSchema` accepts it. A path outside the workspace,
a `..` segment, or an absolute path that does not start with the workspace is **dropped**, not
rewritten — a missing path is better than an invented one. At most 200 travel, which is the
contract's bound.

This is deliberately a *documented-uncertain* entry: it is the one place where a probe on a real run
would settle what the adapter currently accepts in both forms.

## 5. Exit and finish — documented by the schema, not by prose

`turn.completed` means the turn completed; it does **not** by itself mean the process exited well. The
adapter emits `session_finished(completed)` only when **both** happened:

- a `turn.completed` event arrived, and
- the process's `wait()` reported exit code `0`.

Every other ending is a failure with **no** `session_finished`:

- the stream ended cleanly with no `turn.completed` (exit `0`) — the provider never said it finished;
- `turn.failed` or `error` arrived;
- the exit code was not `0`, even after a `turn.completed`;
- stdout stopped being JSONL (`NdjsonError` from `ndjson.ts`) — the run is also terminated, because a
  provider writing something else is not a provider whose exit code means anything.

A crash therefore produces `session_error` and no `session_finished`. "It finished" and "it died"
stay different facts.

## 6. There is no approval prompt — documented

`codex exec` is the non-interactive mode: the docs describe it as running "without opening the
interactive TUI", with "explicit, pre-set sandbox and approval settings". `codex exec --help`
(0.163.0) offers `--approve-for-me`, described as "Route approval requests through automatic review
using the workspace-write sandbox" — an automatic reviewer, not a person, and no event in the JSONL
schema reports that a decision is awaited.

So `approvals: false`. There is nothing to map to `approval_waiting`, and an adapter that emitted one
would be waiting for a `send` the provider does not read.

## 7. Stopping, resuming, and what the flags mean

**Stopping has no in-run request.** `exec --help` and `resume --help` (0.163.0) document no cancel
flag and no control channel, and the JSONL schema has no cancel event. `cancellation: true` therefore
means: **the process can be terminated**, and that is all it means. `stop()` calls the port's
`process.stop()`, which the bridge implements as `SIGTERM`, then `SIGKILL` after 2 s
(`apps/local-agent-bridge/src/process-registry.ts`), emits `session_finished(cancelled)` and reports
`graceful: false` — because the provider never agreed to anything.

**Resume is by session id.** `codex exec resume [SESSION_ID] [PROMPT]` is documented
(<https://developers.openai.com/codex/non-interactive-mode>, "Resume a non-interactive session") and
present in `resume --help`. The adapter addresses it by the `thread_id` it stored from that run's
`thread.started`, never by `--last`: `--last` picks "the most recent recorded session" on the
machine, which is another lane's work the moment two lanes run.

Two details that only the CLI's own help shows:

- **`exec resume` has no `-s/--sandbox`.** `resume --help` (0.163.0) lists `-m`, `--json`,
  `--output-schema`, `--skip-git-repo-check`, `--ephemeral` and the bypass flags, but not `-s`. The
  resumed run therefore sets the same policy through the documented config override:
  `-c sandbox_mode="workspace-write"` (<https://developers.openai.com/codex/local-config> names
  `sandbox_mode` as the config key; `-c` overrides config).
- **`--ephemeral` is not used.** It "run[s] without persisting session files to disk", which would
  make `resume` impossible — the two capabilities are alternatives, and the manifest declares the one
  the lane needs.

**The sandbox is `workspace-write`.** The lane exists to write code, so `read-only` would make every
run useless; `danger-full-access` would let the agent write outside the worktree; and
`--dangerously-bypass-approvals-and-sandbox` is never emitted. Because `exec` asks nobody for
approval, the sandbox is the *only* boundary there is, so it is the documented least privilege that
permits the lane's job and nothing wider
(<https://developers.openai.com/codex/non-interactive-mode>, "Permissions and safety").

**The prompt is an argument, not stdin — and stdin is closed immediately after launch.** `exec --help`:
"Initial instructions… If not provided as an argument (or if `-` is used), instructions are read from
stdin", and "If stdin is piped and a prompt is also provided, stdin is appended as a `<stdin>` block".
Both are read to EOF. **Observed on 0.163.0, 2026-10-29**: with an open, silent stdin pipe and the
prompt on the argument list, `codex exec --json` prints `Reading additional input from stdin...` and
does not proceed — held for the full 15 s of a test pipe, and it ran the moment the pipe closed. That
is a hang, not a delay, and the bridge's interactive transport keeps stdin as an open pipe for ACP
(OpenCode needs it). So the port grew an `endInput` (bridge command `agent.endInput`), and this adapter
calls it right after launch: there is no more input, which is true — the prompt was the argument. The
arguments are an array (`args: ["exec", …, "--", instructions]`), never a shell string; `--` ends
option parsing because the instructions are rendered memory text and may begin with `-`.

## 8. The manifest flags, one by one

| Flag | Value | How it was established |
|---|---|---|
| `structuredEvents` | **true** | **documented**: `--json` "Print events to stdout as JSONL" (`exec --help`, 0.163.0) and the eight `ThreadEvent` variants in `exec_events.rs` at `rust-v0.163.0` |
| `approvals` | **false** | **documented**: non-interactive mode; `--approve-for-me` is an automatic reviewer; the JSONL schema has no approval event (§6) |
| `cancellation` | **true** | **documented-absent + observed**: no in-run cancel is documented, so cancellation is process termination; the bridge stops with `SIGTERM`, then `SIGKILL` after 2 s. `graceful: false` always |
| `resume` | **true** | **documented**: `codex exec resume [SESSION_ID]` in the docs and in `resume --help`, addressed by the `thread_id` the schema says "can be used to resume the thread later" |
| `hooks` | **false** | **documented-absent for this adapter**: Codex has a hooks feature (`resume`/`exec --help` mention `--dangerously-bypass-hook-trust`), but the JSONL stream carries no hook event and the adapter wires none |
| `modelSelection` | **true** | **documented**: `-m, --model <MODEL>` on both `exec` and `exec resume` (`--help`, 0.163.0) |
| `transcriptExport` | **false** | **documented-absent**: `-o/--output-last-message` writes the *last message* to a file, not a transcript, and no `exec` flag exports one |
| `localOnly` | **true, with a caveat** | the contract's literal: the process runs on this machine. The *model* is hosted unless `--oss`/`--local-provider` is used, so the prompt and the code it carries leave the machine. The contract's `z.literal(true)` cannot express the difference — see §9 |
| `memoryContext` | **false** | nothing in `exec` carries the memory package: the prompt is a positional string and there is no context channel |
| `structuredMemoryProposals` | **false** | no structured output channel for a proposal. `--output-schema` shapes the model's *final message*; it is not a memory-write API and using it as one would be inventing a contract |

`send` refuses both message kinds. There is no mid-run input: the prompt is read once, an approval is
never asked of a client, and `codex queue` / the app-server are different surfaces this adapter does
not speak. Writing a line to stdin would be a delivery nobody reads.

## 9. Not proven here, and what would prove it

**The 2026-11-07 probe observed a real `codex exec` turn, a resume and a stop** (3/3, §11). The
limitations that remain are:

- The event shapes are **now observed** for one turn; the sample in §2 is still the provider's,
  copied, rather than a frame transcribed from the run.
- **The file-change path base is unsettled** (§4). The adapter accepts repo-relative, absolute-inside-
  the-workspace, and `file://` forms; which one the provider actually emits on 0.163.0 is a guess in
  the *permissive* direction only, and a real run should be used to delete the branches that are not
  taken.
- The **sandbox's effect** is documented, not exercised: nothing here shows a Codex run failing to
  write outside `workspaceRoot`.
- The **exit codes** are documented by the schema's semantics, not observed. In particular, whether a
  failing turn exits non-zero *and* emits `turn.failed` is unproven; the adapter is written so either
  fact alone produces `session_error` and no finish.
- The child's environment is `{}` by default, so **nothing is inherited — including `HOME`**. Codex
  resolves saved credentials from `$CODEX_HOME` or `~/.codex`, and the docs' automation path is
  `CODEX_API_KEY`. A live run must declare whichever it needs; `test/codex-live.ts` declares `HOME`,
  `PATH`, `USER`, `CODEX_HOME` and `CODEX_API_KEY` **by name** and drops everything else.

To turn the above from documented into observed, run — deliberately, with credentials, from the
repository root:

```
node --test packages/agent-core/test/codex-live.ts
```

That file is not part of the default suite (`node --test "packages/*/test/**/*.test.ts"` does not
match `codex-live.ts`). It probes the real binary: `detect()`, one small turn, a `resume` addressed by
the stored thread id, and a run stopped mid-flight. It costs one small model call per run. What it
would establish, if it passes: `structuredEvents`, `resume`, `cancellation` and the exit-code rule
observed rather than documented, and it would show which file-change path form 0.163.0 really emits.

## 10. The 2026-11-07 live observation

**Machine:** Windows 11, Node `v24.19.0`, `codex-cli 0.167.0` installed through npm. The installed
binary is not on `PATH` as `codex.exe`; the npm shim is `codex.cmd`, and the real executable lives at
`node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe`.
The resolver now falls back to that platform-package path after the normal `PATH` lookup, so the
product can find the provider without a shell and without `CODEHAVEN_CODEX_EXECUTABLE`.

```
node --test packages/agent-core/test/codex-live.ts
```

**Result: 3/3 pass** — `detect()` read the version, one live turn completed and normalized, a resume
started the stored thread, and stopping a live run terminated it without claiming `graceful`. No
provider text appeared in the normalized events. The probe spends a small model call per run.

**Still not proven:** the sandbox's effect, the exact `file_change` path form on a real edit, and the
`localOnly` meaning. Those remain §4, §9 and §11.

## 11. `localOnly` is still not expressible — the open design question

`agentCapabilitiesSchema.localOnly` is `z.literal(true)`: every provider must claim it. Codex on a
hosted model runs its process locally and sends the prompt — and therefore the repository's code it
read — to that model's provider. If `localOnly` means "the agent process runs on this machine", the
claim holds. If it means "no repository content leaves this machine", it does not. This is the same
contradiction recorded in `opencode-acp.md` §7, and the contract still cannot express it. It is a
design question for CP5.5, not a test result.
