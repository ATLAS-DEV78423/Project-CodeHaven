import { z } from "zod";
import { repoRelativePathSchema } from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

export const providerIdSchema = z.enum(["opencode", "codex", "claude-code", "generic"]);

export const agentCapabilitiesSchema = z.strictObject({
  structuredEvents: z.boolean(),
  approvals: z.boolean(),
  cancellation: z.boolean(),
  resume: z.boolean(),
  hooks: z.boolean(),
  modelSelection: z.boolean(),
  transcriptExport: z.boolean(),
  localOnly: z.literal(true),
  // Defaulted so a manifest written before the memory fabric still parses.
  memoryContext: z.boolean().default(false),
  structuredMemoryProposals: z.boolean().default(false),
});

export const agentCapabilityManifestSchema = z.strictObject({
  providerId: providerIdSchema,
  providerVersion: z.string().min(1).max(64),
  capabilities: agentCapabilitiesSchema,
  detectedAt: isoTimestampSchema,
});

/**
 * The normalized agent states.
 *
 * `cancelled` is a terminal state of its own, added with the adapter contract
 * (CP5.1): a run a person stopped is not a run that failed, and mapping one to
 * the other would make the lane surface report a failure that never happened.
 * The value is additive — no database column holds it, and nothing switches
 * exhaustively on this enum — so a consumer that does not know it treats it as
 * "not running", which is what it is.
 */
export const agentStateSchema = z.enum([
  "queued",
  "running",
  "waiting-approval",
  "blocked",
  "completed",
  "failed",
  "cancelled",
]);

export const agentEventSchema = z.strictObject({
  type: z.enum([
    "session_started",
    "status_changed",
    "progress_summary",
    "approval_waiting",
    "files_changed",
    "session_finished",
    "session_error",
  ]),
  agentState: agentStateSchema,
  occurredAt: isoTimestampSchema,
  // A short status line only; a provider's native transcript text never travels here.
  detail: z.string().max(500).optional(),
  changedPaths: z.array(repoRelativePathSchema).max(200).optional(),
});

/**
 * What a detection says about this machine.
 *
 * The shape lives here, beside the capability manifest it is reported with,
 * because it crosses a process boundary: the adapter answers it in the bridge
 * and the surface reads it through the bridge protocol.
 */
export const agentDetectionSchema = z.strictObject({
  available: z.boolean(),
  /** Absent until a handshake reports one; a path is never a version. */
  version: z.string().min(1).max(64).optional(),
});

/** The most characters one text message may carry: one bridge frame. */
export const AGENT_MESSAGE_MAX_TEXT = 65_536;

/**
 * One inbound message to a running agent.
 *
 * A decision is one of two literals, not prose: the adapter maps it to whatever
 * its provider calls approval, and a sentence would have to be parsed again.
 */
export const agentMessageSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), text: z.string().min(1).max(AGENT_MESSAGE_MAX_TEXT) }),
  z.strictObject({
    kind: z.literal("approval"),
    approvalId: z.string().min(1).max(64),
    decision: z.enum(["approve", "deny"]),
  }),
]);

export type ProviderId = z.infer<typeof providerIdSchema>;
export type AgentCapabilities = z.infer<typeof agentCapabilitiesSchema>;
export type AgentCapabilityManifest = z.infer<typeof agentCapabilityManifestSchema>;
export type AgentDetection = z.infer<typeof agentDetectionSchema>;
export type AgentMessage = z.infer<typeof agentMessageSchema>;
export type AgentState = z.infer<typeof agentStateSchema>;
export type AgentEvent = z.infer<typeof agentEventSchema>;
