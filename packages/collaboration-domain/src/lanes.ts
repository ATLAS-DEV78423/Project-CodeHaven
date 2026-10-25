import {
  type AgentCapabilities,
  agentCapabilitiesSchema,
  type LaneId,
  laneIdSchema,
  type ProviderId,
  providerIdSchema,
  type UserId,
  userIdSchema,
} from "@codehaven/contracts";
import { hasPrivateKey } from "./engine.ts";
import { isSessionPrincipal, type SessionRecord } from "./session.ts";

/**
 * Who is in the session: one lane per agent process, keyed by `laneId`.
 *
 * The registry answers membership and per-lane agent status only. The engine
 * stays the sole authority on lane *coordination* state (`active`/`waiting`/
 * `paused`/`released`/`completed`) and the only event producer: this module
 * writes no engine state and emits no events (seam 2), so the two never
 * overwrite each other.
 *
 * A record carries shared fields only — the whole record is publishable, and
 * the join input type leaves no field a private context could travel in.
 */
export type LaneAgentStatus = "idle" | "working" | "waiting" | "interrupted";

export type LaneJoinInput = {
  readonly laneId: LaneId;
  readonly actorId: UserId;
  readonly providerId: ProviderId;
  readonly capabilities: AgentCapabilities;
};

export type LaneRecord = {
  readonly laneId: LaneId;
  readonly actorId: UserId;
  readonly providerId: ProviderId;
  readonly capabilities: AgentCapabilities;
  readonly agentStatus: LaneAgentStatus;
  readonly joinedAt: string;
  readonly leftAt?: string;
};

export type LaneRejectionCode =
  | "session-closed"
  | "actor-not-authorized"
  | "lane-already-joined"
  | "lane-not-found"
  | "lane-left"
  | "invalid-lane"
  | "invalid-actor"
  | "invalid-provider"
  | "invalid-capabilities"
  | "private-payload";

export type LaneResult<T> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "rejected"; readonly code: LaneRejectionCode };

export interface LaneRegistry {
  join(input: LaneJoinInput): LaneResult<LaneRecord>;
  leave(laneId: LaneId): LaneResult<LaneRecord>;
  setAgentStatus(laneId: LaneId, status: LaneAgentStatus): LaneResult<LaneRecord>;
  lane(laneId: LaneId): LaneRecord | undefined;
  lanes(): readonly LaneRecord[];
}

const resultOk = <T>(value: T): LaneResult<T> => ({ status: "ok", value });

const resultError = <T>(code: LaneRejectionCode): LaneResult<T> => ({
  status: "rejected",
  code,
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Ordered validation, matching the engine's mutation boundaries: the private
 * payload guard first, then the contracts schemas field by field, then the
 * session rules. An input that breaks several rules reports the earliest one,
 * so a caller fixing rejections fixes them in the order the record is built.
 */
export const createLaneRegistry = (
  session: SessionRecord,
  now: () => string,
): LaneRegistry => {
  const lanes = new Map<LaneId, LaneRecord>();

  const join = (input: LaneJoinInput): LaneResult<LaneRecord> => {
    if (hasPrivateKey(input)) return resultError("private-payload");
    if (!isPlainObject(input)) return resultError("invalid-lane");
    if (!laneIdSchema.safeParse(input.laneId).success) return resultError("invalid-lane");
    if (!userIdSchema.safeParse(input.actorId).success) return resultError("invalid-actor");
    if (!providerIdSchema.safeParse(input.providerId).success)
      return resultError("invalid-provider");
    const capabilities = agentCapabilitiesSchema.safeParse(input.capabilities);
    if (!capabilities.success) return resultError("invalid-capabilities");
    if (session.state !== "open") return resultError("session-closed");
    if (!isSessionPrincipal(session, input.actorId))
      return resultError("actor-not-authorized");
    if (lanes.has(input.laneId)) return resultError("lane-already-joined");
    const record: LaneRecord = {
      laneId: input.laneId,
      actorId: input.actorId,
      providerId: input.providerId,
      capabilities: capabilities.data,
      agentStatus: "idle",
      joinedAt: now(),
    };
    lanes.set(record.laneId, record);
    return resultOk(record);
  };

  const leave = (laneId: LaneId): LaneResult<LaneRecord> => {
    const record = lanes.get(laneId);
    if (!record) return resultError("lane-not-found");
    // Idempotent: the first leave stamps leftAt, a second returns the record
    // unchanged.
    if (record.leftAt !== undefined) return resultOk(record);
    const left: LaneRecord = { ...record, leftAt: now() };
    lanes.set(laneId, left);
    return resultOk(left);
  };

  const setAgentStatus = (laneId: LaneId, status: LaneAgentStatus): LaneResult<LaneRecord> => {
    const record = lanes.get(laneId);
    if (!record) return resultError("lane-not-found");
    if (record.leftAt !== undefined) return resultError("lane-left");
    const updated: LaneRecord = { ...record, agentStatus: status };
    lanes.set(laneId, updated);
    return resultOk(updated);
  };

  return {
    join,
    leave,
    setAgentStatus,
    lane: (laneId: LaneId) => lanes.get(laneId),
    lanes: () => [...lanes.values()],
  };
};
