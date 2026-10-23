import { z } from "zod";
export declare const workspaceRoleSchema: z.ZodEnum<{
    owner: "owner";
    editor: "editor";
    commenter: "commenter";
    viewer: "viewer";
}>;
export declare const sessionLifecycleSchema: z.ZodEnum<{
    draft: "draft";
    active: "active";
    review: "review";
    completed: "completed";
    archived: "archived";
}>;
export declare const isoTimestampSchema: z.ZodString;
export declare const indexHitSchema: z.ZodObject<{
    id: z.ZodString;
    path: z.ZodString;
    startLine: z.ZodNumber;
    endLine: z.ZodNumber;
    contentHash: z.ZodString;
    reason: z.ZodEnum<{
        symbol: "symbol";
        exact_path: "exact_path";
        name_match: "name_match";
        fts: "fts";
        recent_session: "recent_session";
    }>;
    excerpt: z.ZodString;
}, z.core.$strict>;
export declare const contextManifestSchema: z.ZodObject<{
    entries: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        startLine: z.ZodNumber;
        endLine: z.ZodNumber;
        contentHash: z.ZodString;
        category: z.ZodEnum<{
            prompt: "prompt";
            instruction: "instruction";
            memory: "memory";
            index_hit: "index_hit";
            plan: "plan";
        }>;
        reason: z.ZodString;
        memoryIds: z.ZodArray<z.ZodString>;
    }, z.core.$strict>>;
    approxBytes: z.ZodNumber;
}, z.core.$strict>;
export declare const snapshotMetadataSchema: z.ZodObject<{
    snapshotId: z.core.$ZodBranded<z.ZodString, "SnapshotId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
    baseCommit: z.ZodString;
    commit: z.ZodString;
    tree: z.ZodString;
    ref: z.ZodString;
    authorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    deviceId: z.core.$ZodBranded<z.ZodString, "DeviceId", "out">;
    idempotencyKey: z.ZodString;
    createdAt: z.ZodString;
    state: z.ZodEnum<{
        local: "local";
        published: "published";
        reviewed: "reviewed";
        applied: "applied";
        merged: "merged";
        conflicted: "conflicted";
    }>;
}, z.core.$strict>;
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;
export type SessionLifecycle = z.infer<typeof sessionLifecycleSchema>;
export type IndexHit = z.infer<typeof indexHitSchema>;
export type ContextManifest = z.infer<typeof contextManifestSchema>;
export type SnapshotMetadata = z.infer<typeof snapshotMetadataSchema>;
//# sourceMappingURL=schemas.d.ts.map