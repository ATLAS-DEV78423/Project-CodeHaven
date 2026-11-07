import type {
  AgentCapabilities,
  AgentCapabilityManifest,
  AgentEvent,
  AgentState,
  LaneId,
  ProviderId,
} from "@codehaven/contracts";

/**
 * The common interface every local agent provider implements — CP5.1.
 *
 * WHY THIS IS A PACKAGE AND NOT AN ADAPTER API
 *
 * An adapter wraps a provider's own protocol, and the protocols differ: one
 * offers a server with structured events, one a CLI whose only structured
 * signal is its exit code. A common interface cannot make them equivalent, and
 * an interface that pretended to would turn "this provider cannot approve"
 * into "approval silently does nothing". So the interface is deliberately thin
 * — six methods — and the honesty lives in the capability manifest beside it:
 * a provider declares what it can do, and the contract refuses what it
 * declared it cannot. `docs/superpowers/plans/2026-10-25-cp5-agent-adapter-contract.md`
 * records the decisions; the fake provider in `fake-provider.ts` is the first
 * implementation and the conformance fixture.
 *
 * WHAT THE ADAPTER IS TOLD, AND WHAT IT IS NEVER TOLD
 *
 * `start` takes rendered instructions, never an agent-start package. The
 * package carries the manifest — paths, ranges, hashes — and ADR-0006 says the
 * agent is told memory only. If `start` took the package, an adapter could put
 * the manifest into the prompt and this contract would permit it; taking the
 * instructions forces the caller to have chosen the reviewed channel.
 */

/** What a detection says about this machine. */
export type AgentDetection = {
  /** Whether the provider can be run here at all. */
  readonly available: boolean;
  /** The provider's version, when it reports one. */
  readonly version?: string;
};

/**
 * One run of an agent in one lane.
 *
 * A handle rather than a bare string so `events` cannot be asked for a run that
 * was never started. It carries no provider detail: the run id is the adapter's
 * own, and nothing outside the adapter needs to know what a provider calls it.
 */
export type AgentRun = {
  readonly runId: string;
};

/**
 * Why an adapter refused an operation.
 *
 * A code, never a sentence: the caller decides what to say, and a provider's
 * native error text never travels through a common contract.
 */
export type AgentRefusalReason =
  /** The provider is not installed, or cannot run on this machine. */
  | "not_available"
  /** The manifest says the provider cannot do this, and the contract refuses to pretend. */
  | "unsupported_capability"
  /** The run handle does not belong to this adapter. */
  | "unknown_run"
  /** The run already reached a terminal state. */
  | "already_finished"
  /** The input cannot be honoured — a fixture that asks for what its own manifest denies. */
  | "invalid_input";

/** What an operation produced, or why it was refused. */
export type AgentOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: AgentRefusalReason };

/**
 * The characters a server name may contain.
 *
 * A provider turns the name into a configuration key — Codex into
 * `mcp_servers.<name>.command`, for one — so a name with a dot or a quote in it
 * would address a different configuration than the one that was asked for.
 */
export const MCP_SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * True when every server name can be used as a configuration key.
 *
 * One rule for every provider: a name Codex would refuse as a configuration
 * path must not be accepted by another provider, or the same input would work
 * with one provider and fail with another.
 */
export const mcpServerNamesAreValid = (
  servers: readonly AgentMcpServer[] | undefined,
): boolean => (servers ?? []).every((server) => MCP_SERVER_NAME_PATTERN.test(server.name));

/**
 * One MCP server a provider is asked to start for a run.
 *
 * A provider spawns the server itself — MCP is a stdio protocol, so the
 * program is a command and its arguments, and the only thing that travels is
 * a path. The lane capability that server needs is NOT here: it lives in a
 * per-run file whose path the arguments name, because a token in an argument
 * is a token in a process listing (Ruling 6, AGENTS.md §5.3).
 */
export type AgentMcpServer = {
  /** The name the provider shows. One server is named `codehaven`. */
  readonly name: string;
  /** The executable, e.g. `node`. */
  readonly command: string;
  /** The arguments, e.g. `["<abs>/server.js", "--config", "<abs>/config.json"]`. */
  readonly args: readonly string[];
};

/** What a run is started with. */
export type AgentStartInput = {
  /** The lane the run belongs to. The server's lane id, not a provider's thread id. */
  readonly laneId: LaneId;
  /** Where the agent works. The lane's worktree, once CP6 exists; the checkout until then. */
  readonly workspaceRoot: string;
  /** What the agent is told. Memory only — never the context manifest (ADR-0006). */
  readonly instructions: string;
  /** A model, when the provider declares `modelSelection`. */
  readonly model?: string;
  /** Continue an earlier run, when the provider declares `resume`. */
  readonly resume?: { readonly fromRunId: string };
  /**
   * MCP servers the provider is asked to start for this run.
   *
   * Optional, and there is no capability flag for it (Ruling 11): an adapter
   * that cannot honour this input refuses the whole start with
   * `unsupported_capability` — the vocabulary the contract already has — and
   * never drops the input and carries on.
   */
  readonly mcpServers?: readonly AgentMcpServer[];
};

/** One inbound message to a running agent. */
export type AgentMessage =
  /** An instruction, typed by the person or sent by the shell. */
  | { readonly kind: "text"; readonly text: string }
  /** A decision on an `approval_waiting` event, when the provider declares `approvals`. */
  | {
      readonly kind: "approval";
      readonly approvalId: string;
      readonly decision: "approve" | "deny";
    };

export type AgentSendInput = {
  readonly run: AgentRun;
  readonly message: AgentMessage;
};

export type AgentStopInput = {
  readonly run: AgentRun;
};

/** What stopping a run produced. */
export type AgentStopResult = {
  readonly runId: string;
  /** The state the run ended in. */
  readonly state: AgentState;
  /**
   * Whether the provider cancelled the run itself (`cancellation: true`) or the
   * adapter terminated it. A cancelled run is cancelled either way; the flag is
   * how the surface tells "it agreed" from "it was killed".
   */
  readonly graceful: boolean;
};

/**
 * The frozen interface — CP5.1.
 *
 * Nothing else is added to it for a provider's convenience: a provider-specific
 * control that cannot be expressed here is either a capability the manifest
 * declares or a thing the surface must show as unavailable.
 */
export type AgentAdapter = {
  readonly providerId: ProviderId;
  /** Whether the provider can run here, and at what version. */
  detect(): Promise<AgentDetection>;
  /** What this provider can do, as a manifest with a detection timestamp. */
  capabilities(): Promise<AgentCapabilityManifest>;
  start(input: AgentStartInput): Promise<AgentOutcome<AgentRun>>;
  send(input: AgentSendInput): Promise<AgentOutcome<void>>;
  stop(input: AgentStopInput): Promise<AgentOutcome<AgentStopResult>>;
  /**
   * The run's normalized events, in the order the provider produced them.
   *
   * The stream never throws: a provider failure ends it with
   * `session_finished(failed)`, and a crash ends it after `session_error`
   * WITHOUT a finish — "it finished" and "it died" must stay different facts.
   * A run handle this adapter never issued is a programming error, and throws.
   */
  events(run: AgentRun): AsyncIterable<AgentEvent>;
};

/**
 * The capability each optional input needs.
 *
 * The contract refuses an input whose capability the manifest denies; it never
 * drops the input and continues. That refusal is the whole point of the
 * manifest, and the fake provider's tests prove it flag by flag.
 */
export const REQUIRED_CAPABILITY = {
  model: "modelSelection",
  resume: "resume",
  approval: "approvals",
} as const satisfies Record<"model" | "resume" | "approval", keyof AgentCapabilities>;

/**
 * The event types a provider may emit when it does not declare structured
 * events.
 *
 * `structuredEvents: false` means the provider's output is a process and an
 * exit code: it can say that it started, ended or failed, and it cannot say
 * what it did in between. An adapter for such a provider that emitted
 * `progress_summary` would be inventing a fact.
 */
export const COARSE_EVENT_TYPES = ["session_started", "session_finished", "session_error"] as const;

/** True when an event type is allowed under the given capabilities. */
export const eventAllowedBy = (
  capabilities: AgentCapabilities,
  type: AgentEvent["type"],
): boolean =>
  capabilities.structuredEvents ||
  (COARSE_EVENT_TYPES as readonly AgentEvent["type"][]).includes(type);
