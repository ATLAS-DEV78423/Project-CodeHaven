import type { LaneId, PlanStepId, SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import type { Pool } from "pg";
import type {
  DependencyAppendResult,
  PlanPort,
  PlanStepState,
  StoredPlanStep,
  StoredStepDependency,
} from "../ports.ts";
import { inWorkspace } from "./postgres-context.ts";

/**
 * `PlanPort` against `plan_steps` and `step_dependencies`.
 *
 * `replaceStep` is the compare-and-set D3 exists for, and it is one statement:
 * `where id = $1 and version = $2` with `version = $3` in the SET. Zero rows is
 * `undefined` — "someone else wrote first" — and the adapter never retries,
 * merges or decides. A retry loop here would be last-write-wins with extra
 * steps, which is the failure the version column exists to prevent.
 *
 * `addDependency` is the one operation that needs a transaction, and it is the
 * reason this file exists rather than a set of one-liners. The cycle rule needs
 * the session's whole edge set; reading it and then inserting is two steps, and
 * two concurrent opposite edges could each pass the read and together close a
 * cycle. Neither the table nor a trigger can close that (migration 0010 records
 * why a trigger would have to read a policed table from inside a write to
 * another one), so the adapter serializes:
 *
 * ```sql
 * select id from plan_steps where session_id = $1 for update
 * ```
 *
 * Every edge write for one session takes row locks on that session's steps
 * before it reads the edges, so two of them cannot interleave. The rows are the
 * right thing to lock because an edge's endpoints must already exist — a
 * concurrent step INSERT is a phantom, and a phantom cannot be an endpoint of an
 * edge whose two ends this statement already saw. The cost is that edge writes
 * in one session queue behind each other; plans are small and edits are rare, so
 * the alternative — a cycle nobody refused — is the worse trade.
 *
 * The RULE is not here. `createsCycle` is passed in, already implemented by the
 * service's `wouldCreateCycle`. Writing it a second time as a recursive CTE was
 * the alternative, and two definitions of "is this a cycle" is how the two ends
 * up disagreeing about a graph the user is looking at.
 */

type StepRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly session_id: string;
  readonly lane_id: string | null;
  readonly ordinal: number;
  readonly title: string;
  readonly state: PlanStepState;
  readonly version: number;
  readonly created_by: string;
  readonly created_at: Date;
  readonly updated_at: Date;
};

const STEP_COLUMNS = `id, workspace_id, session_id, lane_id, ordinal, title, state, version,
       created_by, created_at, updated_at`;

const toStoredStep = (row: StepRow): StoredPlanStep => ({
  stepId: row.id as PlanStepId,
  workspaceId: row.workspace_id as WorkspaceId,
  sessionId: row.session_id as SessionId,
  ...(row.lane_id === null ? {} : { laneId: row.lane_id as LaneId }),
  ordinal: row.ordinal,
  title: row.title,
  state: row.state,
  version: row.version,
  createdBy: row.created_by as UserId,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

type DependencyRow = {
  readonly workspace_id: string;
  readonly session_id: string;
  readonly step_id: string;
  readonly depends_on_step_id: string;
  readonly created_at: Date;
};

const DEPENDENCY_COLUMNS = `workspace_id, session_id, step_id, depends_on_step_id, created_at`;

const toStoredDependency = (row: DependencyRow): StoredStepDependency => ({
  workspaceId: row.workspace_id as WorkspaceId,
  sessionId: row.session_id as SessionId,
  stepId: row.step_id as PlanStepId,
  dependsOnStepId: row.depends_on_step_id as PlanStepId,
  createdAt: row.created_at.toISOString(),
});

export const createPostgresPlanPort = (options: {
  readonly pool: Pool;
  /** `step_dependencies.id` — the one id the port's types do not carry. */
  readonly nextId: () => string;
}): PlanPort => {
  const { pool, nextId } = options;

  const listDependencies = async (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
  ): Promise<readonly StoredStepDependency[]> => {
    const result = await inWorkspace(pool, workspaceId, (client) =>
      client.query<DependencyRow>(
        `select ${DEPENDENCY_COLUMNS}
   from step_dependencies
  where workspace_id = $1 and session_id = $2
  order by step_id, depends_on_step_id`,
        [workspaceId, sessionId],
      ),
    );
    return result.rows.map(toStoredDependency);
  };

  return {
    createStep: async (step) => {
      const result = await inWorkspace(pool, step.workspaceId, (client) =>
        client.query<{ id: string }>(
          `insert into plan_steps (id, workspace_id, session_id, lane_id, ordinal, title, state, version,
                        created_by, created_at, updated_at)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
on conflict (id) do nothing
returning id`,
          [
            step.stepId,
            step.workspaceId,
            step.sessionId,
            step.laneId ?? null,
            step.ordinal,
            step.title,
            step.state,
            step.version,
            step.createdBy,
            step.createdAt,
            step.updatedAt,
          ],
        ),
      );
      return result.rowCount === 1;
    },

    findStep: async (workspaceId, stepId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<StepRow>(
          `select ${STEP_COLUMNS} from plan_steps where id = $1 and workspace_id = $2`,
          [stepId, workspaceId],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredStep(row);
    },

    listSteps: async (workspaceId, sessionId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<StepRow>(
          `select ${STEP_COLUMNS}
   from plan_steps
  where workspace_id = $1 and session_id = $2
  order by ordinal, id`,
          [workspaceId, sessionId],
        ),
      );
      return result.rows.map(toStoredStep);
    },

    replaceStep: async (next, expectedVersion) => {
      // The whole merged row or nothing. `version = $3` is the token the caller
      // read plus one, and `version = $9` is the token it claims to have read —
      // the pair is what makes the write conditional without a read.
      const result = await inWorkspace(pool, next.workspaceId, (client) =>
        client.query<StepRow>(
          `update plan_steps
   set lane_id = $3,
       ordinal = $4,
       title = $5,
       state = $6,
       version = $7,
       updated_at = $8
 where workspace_id = $1 and id = $2 and version = $9
 returning ${STEP_COLUMNS}`,
          [
            next.workspaceId,
            next.stepId,
            next.laneId ?? null,
            next.ordinal,
            next.title,
            next.state,
            next.version,
            next.updatedAt,
            expectedVersion,
          ],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredStep(row);
    },

    listDependencies,

    addDependency: async (dependency, createsCycle) =>
      inWorkspace(pool, dependency.workspaceId, async (client): Promise<DependencyAppendResult> => {
        // Take the session's steps first, then read the edges. The order is the
        // guarantee: two edge writes that both reach this line serialize here,
        // so the second one's read sees the first one's insert.
        await client.query(
          `select id from plan_steps
    where workspace_id = $1 and session_id = $2
    for update`,
          [dependency.workspaceId, dependency.sessionId],
        );

        const existing = await client.query<DependencyRow>(
          `select ${DEPENDENCY_COLUMNS}
     from step_dependencies
    where workspace_id = $1 and session_id = $2
    order by step_id, depends_on_step_id`,
          [dependency.workspaceId, dependency.sessionId],
        );
        const edges = existing.rows.map(toStoredDependency);

        // `exists` before `cycle`, matching the memory adapter: re-adding an
        // edge that is already stored is a duplicate, whatever the graph says.
        if (
          edges.some(
            (edge) =>
              edge.stepId === dependency.stepId &&
              edge.dependsOnStepId === dependency.dependsOnStepId,
          )
        ) {
          return "exists";
        }
        if (createsCycle(edges)) {
          return "cycle";
        }

        const inserted = await client.query<{ id: string }>(
          `insert into step_dependencies (id, workspace_id, session_id, step_id, depends_on_step_id, created_at)
values ($1, $2, $3, $4, $5, $6)
on conflict (step_id, depends_on_step_id) do nothing
returning id`,
          [
            nextId(),
            dependency.workspaceId,
            dependency.sessionId,
            dependency.stepId,
            dependency.dependsOnStepId,
            dependency.createdAt,
          ],
        );
        // A conflict here would mean an edge appeared between the read and the
        // insert, which the lock above rules out; reporting it as `exists` keeps
        // that unrepresentable case honest instead of throwing.
        return inserted.rowCount === 1 ? "added" : "exists";
      }),

    removeDependency: async (workspaceId, sessionId, stepId, dependsOnStepId) => {
      await inWorkspace(pool, workspaceId, (client) =>
        client.query(
          `delete from step_dependencies
    where workspace_id = $1 and session_id = $2 and step_id = $3 and depends_on_step_id = $4`,
          [workspaceId, sessionId, stepId, dependsOnStepId],
        ),
      );
    },
  };
};
