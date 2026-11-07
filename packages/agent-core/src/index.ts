/**
 * `@codehaven/agent-core` — the common agent-adapter contract and its fake.
 *
 * The contract is six methods and a capability manifest; the fake is a scripted
 * provider that makes the ten roadmap scenarios repeatable. Nothing here starts
 * a process: launching is the bridge's job (CP5.4). Three real adapters are
 * exported beside the fake — OpenCode (CP5.5, ACP), Codex and Claude Code
 * (CP5.6, line-delimited JSON) — and each declares only what its documented
 * interface was shown to offer.
 */

export {
  type AcpClient,
  type AcpNotification,
  createAcpClient,
} from "./acp.ts";
export {
  type AgentAdapter,
  type AgentDetection,
  type AgentMcpServer,
  type AgentMessage,
  type AgentOutcome,
  type AgentRefusalReason,
  type AgentRun,
  type AgentSendInput,
  type AgentStartInput,
  type AgentStopInput,
  type AgentStopResult,
  COARSE_EVENT_TYPES,
  eventAllowedBy,
  MCP_SERVER_NAME_PATTERN,
  mcpServerNamesAreValid,
  REQUIRED_CAPABILITY,
} from "./adapter.ts";
export {
  type BrowserActivityTracker,
  createBrowserActivityTracker,
  isBrowserActivitySignal,
} from "./browser-activity.ts";
export { createClaudeAdapter, resolveClaudeExecutable } from "./claude.ts";
export { createCodexAdapter, resolveCodexExecutable } from "./codex.ts";
export {
  createFakeAdapter,
  type FakeControl,
  type FakeProvider,
  type FakeScript,
  type FakeStep,
  fakeScripts,
} from "./fake-provider.ts";
export { jsonLines, MAX_NDJSON_LINE, NdjsonError } from "./ndjson.ts";
export { createOpenCodeAdapter, resolveOpenCodeExecutable } from "./opencode.ts";
export type { AgentProcess, AgentProcessLaunch, AgentProcessPort } from "./process.ts";
