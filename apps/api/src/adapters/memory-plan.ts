import type { PlanStepId, WorkspaceId } from "@codehaven/contracts";
import type { PlanPort, StoredPlanStep, StoredStepDependency } from "../ports.ts";

/**
 * The in-memory reference implementation of `PlanPort`.
 *
 * Same role as the other memory adapters: the executable statement of the port
 * contract, which the service tests import instead of re-declaring a store.
 *
 * `replaceStep` is the part a Postgres adapter must match exactly. It writes
 * `next` only while the stored version is `expectedVersion`, and reports
 * `undefined` otherwise — it does not merge, retry, or resolve. That is what
 * makes a lost race observable in a test rather than a silent overwrite that
 * only shows up when two people edit the same plan.
 */

const dependencyKey = (stepId: PlanStepId, dependsOnStepId: PlanStepId): string =>
  `${stepId}:${dependsOnStepId}`;

/** A `PlanPort` backed by two maps, plus the state tests assert against. */
export type MemoryPlanPort = PlanPort & {
  readonly steps: Map<string, StoredPlanStep>;
  readonly dependencies: Map<string, StoredStepDependency>;
};

export const createMemoryPlanPort = (): MemoryPlanPort => {
  const steps = new Map<string, StoredPlanStep>();
  const dependencies = new Map<string, StoredStepDependency>();

  return {
    steps,
    dependencies,

    createStep: async (step) => {
      if (steps.has(step.stepId)) {
        return false;
      }
      steps.set(step.stepId, step);
      return true;
    },

    findStep: async (workspaceId: WorkspaceId, stepId: PlanStepId) => {
      const step = steps.get(stepId);
      return step?.workspaceId === workspaceId ? step : undefined;
    },

    listSteps: async (workspaceId, sessionId) =>
      [...steps.values()]
        .filter((step) => step.workspaceId === workspaceId && step.sessionId === sessionId)
        .sort((left, right) =>
          left.ordinal === right.ordinal
            ? left.stepId.localeCompare(right.stepId)
            : left.ordinal - right.ordinal,
        ),

    replaceStep: async (next, expectedVersion) => {
      const stored = steps.get(next.stepId);
      if (stored === undefined || stored.version !== expectedVersion) {
        return undefined;
      }
      steps.set(next.stepId, next);
      return next;
    },

    listDependencies: async (workspaceId, sessionId) =>
      [...dependencies.values()]
        .filter((edge) => edge.workspaceId === workspaceId && edge.sessionId === sessionId)
        .sort((left, right) =>
          left.stepId === right.stepId
            ? left.dependsOnStepId.localeCompare(right.dependsOnStepId)
            : left.stepId.localeCompare(right.stepId),
        ),

    addDependency: async (dependency, createsCycle) => {
      // Read, decide and write with no `await` between them: the in-memory form
      // of the lock the Postgres adapter takes. An `await` here would let two
      // opposite edges each see the graph without the other and together close
      // a cycle the service believes it refused.
      const inSession = [...dependencies.values()].filter(
        (edge) =>
          edge.workspaceId === dependency.workspaceId && edge.sessionId === dependency.sessionId,
      );
      if (
        inSession.some(
          (edge) =>
            edge.stepId === dependency.stepId &&
            edge.dependsOnStepId === dependency.dependsOnStepId,
        )
      ) {
        return "exists";
      }
      if (createsCycle(inSession)) {
        return "cycle";
      }
      dependencies.set(dependencyKey(dependency.stepId, dependency.dependsOnStepId), dependency);
      return "added";
    },

    removeDependency: async (_workspaceId, _sessionId, stepId, dependsOnStepId) => {
      dependencies.delete(dependencyKey(stepId, dependsOnStepId));
    },
  };
};
