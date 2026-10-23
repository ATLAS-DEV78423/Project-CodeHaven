import { z } from "zod";
export declare const COORDINATION_SCHEMA_VERSION: 1;
export declare const coordinationCheckResultSchema: z.ZodEnum<{
    passed: "passed";
    failed: "failed";
    skipped: "skipped";
}>;
export type CoordinationCheckResult = z.infer<typeof coordinationCheckResultSchema>;
export declare const claimIdSchema: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
export declare const handoffIdSchema: z.core.$ZodBranded<z.ZodString, "HandoffId", "out">;
export declare const checkpointIdSchema: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
export declare const coordinationResourceKindSchema: z.ZodEnum<{
    symbol: "symbol";
    check: "check";
    file: "file";
    directory: "directory";
    process: "process";
    port: "port";
    dependency: "dependency";
    config: "config";
    git: "git";
    memory: "memory";
}>;
export declare const coordinationOperationSchema: z.ZodEnum<{
    read: "read";
    write: "write";
    execute: "execute";
    publish: "publish";
    review: "review";
}>;
export declare const coordinationClaimModeSchema: z.ZodEnum<{
    shared: "shared";
    exclusive: "exclusive";
    approval: "approval";
}>;
export declare const coordinationLaneStateSchema: z.ZodEnum<{
    active: "active";
    waiting: "waiting";
    paused: "paused";
    released: "released";
    completed: "completed";
}>;
export declare const coordinationClaimStateSchema: z.ZodEnum<{
    waiting: "waiting";
    paused: "paused";
    released: "released";
    requested: "requested";
    granted: "granted";
    transferred: "transferred";
}>;
export declare const coordinationCheckpointDecisionSchema: z.ZodEnum<{
    transferred: "transferred";
    accepted: "accepted";
    rejected: "rejected";
    unresolved: "unresolved";
}>;
export declare const coordinationEventTypeSchema: z.ZodEnum<{
    "intent.published": "intent.published";
    "claim.requested": "claim.requested";
    "claim.granted": "claim.granted";
    "claim.waiting": "claim.waiting";
    "claim.approved": "claim.approved";
    "claim.paused": "claim.paused";
    "claim.released": "claim.released";
    "claim.transferred": "claim.transferred";
    "claim.replacement-granted": "claim.replacement-granted";
    "handoff.published": "handoff.published";
    "lane.paused": "lane.paused";
    "checkpoint.decided": "checkpoint.decided";
    "memory.intent.published": "memory.intent.published";
    "memory.claim.requested": "memory.claim.requested";
    "memory.claim.approved": "memory.claim.approved";
    "memory.checkpoint.decided": "memory.checkpoint.decided";
}>;
export declare const coordinationCheckpointStateSchema: z.ZodEnum<{
    transferred: "transferred";
    accepted: "accepted";
    rejected: "rejected";
    unresolved: "unresolved";
    incomplete: "incomplete";
}>;
export type CanonicalResourceKey = string;
export declare const parseCanonicalResourceKey: (value: string) => {
    kind: CoordinationResourceKind;
    key: string;
} | undefined;
export declare const canonicalResourceKeySchema: z.ZodString;
export declare const formatCanonicalResourceKey: (resource: {
    kind: CoordinationResourceKind;
    key: string;
}) => CanonicalResourceKey;
declare const coordinationCheckSchema: z.ZodObject<{
    checkId: z.ZodString;
    result: z.ZodEnum<{
        passed: "passed";
        failed: "failed";
        skipped: "skipped";
    }>;
}, z.core.$strict>;
export declare const coordinationResourceSchema: z.ZodObject<{
    kind: z.ZodEnum<{
        symbol: "symbol";
        check: "check";
        file: "file";
        directory: "directory";
        process: "process";
        port: "port";
        dependency: "dependency";
        config: "config";
        git: "git";
        memory: "memory";
    }>;
    key: z.ZodString;
    operation: z.ZodEnum<{
        read: "read";
        write: "write";
        execute: "execute";
        publish: "publish";
        review: "review";
    }>;
    mode: z.ZodEnum<{
        shared: "shared";
        exclusive: "exclusive";
        approval: "approval";
    }>;
}, z.core.$strict>;
/**
 * A published intent.
 *
 * `goal` is the one caller-attested free-text channel in the coordination
 * record: it is the bounded summary a lane deliberately shares with the
 * session. Every other text-shaped field is either a code or a canonical
 * resource key, so nothing else can carry a prompt or a secret.
 */
export declare const coordinationIntentSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    intentId: any;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    providerId: z.ZodEnum<{
        opencode: "opencode";
        codex: "codex";
        "claude-code": "claude-code";
        generic: "generic";
    }>;
    goal: z.ZodString;
    resources: z.ZodArray<z.ZodObject<{
        kind: z.ZodEnum<{
            symbol: "symbol";
            check: "check";
            file: "file";
            directory: "directory";
            process: "process";
            port: "port";
            dependency: "dependency";
            config: "config";
            git: "git";
            memory: "memory";
        }>;
        key: z.ZodString;
        operation: z.ZodEnum<{
            read: "read";
            write: "write";
            execute: "execute";
            publish: "publish";
            review: "review";
        }>;
        mode: z.ZodEnum<{
            shared: "shared";
            exclusive: "exclusive";
            approval: "approval";
        }>;
    }, z.core.$strict>>;
    expectedChecks: z.ZodArray<z.ZodString>;
    createdAt: z.ZodString;
}, z.core.$strict>;
export declare const coordinationClaimSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
    intentId: any;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    resource: z.ZodObject<{
        kind: z.ZodEnum<{
            symbol: "symbol";
            check: "check";
            file: "file";
            directory: "directory";
            process: "process";
            port: "port";
            dependency: "dependency";
            config: "config";
            git: "git";
            memory: "memory";
        }>;
        key: z.ZodString;
        operation: z.ZodEnum<{
            read: "read";
            write: "write";
            execute: "execute";
            publish: "publish";
            review: "review";
        }>;
        mode: z.ZodEnum<{
            shared: "shared";
            exclusive: "exclusive";
            approval: "approval";
        }>;
    }, z.core.$strict>;
    state: z.ZodEnum<{
        waiting: "waiting";
        paused: "paused";
        released: "released";
        requested: "requested";
        granted: "granted";
        transferred: "transferred";
    }>;
    requestedAt: z.ZodString;
    updatedAt: z.ZodString;
}, z.core.$strict>;
export declare const coordinationHandoffSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    handoffId: z.core.$ZodBranded<z.ZodString, "HandoffId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    claimIds: z.ZodArray<z.core.$ZodBranded<z.ZodString, "ClaimId", "out">>;
    resourceKeys: z.ZodArray<z.ZodString>;
    decisionCodes: z.ZodArray<z.ZodString>;
    checks: z.ZodArray<z.ZodObject<{
        checkId: z.ZodString;
        result: z.ZodEnum<{
            passed: "passed";
            failed: "failed";
            skipped: "skipped";
        }>;
    }, z.core.$strict>>;
    unresolvedCodes: z.ZodArray<z.ZodString>;
    createdAt: z.ZodString;
}, z.core.$strict>;
export declare const coordinationDecisionSchema: z.ZodObject<{
    decidedAt: z.ZodString;
    decision: z.ZodEnum<{
        transferred: "transferred";
        accepted: "accepted";
        rejected: "rejected";
        unresolved: "unresolved";
    }>;
    inspectedKeys: z.ZodArray<z.ZodString>;
    checks: z.ZodArray<z.ZodObject<{
        checkId: z.ZodString;
        result: z.ZodEnum<{
            passed: "passed";
            failed: "failed";
            skipped: "skipped";
        }>;
    }, z.core.$strict>>;
    replacementLaneId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "LaneId", "out">>;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    checkpointId: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
}, z.core.$strict>;
export declare const coordinationCheckpointSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    checkpointId: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
    resourceKeys: z.ZodArray<z.ZodString>;
    state: z.ZodEnum<{
        transferred: "transferred";
        accepted: "accepted";
        rejected: "rejected";
        unresolved: "unresolved";
        incomplete: "incomplete";
    }>;
    reasonCode: z.ZodString;
    recoveryInstruction: z.ZodString;
    anchor: z.ZodOptional<z.ZodObject<{
        path: z.ZodString;
        line: z.ZodNumber;
    }, z.core.$strict>>;
    createdAt: z.ZodString;
    decision: z.ZodOptional<z.ZodObject<{
        decidedAt: z.ZodString;
        decision: z.ZodEnum<{
            transferred: "transferred";
            accepted: "accepted";
            rejected: "rejected";
            unresolved: "unresolved";
        }>;
        inspectedKeys: z.ZodArray<z.ZodString>;
        checks: z.ZodArray<z.ZodObject<{
            checkId: z.ZodString;
            result: z.ZodEnum<{
                passed: "passed";
                failed: "failed";
                skipped: "skipped";
            }>;
        }, z.core.$strict>>;
        replacementLaneId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "LaneId", "out">>;
        actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
        checkpointId: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const coordinationEventSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    type: z.ZodLiteral<"intent.published">;
    payload: z.ZodObject<{
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resources: z.ZodArray<z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                check: "check";
                file: "file";
                directory: "directory";
                process: "process";
                port: "port";
                dependency: "dependency";
                config: "config";
                git: "git";
                memory: "memory";
            }>;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strict>>;
        resourceKeys: z.ZodArray<z.ZodString>;
        providerId: z.ZodEnum<{
            opencode: "opencode";
            codex: "codex";
            "claude-code": "claude-code";
            generic: "generic";
        }>;
        expectedChecks: z.ZodArray<z.ZodString>;
        createdAt: z.ZodString;
        goal: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"claim.requested">;
    payload: z.ZodObject<{
        state: z.ZodLiteral<"requested">;
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                check: "check";
                file: "file";
                directory: "directory";
                process: "process";
                port: "port";
                dependency: "dependency";
                config: "config";
                git: "git";
                memory: "memory";
            }>;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strict>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"claim.granted">;
    payload: z.ZodObject<{
        state: z.ZodLiteral<"granted">;
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                check: "check";
                file: "file";
                directory: "directory";
                process: "process";
                port: "port";
                dependency: "dependency";
                config: "config";
                git: "git";
                memory: "memory";
            }>;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strict>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"claim.waiting">;
    payload: z.ZodObject<{
        state: z.ZodLiteral<"waiting">;
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                check: "check";
                file: "file";
                directory: "directory";
                process: "process";
                port: "port";
                dependency: "dependency";
                config: "config";
                git: "git";
                memory: "memory";
            }>;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strict>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"claim.approved">;
    payload: z.ZodObject<{
        state: z.ZodLiteral<"approved">;
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                check: "check";
                file: "file";
                directory: "directory";
                process: "process";
                port: "port";
                dependency: "dependency";
                config: "config";
                git: "git";
                memory: "memory";
            }>;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strict>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"claim.paused">;
    payload: z.ZodObject<{
        state: z.ZodLiteral<"paused">;
        checkpointId: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                check: "check";
                file: "file";
                directory: "directory";
                process: "process";
                port: "port";
                dependency: "dependency";
                config: "config";
                git: "git";
                memory: "memory";
            }>;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strict>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"claim.released">;
    payload: z.ZodObject<{
        state: z.ZodLiteral<"released">;
        handoffId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "HandoffId", "out">>;
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                check: "check";
                file: "file";
                directory: "directory";
                process: "process";
                port: "port";
                dependency: "dependency";
                config: "config";
                git: "git";
                memory: "memory";
            }>;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strict>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"claim.transferred">;
    payload: z.ZodObject<{
        state: z.ZodLiteral<"transferred">;
        checkpointId: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                check: "check";
                file: "file";
                directory: "directory";
                process: "process";
                port: "port";
                dependency: "dependency";
                config: "config";
                git: "git";
                memory: "memory";
            }>;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strict>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"claim.replacement-granted">;
    payload: z.ZodObject<{
        state: z.ZodLiteral<"granted">;
        checkpointId: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
        sourceClaimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                check: "check";
                file: "file";
                directory: "directory";
                process: "process";
                port: "port";
                dependency: "dependency";
                config: "config";
                git: "git";
                memory: "memory";
            }>;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strict>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"lane.paused">;
    payload: z.ZodObject<{
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        checkpointId: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
        resourceKeys: z.ZodArray<z.ZodString>;
        reasonCode: z.ZodString;
        recoveryInstruction: z.ZodString;
        anchor: z.ZodOptional<z.ZodObject<{
            path: z.ZodString;
            line: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"checkpoint.decided">;
    payload: z.ZodObject<{
        decidedAt: z.ZodOptional<z.ZodString>;
        decision: z.ZodEnum<{
            transferred: "transferred";
            accepted: "accepted";
            rejected: "rejected";
            unresolved: "unresolved";
        }>;
        inspectedKeys: z.ZodArray<z.ZodString>;
        checks: z.ZodArray<z.ZodObject<{
            checkId: z.ZodString;
            result: z.ZodEnum<{
                passed: "passed";
                failed: "failed";
                skipped: "skipped";
            }>;
        }, z.core.$strict>>;
        replacementLaneId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "LaneId", "out">>;
        checkpointId: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.intent.published">;
    payload: z.ZodObject<{
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resources: z.ZodArray<z.ZodObject<{
            kind: z.ZodLiteral<"memory">;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strip>>;
        resourceKeys: z.ZodArray<z.ZodString>;
        providerId: z.ZodEnum<{
            opencode: "opencode";
            codex: "codex";
            "claude-code": "claude-code";
            generic: "generic";
        }>;
        expectedChecks: z.ZodArray<z.ZodString>;
        createdAt: z.ZodString;
        goal: z.ZodString;
        memoryItems: z.ZodArray<z.ZodObject<{
            memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
            scope: z.ZodEnum<{
                agent_private: "agent_private";
                user_private: "user_private";
                session_shared: "session_shared";
                workspace_shared: "workspace_shared";
                portable_user: "portable_user";
            }>;
            kind: z.ZodEnum<{
                decision: "decision";
                fact: "fact";
                constraint: "constraint";
                preference: "preference";
                handoff: "handoff";
                lesson: "lesson";
                episode: "episode";
            }>;
            statement: z.ZodString;
            status: z.ZodEnum<{
                rejected: "rejected";
                approved: "approved";
                proposed: "proposed";
                possibly_stale: "possibly_stale";
                stale: "stale";
                refreshed: "refreshed";
                superseded: "superseded";
                archived: "archived";
            }>;
        }, z.core.$strip>>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.claim.requested">;
    payload: z.ZodObject<{
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodLiteral<"memory">;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strip>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        memoryKind: z.ZodEnum<{
            decision: "decision";
            fact: "fact";
            constraint: "constraint";
            preference: "preference";
            handoff: "handoff";
            lesson: "lesson";
            episode: "episode";
        }>;
        memoryScope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
        }>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.claim.approved">;
    payload: z.ZodObject<{
        claimId: z.core.$ZodBranded<z.ZodString, "ClaimId", "out">;
        intentId: any;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKey: z.ZodString;
        resource: z.ZodObject<{
            kind: z.ZodLiteral<"memory">;
            key: z.ZodString;
            operation: z.ZodEnum<{
                read: "read";
                write: "write";
                execute: "execute";
                publish: "publish";
                review: "review";
            }>;
            mode: z.ZodEnum<{
                shared: "shared";
                exclusive: "exclusive";
                approval: "approval";
            }>;
        }, z.core.$strip>;
        requestedAt: z.ZodString;
        updatedAt: z.ZodString;
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        memoryKind: z.ZodEnum<{
            decision: "decision";
            fact: "fact";
            constraint: "constraint";
            preference: "preference";
            handoff: "handoff";
            lesson: "lesson";
            episode: "episode";
        }>;
        memoryScope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
        }>;
        decision: z.ZodLiteral<"approve">;
        decisionAt: z.ZodString;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.checkpoint.decided">;
    payload: z.ZodObject<{
        checkpointId: z.core.$ZodBranded<z.ZodString, "CheckpointId", "out">;
        laneId: z.core.$ZodBranded<z.ZodString, "LaneId", "out">;
        resourceKeys: z.ZodArray<z.ZodString>;
        decision: z.ZodLiteral<"accepted">;
        decisionAt: z.ZodString;
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        memoryKind: z.ZodEnum<{
            decision: "decision";
            fact: "fact";
            constraint: "constraint";
            preference: "preference";
            handoff: "handoff";
            lesson: "lesson";
            episode: "episode";
        }>;
        memoryScope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
        }>;
        decisionCode: z.ZodString;
        checks: z.ZodArray<z.ZodObject<{
            checkId: z.ZodString;
            result: z.ZodEnum<{
                passed: "passed";
                failed: "failed";
                skipped: "skipped";
            }>;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    sequence: z.ZodNumber;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
}, z.core.$strict>], "type">;
export type IntentId = z.infer<typeof intentIdSchema>;
export type ClaimId = z.infer<typeof claimIdSchema>;
export type HandoffId = z.infer<typeof handoffIdSchema>;
export type CheckpointId = z.infer<typeof checkpointIdSchema>;
export type CoordinationResourceKind = z.infer<typeof coordinationResourceKindSchema>;
export type CoordinationOperation = z.infer<typeof coordinationOperationSchema>;
export type CoordinationClaimMode = z.infer<typeof coordinationClaimModeSchema>;
export type CoordinationLaneState = z.infer<typeof coordinationLaneStateSchema>;
export type CoordinationClaimState = z.infer<typeof coordinationClaimStateSchema>;
export type CoordinationCheckResult = z.infer<typeof coordinationCheckResultSchema>;
export type CoordinationCheckpointDecision = z.infer<typeof coordinationCheckpointDecisionSchema>;
export type CoordinationEventType = z.infer<typeof coordinationEventTypeSchema>;
export type CoordinationCheckpointState = z.infer<typeof coordinationCheckpointStateSchema>;
export type CoordinationCheck = z.infer<typeof coordinationCheckSchema>;
export type CoordinationResource = z.infer<typeof coordinationResourceSchema>;
export type CoordinationIntent = z.infer<typeof coordinationIntentSchema>;
export type CoordinationClaim = z.infer<typeof coordinationClaimSchema>;
export type CoordinationHandoff = z.infer<typeof coordinationHandoffSchema>;
export type CoordinationCheckpoint = z.infer<typeof coordinationCheckpointSchema>;
export type CoordinationDecision = z.infer<typeof coordinationDecisionSchema>;
export type CoordinationEvent = z.infer<typeof coordinationEventSchema>;
export {};
//# sourceMappingURL=coordination.d.ts.map