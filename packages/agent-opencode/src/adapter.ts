/// <reference types="node" />

import type { AgentAdapter, AgentDetection, AgentLaunch } from "@codehaven/agent-core";
import type { AgentCapabilities, AgentCapabilityManifest } from "@codehaven/contracts";
import { type DetectOptions, detectOpenCode } from "./detect.ts";

/**
 * OpenCode, behind the frozen adapter contract — CP5.5.
 *
 * The manifest below is the adapter's claim about itself, and it is derived from
 * what `docs/compatibility/opencode-acp.md` observed in a real probe, not from
 * the provider's documentation. A flag flips to `true` only in the task whose
 * test proves the behaviour, because a manifest that overstates is how a surface
 * comes to offer an approval the provider never asks for.
 */

export type OpenCodeAdapterOptions = {
  /** How a process is started. Injected: this package never spawns one itself. */
  readonly launch: AgentLaunch;
  /** Where to look for the binary, so detection is testable off a real machine. */
  readonly detect?: DetectOptions;
  /** The clock, so a manifest's timestamp is deterministic in a test. */
  readonly now?: () => Date;
};

/**
 * What this adapter can do, and the evidence for each flag.
 *
 * - `structuredEvents` — six `session/update` kinds were observed, with a typed
 *   `tool_call` carrying `locations` and `rawInput`.
 * - `modelSelection` — the handshake's `configOptions` carries a `model` select.
 * - `approvals: false` — a `shell` tool ran with no `session/request_permission`.
 *   Nothing was asked, so nothing may be offered.
 * - `cancellation: false` — `session/cancel` exists in ACP and was never
 *   exercised. Task 8 flips this with a test that cancels a live run.
 * - `resume: false` — `session/load` replayed a session across processes, so the
 *   behaviour exists, but the flag is the adapter's promise and Task 7 makes it
 *   one.
 * - `hooks`, `transcriptExport` — no surface for either appeared.
 * - `memoryContext`, `structuredMemoryProposals` — nothing in ACP carries the
 *   memory package, so the adapter cannot accept one.
 */
const CAPABILITIES: AgentCapabilities = {
  structuredEvents: true,
  approvals: false,
  cancellation: false,
  resume: false,
  hooks: false,
  modelSelection: true,
  transcriptExport: false,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
};

/** What the version is until a handshake reports one: a path is never a version. */
const NO_VERSION = "not-detected";

const notImplemented = (what: string): never => {
  throw new Error(`${what} is not implemented`);
};

export const createOpenCodeAdapter = (options: OpenCodeAdapterOptions): AgentAdapter => {
  const now = options.now ?? (() => new Date());
  const detect = async (): Promise<AgentDetection> => detectOpenCode(options.detect);

  return {
    providerId: "opencode",

    detect,

    capabilities: async (): Promise<AgentCapabilityManifest> => ({
      providerId: "opencode",
      providerVersion: NO_VERSION,
      capabilities: CAPABILITIES,
      detectedAt: now().toISOString(),
    }),

    // Filled by Task 6 (`start`, `events`), Task 7 (`send`) and Task 8 (`stop`).
    // Declared rather than omitted so the shape is the frozen contract now, and
    // so a caller that reaches one of them fails loudly instead of silently.
    start: () => Promise.resolve(notImplemented("start")),
    send: () => Promise.resolve(notImplemented("send")),
    stop: () => Promise.resolve(notImplemented("stop")),
    events: () => notImplemented("events"),
  };
};
