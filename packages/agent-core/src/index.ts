/**
 * `@codehaven/agent-core` — the common agent-adapter contract and its fake.
 *
 * The contract is six methods and a capability manifest; the fake is a scripted
 * provider that makes the ten roadmap scenarios repeatable. Nothing here starts
 * a process: launching is the bridge's job (CP5.4), and a real provider's
 * adapter is CP5.5–5.6.
 */

export {
  type AcpClient,
  type AcpNotification,
  createAcpClient,
} from "./acp.ts";
export {
  type AgentAdapter,
  type AgentDetection,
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
  REQUIRED_CAPABILITY,
} from "./adapter.ts";
export {
  createFakeAdapter,
  type FakeControl,
  type FakeProvider,
  type FakeScript,
  type FakeStep,
  fakeScripts,
} from "./fake-provider.ts";
export { createOpenCodeAdapter, resolveOpenCodeExecutable } from "./opencode.ts";
export type { AgentProcess, AgentProcessLaunch, AgentProcessPort } from "./process.ts";
