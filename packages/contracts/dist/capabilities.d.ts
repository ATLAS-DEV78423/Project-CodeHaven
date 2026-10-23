import { z } from "zod";
export declare const providerIdSchema: z.ZodEnum<{
    opencode: "opencode";
    codex: "codex";
    "claude-code": "claude-code";
    generic: "generic";
}>;
export declare const agentCapabilitiesSchema: z.ZodObject<{
    structuredEvents: z.ZodBoolean;
    approvals: z.ZodBoolean;
    cancellation: z.ZodBoolean;
    resume: z.ZodBoolean;
    hooks: z.ZodBoolean;
    modelSelection: z.ZodBoolean;
    transcriptExport: z.ZodBoolean;
    localOnly: z.ZodLiteral<true>;
    memoryContext: z.ZodDefault<z.ZodBoolean>;
    structuredMemoryProposals: z.ZodDefault<z.ZodBoolean>;
}, z.core.$strict>;
export declare const agentCapabilityManifestSchema: z.ZodObject<{
    providerId: z.ZodEnum<{
        opencode: "opencode";
        codex: "codex";
        "claude-code": "claude-code";
        generic: "generic";
    }>;
    providerVersion: z.ZodString;
    capabilities: z.ZodObject<{
        structuredEvents: z.ZodBoolean;
        approvals: z.ZodBoolean;
        cancellation: z.ZodBoolean;
        resume: z.ZodBoolean;
        hooks: z.ZodBoolean;
        modelSelection: z.ZodBoolean;
        transcriptExport: z.ZodBoolean;
        localOnly: z.ZodLiteral<true>;
        memoryContext: z.ZodDefault<z.ZodBoolean>;
        structuredMemoryProposals: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strict>;
    detectedAt: z.ZodString;
}, z.core.$strict>;
export declare const agentStateSchema: z.ZodEnum<{
    completed: "completed";
    queued: "queued";
    running: "running";
    "waiting-approval": "waiting-approval";
    blocked: "blocked";
    failed: "failed";
}>;
export declare const agentEventSchema: z.ZodObject<{
    type: z.ZodEnum<{
        session_started: "session_started";
        status_changed: "status_changed";
        progress_summary: "progress_summary";
        approval_waiting: "approval_waiting";
        files_changed: "files_changed";
        session_finished: "session_finished";
        session_error: "session_error";
    }>;
    agentState: z.ZodEnum<{
        completed: "completed";
        queued: "queued";
        running: "running";
        "waiting-approval": "waiting-approval";
        blocked: "blocked";
        failed: "failed";
    }>;
    occurredAt: z.ZodString;
    detail: z.ZodOptional<z.ZodString>;
    changedPaths: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strict>;
export type ProviderId = z.infer<typeof providerIdSchema>;
export type AgentCapabilities = z.infer<typeof agentCapabilitiesSchema>;
export type AgentCapabilityManifest = z.infer<typeof agentCapabilityManifestSchema>;
export type AgentState = z.infer<typeof agentStateSchema>;
export type AgentEvent = z.infer<typeof agentEventSchema>;
//# sourceMappingURL=capabilities.d.ts.map