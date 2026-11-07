/// <reference types="node" />
import { randomUUID } from "node:crypto";
import type { UserId, WorkspaceId } from "@codehaven/contracts";
import type { AuditPort, StoredAuditEvent } from "./ports.ts";

/**
 * The actions the API audits.
 *
 * A closed union: a new auditable action is a deliberate edit here, not a
 * string that slips into a call site. `workspace.create` and `member.add`
 * join the CP2.4 set for the workspace-bootstrap slice; they carry ids, roles
 * and the workspace name only, exactly like the rest.
 */
export type AuditAction =
  | "invite.create"
  | "invite.accept"
  | "invite.revoke"
  | "member.remove"
  | "member.add"
  | "member.role.update"
  | "workspace.create"
  | "repository.link"
  | "session.create"
  | "session.end"
  | "session.participant.add"
  | "session.participant.remove"
  | "snapshot.review"
  | "snapshot.apply"
  | "snapshot.resolve"
  | "notification.read";

/**
 * What an event is about. The id is absent when the action has no target row.
 *
 * Lane joins, leaves and status changes are deliberately NOT audited. They are
 * activity — frequent, low-consequence, and destined for the durable
 * `activity_events` log in D4. Writing them here as well would put the same fact
 * in two append-only tables with two different retention stories, and the audit
 * trail would stop being a list of access-affecting decisions.
 */
export type AuditTargetType =
  | "invitation"
  | "member"
  | "workspace"
  | "repository"
  | "session"
  | "participant"
  | "snapshot"
  | "notification";

export type AuditInput = {
  readonly workspaceId: WorkspaceId;
  readonly actorUserId: UserId;
  readonly action: AuditAction;
  readonly targetType: AuditTargetType;
  readonly targetId?: string;
  /**
   * Identifiers, roles and counts only.
   *
   * Never a token, a token hash, or a URL that carries one: the raw invite
   * material lives in the one-time response and nowhere else, and the hash
   * is a credential by another name — anyone holding it can replay the
   * invite. The actor, the action, the target and the timestamp are the
   * whole audit story; anything else is either redundant or a leak.
   */
  readonly metadata?: Readonly<Record<string, unknown>>;
};

export type AuditRecorder = {
  readonly record: (input: AuditInput) => Promise<void>;
};

export type AuditRecorderOptions = {
  readonly port: AuditPort;
  readonly now: () => Date;
  readonly nextId?: () => string;
};

/**
 * The audit trail: one insert-shaped function.
 *
 * The recorder stamps the event id and timestamp so a call site cannot
 * backdate or forge them, and defaults `metadata` to `{}` so every row
 * carries a JSON object. The table has no `updated_at` and this type has no
 * update: audit events are written once and read never.
 */
export const createAuditRecorder = (options: AuditRecorderOptions): AuditRecorder => {
  const { port, now } = options;
  const nextId = options.nextId ?? ((): string => randomUUID());

  const record: AuditRecorder["record"] = async (input) => {
    const event: StoredAuditEvent = {
      eventId: nextId(),
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      action: input.action,
      targetType: input.targetType,
      ...(input.targetId === undefined ? {} : { targetId: input.targetId }),
      metadata: input.metadata ?? {},
      createdAt: now().toISOString(),
    };
    await port.recordAuditEvent(event);
  };

  return { record };
};
