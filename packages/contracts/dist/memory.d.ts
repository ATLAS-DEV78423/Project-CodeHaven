import { z } from "zod";
export declare const MEMORY_SCHEMA_VERSION: 1;
/**
 * The statement is the only free-text channel in a memory record.
 *
 * It is bounded because a memory is read by other agents and other sessions:
 * an unbounded statement is a place for a transcript to hide.
 */
export declare const MEMORY_STATEMENT_MAX_LENGTH = 2000;
export declare const MEMORY_MAX_CLAIMS = 32;
export declare const MEMORY_MAX_SOURCE_REFS = 16;
export declare const MEMORY_MAX_ANCHORS = 32;
export declare const MEMORY_ENTITY_NAME_MAX_LENGTH = 256;
/**
 * Credentials must never ride along in a memory payload.
 *
 * The pattern is a backstop for the shapes a leaked key usually takes, not a
 * substitute for never writing a secret into a statement.
 */
export declare const MEMORY_SECRET_PATTERN: RegExp;
export declare const memoryScopeSchema: z.ZodEnum<{
    agent_private: "agent_private";
    user_private: "user_private";
    session_shared: "session_shared";
    workspace_shared: "workspace_shared";
    portable_user: "portable_user";
}>;
export declare const memoryKindSchema: z.ZodEnum<{
    decision: "decision";
    fact: "fact";
    constraint: "constraint";
    preference: "preference";
    handoff: "handoff";
    lesson: "lesson";
    episode: "episode";
}>;
export declare const memoryStatusSchema: z.ZodEnum<{
    rejected: "rejected";
    approved: "approved";
    proposed: "proposed";
    possibly_stale: "possibly_stale";
    stale: "stale";
    refreshed: "refreshed";
    superseded: "superseded";
    archived: "archived";
}>;
export declare const memoryActorKindSchema: z.ZodEnum<{
    user: "user";
    agent: "agent";
    agent_instance: "agent_instance";
    system: "system";
}>;
export declare const memorySourceKindSchema: z.ZodEnum<{
    handoff: "handoff";
    user_confirmed: "user_confirmed";
    agent_proposal: "agent_proposal";
    session_event: "session_event";
    commit: "commit";
    test_result: "test_result";
    explicit_share: "explicit_share";
    mempalace_import: "mempalace_import";
}>;
export declare const memoryEntityKindSchema: z.ZodEnum<{
    symbol: "symbol";
    file: "file";
    directory: "directory";
    memory: "memory";
    resource: "resource";
    decision: "decision";
    handoff: "handoff";
    user: "user";
    agent: "agent";
    commit: "commit";
    agent_run: "agent_run";
    device: "device";
    lane: "lane";
    workspace: "workspace";
    session: "session";
    task: "task";
    evidence: "evidence";
    provider: "provider";
    test: "test";
}>;
/**
 * The relation vocabulary is closed on purpose.
 *
 * A predicate that is not in this list is not normalized into one: prose that
 * becomes a graph edge silently turns a guess into a fact.
 */
export declare const memoryRelationSchema: z.ZodEnum<{
    proposed: "proposed";
    owns: "owns";
    runs: "runs";
    participates_in: "participates_in";
    works_on: "works_on";
    approved_by: "approved_by";
    derived_from: "derived_from";
    anchored_to: "anchored_to";
    mentions: "mentions";
    modified: "modified";
    depends_on: "depends_on";
    blocked_by: "blocked_by";
    supersedes: "supersedes";
    validated_by: "validated_by";
    stale_when: "stale_when";
    concerns: "concerns";
    conflicts_with: "conflicts_with";
}>;
export declare const memoryIdSchema: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
export declare const memoryClaimIdSchema: z.core.$ZodBranded<z.ZodString, "MemoryClaimId", "out">;
export declare const memoryEntityIdSchema: z.core.$ZodBranded<z.ZodString, "MemoryEntityId", "out">;
export declare const conflictSetIdSchema: z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">;
/**
 * A code, never prose.
 *
 * Entity names and claim objects reach the durable event log and the shared
 * manifest, so they are kept code-shaped: that is what stops a sentence from
 * travelling in a field that reads like a name.
 */
export declare const memoryCodeSchema: z.ZodString;
/** The one free-text field of a memory, bounded and screened for secrets. */
export declare const memoryStatementSchema: z.ZodString;
/**
 * Who produced a memory.
 *
 * The kind and the owner are separate on purpose: an agent proposal records
 * both the agent that proposed it and the user who owns it, because approval
 * authority follows the user, never the agent's self-reported identity.
 */
export declare const memoryActorRefSchema: z.ZodObject<{
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    kind: z.ZodEnum<{
        user: "user";
        agent: "agent";
        agent_instance: "agent_instance";
        system: "system";
    }>;
    ownerUserId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "UserId", "out">>;
    deviceId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "DeviceId", "out">>;
    laneId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "LaneId", "out">>;
    providerId: z.ZodOptional<z.ZodEnum<{
        opencode: "opencode";
        codex: "codex";
        "claude-code": "claude-code";
        generic: "generic";
    }>>;
}, z.core.$strict>;
/**
 * Where a memory came from.
 *
 * The reference is a pointer, not a payload: a ref id and a content hash never
 * carry the source text itself.
 */
export declare const memorySourceRefSchema: z.ZodObject<{
    kind: z.ZodEnum<{
        handoff: "handoff";
        user_confirmed: "user_confirmed";
        agent_proposal: "agent_proposal";
        session_event: "session_event";
        commit: "commit";
        test_result: "test_result";
        explicit_share: "explicit_share";
        mempalace_import: "mempalace_import";
    }>;
    refId: z.ZodString;
    contentHash: z.ZodOptional<z.ZodString>;
    capturedAt: z.ZodString;
}, z.core.$strict>;
/**
 * The kinds an anchor can have.
 *
 * The vocabulary is closed so a manifest cannot carry an anchor kind nobody
 * defined; the anchor union below uses the same five kinds.
 */
export declare const memoryAnchorKindSchema: z.ZodEnum<{
    symbol: "symbol";
    file: "file";
    commit: "commit";
    session: "session";
    test: "test";
}>;
/**
 * An anchor identifies evidence without carrying it.
 *
 * A file or symbol anchor needs a content hash so the local resolver can
 * detect drift; a commit anchor names the commit it was read at.
 */
export declare const memoryAnchorSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    kind: z.ZodLiteral<"file">;
    path: z.ZodString;
    contentHash: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"symbol">;
    path: z.ZodString;
    symbol: z.ZodString;
    contentHash: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"commit">;
    commit: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"test">;
    testId: z.ZodString;
    resultCode: z.ZodEnum<{
        passed: "passed";
        failed: "failed";
        skipped: "skipped";
    }>;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"session">;
    sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
}, z.core.$strict>], "kind">;
export declare const memoryEntityRefSchema: z.ZodObject<{
    kind: z.ZodEnum<{
        symbol: "symbol";
        file: "file";
        directory: "directory";
        memory: "memory";
        resource: "resource";
        decision: "decision";
        handoff: "handoff";
        user: "user";
        agent: "agent";
        commit: "commit";
        agent_run: "agent_run";
        device: "device";
        lane: "lane";
        workspace: "workspace";
        session: "session";
        task: "task";
        evidence: "evidence";
        provider: "provider";
        test: "test";
    }>;
    name: z.ZodString;
    entityId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryEntityId", "out">>;
}, z.core.$strict>;
/**
 * A claim as it travels: the triple without the identity the store assigns.
 *
 * The proposal and the event payload both carry claims in this shape; the
 * memory core turns them into stored claims with their own ids and status.
 */
export declare const memoryClaimInputSchema: z.ZodObject<{
    subject: z.ZodObject<{
        kind: z.ZodEnum<{
            symbol: "symbol";
            file: "file";
            directory: "directory";
            memory: "memory";
            resource: "resource";
            decision: "decision";
            handoff: "handoff";
            user: "user";
            agent: "agent";
            commit: "commit";
            agent_run: "agent_run";
            device: "device";
            lane: "lane";
            workspace: "workspace";
            session: "session";
            task: "task";
            evidence: "evidence";
            provider: "provider";
            test: "test";
        }>;
        name: z.ZodString;
        entityId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryEntityId", "out">>;
    }, z.core.$strict>;
    predicate: z.ZodEnum<{
        proposed: "proposed";
        owns: "owns";
        runs: "runs";
        participates_in: "participates_in";
        works_on: "works_on";
        approved_by: "approved_by";
        derived_from: "derived_from";
        anchored_to: "anchored_to";
        mentions: "mentions";
        modified: "modified";
        depends_on: "depends_on";
        blocked_by: "blocked_by";
        supersedes: "supersedes";
        validated_by: "validated_by";
        stale_when: "stale_when";
        concerns: "concerns";
        conflicts_with: "conflicts_with";
    }>;
    object: z.ZodUnion<readonly [z.ZodObject<{
        kind: z.ZodEnum<{
            symbol: "symbol";
            file: "file";
            directory: "directory";
            memory: "memory";
            resource: "resource";
            decision: "decision";
            handoff: "handoff";
            user: "user";
            agent: "agent";
            commit: "commit";
            agent_run: "agent_run";
            device: "device";
            lane: "lane";
            workspace: "workspace";
            session: "session";
            task: "task";
            evidence: "evidence";
            provider: "provider";
            test: "test";
        }>;
        name: z.ZodString;
        entityId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryEntityId", "out">>;
    }, z.core.$strict>, z.ZodString]>;
}, z.core.$strict>;
/**
 * A stored claim: one typed fact with its provenance and its own lifetime.
 *
 * Claims are records rather than mutable graph edges so that competing
 * evidence and superseded history can both stay queryable.
 */
export declare const memoryClaimSchema: z.ZodObject<{
    id: z.core.$ZodBranded<z.ZodString, "MemoryClaimId", "out">;
    memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
    subject: z.ZodObject<{
        kind: z.ZodEnum<{
            symbol: "symbol";
            file: "file";
            directory: "directory";
            memory: "memory";
            resource: "resource";
            decision: "decision";
            handoff: "handoff";
            user: "user";
            agent: "agent";
            commit: "commit";
            agent_run: "agent_run";
            device: "device";
            lane: "lane";
            workspace: "workspace";
            session: "session";
            task: "task";
            evidence: "evidence";
            provider: "provider";
            test: "test";
        }>;
        name: z.ZodString;
        entityId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryEntityId", "out">>;
    }, z.core.$strict>;
    predicate: z.ZodEnum<{
        proposed: "proposed";
        owns: "owns";
        runs: "runs";
        participates_in: "participates_in";
        works_on: "works_on";
        approved_by: "approved_by";
        derived_from: "derived_from";
        anchored_to: "anchored_to";
        mentions: "mentions";
        modified: "modified";
        depends_on: "depends_on";
        blocked_by: "blocked_by";
        supersedes: "supersedes";
        validated_by: "validated_by";
        stale_when: "stale_when";
        concerns: "concerns";
        conflicts_with: "conflicts_with";
    }>;
    object: z.ZodUnion<readonly [z.ZodObject<{
        kind: z.ZodEnum<{
            symbol: "symbol";
            file: "file";
            directory: "directory";
            memory: "memory";
            resource: "resource";
            decision: "decision";
            handoff: "handoff";
            user: "user";
            agent: "agent";
            commit: "commit";
            agent_run: "agent_run";
            device: "device";
            lane: "lane";
            workspace: "workspace";
            session: "session";
            task: "task";
            evidence: "evidence";
            provider: "provider";
            test: "test";
        }>;
        name: z.ZodString;
        entityId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryEntityId", "out">>;
    }, z.core.$strict>, z.ZodString]>;
    confidence: z.ZodNumber;
    validFrom: z.ZodOptional<z.ZodString>;
    validTo: z.ZodOptional<z.ZodString>;
    status: z.ZodEnum<{
        active: "active";
        possibly_stale: "possibly_stale";
        stale: "stale";
        superseded: "superseded";
    }>;
    sourceRefs: z.ZodArray<z.ZodObject<{
        kind: z.ZodEnum<{
            handoff: "handoff";
            user_confirmed: "user_confirmed";
            agent_proposal: "agent_proposal";
            session_event: "session_event";
            commit: "commit";
            test_result: "test_result";
            explicit_share: "explicit_share";
            mempalace_import: "mempalace_import";
        }>;
        refId: z.ZodString;
        contentHash: z.ZodOptional<z.ZodString>;
        capturedAt: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
/**
 * A temporal range that failed refinement, normalized for consumers who only
 * need the error message and not the refinement context.
 */
export declare const invalidTemporalRangeMessage: (validFrom: string, validTo: string) => string;
/**
 * The reviewable unit of memory.
 *
 * Every object here is strict: an unknown key is a rejection, which is what
 * keeps a prompt, a transcript, or a credential out of a memory payload.
 */
export declare const memoryItemSchema: z.ZodObject<{
    id: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">>;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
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
    confidence: z.ZodNumber;
    author: z.ZodObject<{
        actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
        kind: z.ZodEnum<{
            user: "user";
            agent: "agent";
            agent_instance: "agent_instance";
            system: "system";
        }>;
        ownerUserId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "UserId", "out">>;
        deviceId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "DeviceId", "out">>;
        laneId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "LaneId", "out">>;
        providerId: z.ZodOptional<z.ZodEnum<{
            opencode: "opencode";
            codex: "codex";
            "claude-code": "claude-code";
            generic: "generic";
        }>>;
    }, z.core.$strict>;
    proposedBy: z.ZodOptional<z.ZodObject<{
        actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
        kind: z.ZodEnum<{
            user: "user";
            agent: "agent";
            agent_instance: "agent_instance";
            system: "system";
        }>;
        ownerUserId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "UserId", "out">>;
        deviceId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "DeviceId", "out">>;
        laneId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "LaneId", "out">>;
        providerId: z.ZodOptional<z.ZodEnum<{
            opencode: "opencode";
            codex: "codex";
            "claude-code": "claude-code";
            generic: "generic";
        }>>;
    }, z.core.$strict>>;
    sourceRefs: z.ZodArray<z.ZodObject<{
        kind: z.ZodEnum<{
            handoff: "handoff";
            user_confirmed: "user_confirmed";
            agent_proposal: "agent_proposal";
            session_event: "session_event";
            commit: "commit";
            test_result: "test_result";
            explicit_share: "explicit_share";
            mempalace_import: "mempalace_import";
        }>;
        refId: z.ZodString;
        contentHash: z.ZodOptional<z.ZodString>;
        capturedAt: z.ZodString;
    }, z.core.$strict>>;
    anchors: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"file">;
        path: z.ZodString;
        contentHash: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"symbol">;
        path: z.ZodString;
        symbol: z.ZodString;
        contentHash: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"commit">;
        commit: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"test">;
        testId: z.ZodString;
        resultCode: z.ZodEnum<{
            passed: "passed";
            failed: "failed";
            skipped: "skipped";
        }>;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"session">;
        sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    }, z.core.$strict>], "kind">>;
    basedOnCommit: z.ZodOptional<z.ZodString>;
    validFrom: z.ZodOptional<z.ZodString>;
    validTo: z.ZodOptional<z.ZodString>;
    conflictSetId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">>;
    supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    createdAt: z.ZodString;
    updatedAt: z.ZodString;
}, z.core.$strict>;
/**
 * A proposal: the request that may become a memory.
 *
 * It is the same shape as an item minus the identity the store assigns, so the
 * agent that proposes never gets to name the memory id.
 */
export declare const memoryProposalSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    workspaceId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">>;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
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
    claims: z.ZodArray<z.ZodObject<{
        subject: z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                file: "file";
                directory: "directory";
                memory: "memory";
                resource: "resource";
                decision: "decision";
                handoff: "handoff";
                user: "user";
                agent: "agent";
                commit: "commit";
                agent_run: "agent_run";
                device: "device";
                lane: "lane";
                workspace: "workspace";
                session: "session";
                task: "task";
                evidence: "evidence";
                provider: "provider";
                test: "test";
            }>;
            name: z.ZodString;
            entityId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryEntityId", "out">>;
        }, z.core.$strict>;
        predicate: z.ZodEnum<{
            proposed: "proposed";
            owns: "owns";
            runs: "runs";
            participates_in: "participates_in";
            works_on: "works_on";
            approved_by: "approved_by";
            derived_from: "derived_from";
            anchored_to: "anchored_to";
            mentions: "mentions";
            modified: "modified";
            depends_on: "depends_on";
            blocked_by: "blocked_by";
            supersedes: "supersedes";
            validated_by: "validated_by";
            stale_when: "stale_when";
            concerns: "concerns";
            conflicts_with: "conflicts_with";
        }>;
        object: z.ZodUnion<readonly [z.ZodObject<{
            kind: z.ZodEnum<{
                symbol: "symbol";
                file: "file";
                directory: "directory";
                memory: "memory";
                resource: "resource";
                decision: "decision";
                handoff: "handoff";
                user: "user";
                agent: "agent";
                commit: "commit";
                agent_run: "agent_run";
                device: "device";
                lane: "lane";
                workspace: "workspace";
                session: "session";
                task: "task";
                evidence: "evidence";
                provider: "provider";
                test: "test";
            }>;
            name: z.ZodString;
            entityId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryEntityId", "out">>;
        }, z.core.$strict>, z.ZodString]>;
    }, z.core.$strict>>;
    anchors: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"file">;
        path: z.ZodString;
        contentHash: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"symbol">;
        path: z.ZodString;
        symbol: z.ZodString;
        contentHash: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"commit">;
        commit: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"test">;
        testId: z.ZodString;
        resultCode: z.ZodEnum<{
            passed: "passed";
            failed: "failed";
            skipped: "skipped";
        }>;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"session">;
        sessionId: z.core.$ZodBranded<z.ZodString, "SessionId", "out">;
    }, z.core.$strict>], "kind">>;
    sourceRefs: z.ZodArray<z.ZodObject<{
        kind: z.ZodEnum<{
            handoff: "handoff";
            user_confirmed: "user_confirmed";
            agent_proposal: "agent_proposal";
            session_event: "session_event";
            commit: "commit";
            test_result: "test_result";
            explicit_share: "explicit_share";
            mempalace_import: "mempalace_import";
        }>;
        refId: z.ZodString;
        contentHash: z.ZodOptional<z.ZodString>;
        capturedAt: z.ZodString;
    }, z.core.$strict>>;
    validFrom: z.ZodOptional<z.ZodString>;
    validTo: z.ZodOptional<z.ZodString>;
    confidence: z.ZodNumber;
    idempotencyKey: z.ZodString;
    expectedWorkspaceRevision: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
/**
 * One line of the shared memory manifest.
 *
 * The manifest is what an agent is shown; it carries the statement and the
 * reasons for inclusion, and nothing that could smuggle source text. Both
 * free-text fields are secret-screened because the manifest is rendered into
 * a prompt.
 */
export declare const memoryManifestEntrySchema: z.ZodObject<{
    memoryId: z.ZodString;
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
    confidence: z.ZodNumber;
    statement: z.ZodString;
    reason: z.ZodString;
    sourceKind: z.ZodEnum<{
        handoff: "handoff";
        user_confirmed: "user_confirmed";
        agent_proposal: "agent_proposal";
        session_event: "session_event";
        commit: "commit";
        test_result: "test_result";
        explicit_share: "explicit_share";
        mempalace_import: "mempalace_import";
    }>;
    anchors: z.ZodArray<z.ZodObject<{
        kind: z.ZodEnum<{
            symbol: "symbol";
            file: "file";
            commit: "commit";
            session: "session";
            test: "test";
        }>;
        path: z.ZodOptional<z.ZodString>;
        symbol: z.ZodOptional<z.ZodString>;
        contentHash: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    approxBytes: z.ZodNumber;
}, z.core.$strict>;
/**
 * A memory that was deliberately left out of the context.
 *
 * The exclusion is recorded rather than silent, so an agent can tell the
 * difference between "there is nothing here" and "this was withheld".
 */
export declare const excludedContextEntrySchema: z.ZodObject<{
    memoryId: z.ZodString;
    reason: z.ZodEnum<{
        rejected: "rejected";
        stale: "stale";
        superseded: "superseded";
        archived: "archived";
        not_approved: "not_approved";
        scope_denied: "scope_denied";
        over_budget: "over_budget";
        redaction_required: "redaction_required";
    }>;
    detail: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type MemoryScope = z.infer<typeof memoryScopeSchema>;
export type MemoryKind = z.infer<typeof memoryKindSchema>;
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;
export type MemoryActorKind = z.infer<typeof memoryActorKindSchema>;
export type MemorySourceKind = z.infer<typeof memorySourceKindSchema>;
export type MemoryEntityKind = z.infer<typeof memoryEntityKindSchema>;
export type MemoryRelation = z.infer<typeof memoryRelationSchema>;
export type MemoryAnchorKind = z.infer<typeof memoryAnchorKindSchema>;
export type MemoryCode = z.infer<typeof memoryCodeSchema>;
export type MemoryStatement = z.infer<typeof memoryStatementSchema>;
export type MemoryClaimInput = z.infer<typeof memoryClaimInputSchema>;
export type MemoryId = z.infer<typeof memoryIdSchema>;
export type MemoryClaimId = z.infer<typeof memoryClaimIdSchema>;
export type MemoryEntityId = z.infer<typeof memoryEntityIdSchema>;
export type ConflictSetId = z.infer<typeof conflictSetIdSchema>;
export type MemoryActorRef = z.infer<typeof memoryActorRefSchema>;
export type MemorySourceRef = z.infer<typeof memorySourceRefSchema>;
export type MemoryAnchor = z.infer<typeof memoryAnchorSchema>;
export type MemoryEntityRef = z.infer<typeof memoryEntityRefSchema>;
export type MemoryClaim = z.infer<typeof memoryClaimSchema>;
export type MemoryItem = z.infer<typeof memoryItemSchema>;
export type MemoryProposal = z.infer<typeof memoryProposalSchema>;
export type MemoryManifestEntry = z.infer<typeof memoryManifestEntrySchema>;
export type ExcludedContextEntry = z.infer<typeof excludedContextEntrySchema>;
//# sourceMappingURL=memory.d.ts.map