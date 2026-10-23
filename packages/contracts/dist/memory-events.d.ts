import { z } from "zod";
export declare const MEMORY_EVENT_SCHEMA_VERSION: 1;
export declare const memoryEventTypeSchema: z.ZodEnum<{
    "memory.proposed": "memory.proposed";
    "memory.approved": "memory.approved";
    "memory.rejected": "memory.rejected";
    "memory.edited": "memory.edited";
    "memory.superseded": "memory.superseded";
    "memory.possibly_stale": "memory.possibly_stale";
    "memory.stale_confirmed": "memory.stale_confirmed";
    "memory.refreshed": "memory.refreshed";
    "memory.archived": "memory.archived";
    "memory.conflict_opened": "memory.conflict_opened";
    "memory.conflict_resolved": "memory.conflict_resolved";
    "memory.cursor_acknowledged": "memory.cursor_acknowledged";
}>;
declare const memoryEventPayloadSchema: z.ZodUnion<readonly [z.ZodObject<{
    memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
    scope: z.ZodEnum<{
        agent_private: "agent_private";
        user_private: "user_private";
        session_shared: "session_shared";
        workspace_shared: "workspace_shared";
        portable_user: "portable_user";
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
    confidence: z.ZodNumber;
    revision: z.ZodNumber;
    actor: z.ZodObject<{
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
    reasonCode: z.ZodString;
    supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
}, z.core.$strict>, z.ZodObject<{
    memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
    scope: z.ZodEnum<{
        agent_private: "agent_private";
        user_private: "user_private";
        session_shared: "session_shared";
        workspace_shared: "workspace_shared";
        portable_user: "portable_user";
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
    revision: z.ZodNumber;
    actor: z.ZodObject<{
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
    reasonCode: z.ZodString;
    sourceRefs: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
    }, z.core.$strict>>>;
    supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    conflictSetId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">>;
    acceptedMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
}, z.core.$strict>, z.ZodObject<{
    sequence: z.ZodNumber;
}, z.core.$strict>]>;
export declare const memoryEventSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    type: z.ZodLiteral<"memory.proposed">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        confidence: z.ZodNumber;
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.approved">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        confidence: z.ZodNumber;
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.rejected">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        sourceRefs: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
        conflictSetId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">>;
        acceptedMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.edited">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        confidence: z.ZodNumber;
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.superseded">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        sourceRefs: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
        conflictSetId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">>;
        acceptedMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.possibly_stale">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        sourceRefs: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
        conflictSetId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">>;
        acceptedMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.stale_confirmed">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        sourceRefs: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
        conflictSetId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">>;
        acceptedMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.refreshed">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        confidence: z.ZodNumber;
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.archived">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        sourceRefs: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
        conflictSetId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">>;
        acceptedMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.conflict_opened">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        sourceRefs: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
        conflictSetId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">>;
        acceptedMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.conflict_resolved">;
    payload: z.ZodObject<{
        memoryId: z.core.$ZodBranded<z.ZodString, "MemoryId", "out">;
        scope: z.ZodEnum<{
            agent_private: "agent_private";
            user_private: "user_private";
            session_shared: "session_shared";
            workspace_shared: "workspace_shared";
            portable_user: "portable_user";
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
        revision: z.ZodNumber;
        actor: z.ZodObject<{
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
        reasonCode: z.ZodString;
        sourceRefs: z.ZodOptional<z.ZodArray<z.ZodObject<{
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
        }, z.core.$strict>>>;
        supersedesMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
        conflictSetId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "ConflictSetId", "out">>;
        acceptedMemoryId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "MemoryId", "out">>;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.cursor_acknowledged">;
    payload: z.ZodObject<{
        sequence: z.ZodNumber;
    }, z.core.$strict>;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    type: z.ZodLiteral<"memory.exploded">;
    payload: z.ZodNever;
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.ZodUnion<readonly [z.core.$ZodBranded<z.ZodString, "UserId", "out">, z.core.$ZodBranded<z.ZodString, "AgentId", "out">, z.core.$ZodBranded<z.ZodString, "SystemActorId", "out">]>;
    idempotencyKey: z.ZodString;
    occurredAt: z.ZodString;
}, z.core.$strict>], "type">;
export type MemoryEventType = z.infer<typeof memoryEventTypeSchema>;
export type MemoryEventPayload = z.infer<typeof memoryEventPayloadSchema>;
export type MemoryEvent = z.infer<typeof memoryEventSchema>;
export {};
//# sourceMappingURL=memory-events.d.ts.map