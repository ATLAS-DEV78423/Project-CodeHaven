import type { MemoryEvent, WorkspaceId } from "@codehaven/contracts";
import { createMemoryProjection } from "@codehaven/memory-core";
import { appendToLog } from "../memory-log.ts";
import type { MemoryPort } from "../ports.ts";

/**
 * The in-memory memory store, for route tests.
 *
 * It holds the log and nothing else: `items` replays it on every read. That is
 * not a shortcut — it is the same relationship the Postgres adapter has, where
 * the materialised rows are rebuilt from the log, so a route test cannot pass
 * against a double that is more forgiving than production.
 *
 * The rules live in `appendToLog`, which the Postgres adapter calls too. This
 * file is storage, not policy.
 */
export const createMemoryFabricPort = (): MemoryPort => {
  const logs = new Map<WorkspaceId, readonly MemoryEvent[]>();

  const eventsOf = (workspaceId: WorkspaceId): readonly MemoryEvent[] =>
    logs.get(workspaceId) ?? [];

  return {
    append: async (draft) => {
      const outcome = appendToLog(eventsOf(draft.workspaceId), draft);
      if (outcome.status === "rejected") {
        return outcome;
      }
      if (outcome.status === "appended") {
        logs.set(draft.workspaceId, outcome.events);
      }
      return { status: outcome.status, sequence: outcome.sequence };
    },

    events: async (workspaceId) => eventsOf(workspaceId),

    items: async (workspaceId) =>
      createMemoryProjection({ workspaceId }).rebuild(eventsOf(workspaceId)).items,
  };
};
