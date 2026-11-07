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
    "browser_activity",
    "session_finished",
    "session_error",
  ]),
  agentState: agentStateSchema,
  occurredAt: isoTimestampSchema,
  // A short status line only; a provider's native transcript text never travels here.
  detail: z.string().max(500).optional(),
  changedPaths: z.array(repoRelativePathSchema).max(200).optional(),
  browserActivity: z.enum(["started", "finished"]).optional(),
});

export type ProviderId = z.infer<typeof providerIdSchema>;
export type AgentCapabilities = z.infer<typeof agentCapabilitiesSchema>;
export type AgentCapabilityManifest = z.infer<typeof agentCapabilityManifestSchema>;
export type AgentState = z.infer<typeof agentStateSchema>;
export type AgentEvent = z.infer<typeof agentEventSchema>;
