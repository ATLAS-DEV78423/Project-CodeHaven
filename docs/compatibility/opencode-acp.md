# OpenCode over ACP — what the interface actually offers

**Probed:** 2026-10-26, OpenCode `v2.0.32` on Windows, against
`%APPDATA%/npm/node_modules/@opencode/cli/bin/opencode.exe acp`.
**Why:** CP5.5 must not declare a capability `true` because a roadmap says so. Each row below is
either an observed exchange or it says "not observed".
**How:** a JSON-RPC 2.0 client over the server's stdio, one frame per line. The frames are reproduced
here so the probe can be repeated without the script.

## 1. `initialize` — the agent's own declaration

```json
{"jsonrpc":"2.0","id":1,"method":"initialize",
 "params":{"protocolVersion":1,
           "clientCapabilities":{"fs":{"readTextFile":true,"writeTextFile":true},"terminal":true}}}
```

Answer (`2.0.32`, verbatim except the model list, which is not in this frame):

```json
{"jsonrpc":"2.0","id":1,"result":{
  "protocolVersion":1,
  "agentCapabilities":{
    "loadSession":true,
    "mcpCapabilities":{"http":true,"sse":false},
    "promptCapabilities":{"embeddedContext":true,"image":true},
    "sessionCapabilities":{"additionalDirectories":{},"close":{},"delete":{},"fork":{},"list":{},"resume":{}},
    "_meta":{"opencode/child-session-updates":true}},
  "authMethods":[{"description":"Run `opencode auth login` in the terminal",
                  "name":"Login with opencode","id":"opencode-login"}],
  "agentInfo":{"name":"OpenCode","version":"2.0.32"}}}
```

Two facts worth carrying forward:

- **`authMethods` names only an interactive login.** There is no API-key method in the handshake, so a
  provider's credential lives in `opencode auth login`'s own state — not in the environment. That is
  what makes CP5.4's closed environment allowlist viable: nothing a launch needs to pass is a secret.
- **The binary is not on `PATH` under a bare spawn.** `spawn("opencode", …)` fails with `ENOENT`; the
  npm entry is a shim that execs `@opencode/cli/bin/opencode.exe`. `detect` must resolve the real
  executable, and `process.launch` on Windows cannot start a `.cmd` shim at all.

## 2. `session/new` — a run can start without a login

```json
{"jsonrpc":"2.0","id":2,"method":"session/new",
 "params":{"cwd":"C:/Users/Stanley/Downloads/Project-CodeHaven","mcpServers":[]}}
```

Answer: `{"sessionId":"ses_…","configOptions":[{ "id":"model", "name":"Model", "category":"model",
"type":"select", "currentValue":"opencode/flint-40b-free", "options":[…] }]}`.

`configOptions` is where model selection lives — a select whose `currentValue` is the model in use.
That is `modelSelection: true`, observed rather than inferred.

## 3. `session/prompt` — structured events, and no approval request

Prompt: one text block asking the agent to run `echo codehaven-probe`. Observed
`session/update` notifications, in order, deduplicated by `sessionUpdate` kind:

`available_commands_update`, `agent_thought_chunk`, `tool_call`, `tool_call_update`,
`agent_message_chunk`, `usage_update` — then
`{"stopReason":"end_turn","usage":{…}}`.

**No `session/request_permission` was ever sent.** The `shell` tool call went
`status:"pending"` → `status:"completed"` with `exit: 0`, with no decision asked of the client. On this
configuration OpenCode does not gate a tool call on the client's approval, so **`approvals` is
`false`** for this provider until a permission configuration is found that makes it ask.

`agent_thought_chunk` carries the model's reasoning text verbatim. It is a provider transcript in
everything but name: the adapter must not map it to any normalized event, and nothing may forward it.

## 4. `session/load` — resume, across processes

A second process, given the first process's `sessionId`, was sent `session/load`. It answered with
`configOptions` and **replayed the whole earlier session** as `session/update` notifications
(`user_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`,
`agent_message_chunk`), including the tool result from the run that had already finished.

`resume: true`, exercised rather than taken from `loadSession: true`.

## 5. The manifest flags, one by one

| Flag | Value | Basis |
|---|---|---|
| `structuredEvents` | **true** | six `session/update` kinds observed, plus a typed `tool_call` with `locations`/`rawInput` |
| `resume` | **true** | `session/load` replayed a prior session in a new process |
| `modelSelection` | **true** | `configOptions` carries a `model` select with a `currentValue` |
| `approvals` | **false** | a tool call ran with no `session/request_permission`; nothing was asked |
| `cancellation` | **unproven** | `session/cancel` exists in ACP; not exercised, so not claimed |
| `hooks` | **false** | no hook surface appears in the handshake |
| `transcriptExport` | **false** | no export method; `session/load` replays, it does not export |
| `localOnly` | **true, with a caveat** | the agent process is local; the model is remote (the select lists hosted models), so a prompt leaves this machine. See §6 |
| `memoryContext` | **false** | nothing in ACP carries the memory package |
| `structuredMemoryProposals` | **false** | — |

## 6. What this does not prove, and one thing it contradicts

- **`cancellation` and disconnect recovery are unexercised.** ACP defines `session/cancel`; whether a
  run survives a lost connection and reattaches is the CP5.5 gate, and nothing here tested it.
- **One configuration, one tool.** A permission request may be reachable by configuration; this probe
  says what the default does, not what every configuration can do.
- **`localOnly: true` is not obviously honest.** The manifest type is `z.literal(true)` — every
  provider must claim it — but OpenCode with a hosted model sends the prompt, and therefore the
  repository's code, to that model's provider. If `localOnly` means "the agent process runs on this
  machine", the claim holds. If it means "no repository content leaves this machine", it does not, and
  the contract cannot express the difference. That is a design question for CP5.5, not a test result.
