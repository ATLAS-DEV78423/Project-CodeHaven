import { z } from "zod";
export declare const uuidSchema: z.ZodString;
export declare const userIdSchema: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
export declare const deviceIdSchema: z.core.$ZodBranded<z.ZodString, "DeviceId", "out">;
export declare const workspaceIdSchema: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
export declare const sessionIdSchema: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
export declare const laneIdSchema: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
export declare const planStepIdSchema: z.core.$ZodBranded<z.ZodString, "PlanStepId", "out">;
export declare const eventIdSchema: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
export declare const snapshotIdSchema: z.core.$ZodBranded<z.ZodString, "SnapshotId", "out">;
export declare const agentIdSchema: z.core.$ZodBranded<z.ZodString, "AgentId", "out">;
export declare const systemActorIdSchema: z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">;
export type UserId = z.infer<typeof userIdSchema>;
export type DeviceId = z.infer<typeof deviceIdSchema>;
export type WorkspaceId = z.infer<typeof workspaceIdSchema>;
export type SessionId = z.infer<typeof sessionIdSchema>;
export type LaneId = z.infer<typeof laneIdSchema>;
export type PlanStepId = z.infer<typeof planStepIdSchema>;
export type EventId = z.infer<typeof eventIdSchema>;
export type SnapshotId = z.infer<typeof snapshotIdSchema>;
export type AgentId = z.infer<typeof agentIdSchema>;
export type SystemActorId = z.infer<typeof systemActorIdSchema>;
/**
 * Whether a value carries a control character.
 *
 * Shared by every schema that accepts free text: a control character in a
 * path, a name, or a symbol is how a terminal escape or a NUL rides along.
 */
export declare const hasControlCharacter: (value: string) => boolean;
export declare const repoRelativePathSchema: z.ZodString;
export declare const workspaceIdentitySchema: z.ZodObject<{
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    repositoryRoot: z.ZodString;
}, z.core.$strict>;
//# sourceMappingURL=ids.d.ts.map