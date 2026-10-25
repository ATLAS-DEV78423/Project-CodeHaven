import {
  type LaneId,
  laneIdSchema,
  type PlanStepId,
  planStepIdSchema,
  type SessionId,
  sessionIdSchema,
} from "@codehaven/contracts";
import { allowedFor, type ServiceActor } from "./authorization.ts";
import type {
  MembershipPort,
  PlanPort,
  PlanStepState,
  SessionPort,
  StoredPlanStep,
  StoredStepDependency,
} from "./ports.ts";

/**
 * The plan service: steps and the edges between them.
 *
 * TWO DECISIONS THIS FILE EXISTS TO MAKE
 *
 * 1. **A stale write is never applied.** Every update carries the version the
 *    caller read. The write is a compare-and-set at the port, and a lost race
 *    comes back as `version_conflict` carrying the row that won — not as a
 *    silent overwrite, and not as a bare 409 that forces a blind re-read. The
 *    product rule is "no silent overwrite; conflicts preserve both sides", and a
 *    conflict response with no current state cannot preserve anything.
 *
 * 2. **Cycles are refused before they exist.** `step_dependencies` refuses a
 *    self-edge at the constraint level, but not a cycle: detecting one needs a
 *    walk of the whole graph, and a trigger doing that under row-level security
 *    is the recursion trap migration 0005 records for `workspaces`. So the check
 *    lives here, where the entire edge set is visible in one read.
 *
 *    The walk is NOT done here. `wouldCreateCycle` is the rule, but the read it
 *    needs and the insert that follows it have to be one step or two concurrent
 *    requests adding opposite edges could each pass the walk and together form a
 *    cycle. So the rule is passed to the port, which evaluates it inside the
 *    transaction that inserts the edge — a lock on the session's steps in
 *    Postgres, a single synchronous step in memory. A second definition of
 *    "cycle" in SQL was the alternative, and two definitions of one rule is how
 *    they end up disagreeing.
 *
 * NO AUDIT TRAIL HERE, ON PURPOSE
 *
 * Session creation, ending and participant changes are audited because they
 * decide who may do what. A plan edit is content, and it belongs in the durable
 * activity log (D4) with every other change a peer needs to see. Writing it to
 * both would put one fact in two append-only tables with different retention.
 *
 * NO DELETE, ON PURPOSE
 *
 * A step is retired by setting its state to `abandoned`. The state enum has that
 * value precisely so a plan can record what was intended and then not done —
 * deleting the row would erase the intent, which is the part worth keeping.
 */

export type PlanRejection =
  | "forbidden"
  | "not_found"
  | "invalid"
  | "session_closed"
  | "already_exists"
  /** The caller's version is stale. `current` carries the row that won. */
  | "version_conflict"
  /** The proposed edge would close a cycle. */
  | "cycle";

export type PlanOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly reason: PlanRejection;
      /** Present only for `version_conflict`: what the plan looks like now. */
      readonly current?: StoredPlanStep;
    };

/** The plan of one session: its steps in order, and the edges between them. */
export type PlanView = {
  readonly steps: readonly StoredPlanStep[];
  readonly dependencies: readonly StoredStepDependency[];
};

export type PlanRef = ServiceActor & { readonly sessionId: SessionId };

export type CreateStepInput = PlanRef & {
  readonly stepId: PlanStepId;
  readonly title: string;
  /** Appended to the end when absent. Duplicate ordinals are allowed; order is `(ordinal, id)`. */
  readonly ordinal?: number;
  readonly laneId?: LaneId;
};

export type UpdateStepInput = PlanRef & {
  readonly stepId: PlanStepId;
  readonly expectedVersion: number;
  readonly title?: string;
  readonly state?: string;
  readonly ordinal?: number;
};

export type DependencyInput = PlanRef & {
  readonly stepId: PlanStepId;
  readonly dependsOnStepId: PlanStepId;
};

export type CollaborationPlanService = {
  readonly readPlan: (input: PlanRef) => Promise<PlanOutcome<PlanView>>;
  readonly createStep: (input: CreateStepInput) => Promise<PlanOutcome<StoredPlanStep>>;
  readonly updateStep: (input: UpdateStepInput) => Promise<PlanOutcome<StoredPlanStep>>;
  readonly addDependency: (
    input: DependencyInput,
  ) => Promise<PlanOutcome<StoredStepDependency>>;
  readonly removeDependency: (input: DependencyInput) => Promise<PlanOutcome<PlanView>>;
};

export type CollaborationPlanServiceOptions = {
  readonly plan: PlanPort;
  readonly sessions: SessionPort;
  readonly memberships: MembershipPort;
  readonly now: () => Date;
};

const ok = <T>(value: T): PlanOutcome<T> => ({ ok: true, value });
const refuse = <T>(reason: PlanRejection): PlanOutcome<T> => ({ ok: false, reason });

const PLAN_STATES: readonly PlanStepState[] = [
  "pending",
  "in_progress",
  "done",
  "blocked",
  "abandoned",
];

const isPlanState = (value: string): value is PlanStepState =>
  (PLAN_STATES as readonly string[]).includes(value);

const TITLE_MAX = 500;

/**
 * Whether adding `step -> dependsOn` would close a cycle.
 *
 * The edge means "step cannot start until dependsOn is done", so the question is
 * whether `dependsOn` already (transitively) depends on `step`. A walk from
 * `dependsOn` along its own dependencies that reaches `step` proves it. A
 * self-edge is a cycle of length one and is refused here as well as by the
 * table's check, so the caller gets one answer instead of two.
 *
 * The walk is iterative and tracks visited nodes: the graph is small, but a
 * recursive version on a malformed graph is a stack overflow rather than an
 * error, and this runs on caller-supplied edges.
 */
export const wouldCreateCycle = (
  dependencies: readonly StoredStepDependency[],
  stepId: PlanStepId,
  dependsOnStepId: PlanStepId,
): boolean => {
  if (stepId === dependsOnStepId) {
    return true;
  }
  const dependsOn = new Map<string, string[]>();
  for (const edge of dependencies) {
    const list = dependsOn.get(edge.stepId) ?? [];
    list.push(edge.dependsOnStepId);
    dependsOn.set(edge.stepId, list);
  }

  const seen = new Set<string>();
  const stack = [dependsOnStepId as string];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (current === stepId) {
      return true;
    }
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    for (const next of dependsOn.get(current) ?? []) {
      stack.push(next);
    }
  }
  return false;
};

export const createCollaborationPlanService = (
  options: CollaborationPlanServiceOptions,
): CollaborationPlanService => {
  const { plan, sessions, memberships } = options;
  const nowIso = (): string => options.now().toISOString();

  const allowed = (input: PlanRef, action: "plan.read" | "plan.update"): Promise<boolean> =>
    allowedFor(memberships, input, action, "plan");

  /** The session, if it exists in this workspace. Absent and foreign are one answer. */
  const openSession = async (input: PlanRef) => {
    if (!sessionIdSchema.safeParse(input.sessionId).success) {
      return undefined;
    }
    return sessions.findSession(input.workspaceId, input.sessionId);
  };

  const view = async (input: PlanRef): Promise<PlanView> => ({
    steps: await plan.listSteps(input.workspaceId, input.sessionId),
    dependencies: await plan.listDependencies(input.workspaceId, input.sessionId),
  });

  const readPlan = async (input: PlanRef): Promise<PlanOutcome<PlanView>> => {
    if (!(await allowed(input, "plan.read"))) {
      return refuse("forbidden");
    }
    const session = await openSession(input);
    if (session === undefined) {
      return refuse("not_found");
    }
    return ok(await view(input));
  };

  const createStep = async (input: CreateStepInput): Promise<PlanOutcome<StoredPlanStep>> => {
    if (!(await allowed(input, "plan.update"))) {
      return refuse("forbidden");
    }
    if (!planStepIdSchema.safeParse(input.stepId).success) {
      return refuse("invalid");
    }
    if (typeof input.title !== "string" || input.title.length < 1 || input.title.length > TITLE_MAX) {
      return refuse("invalid");
    }
    if (
      input.ordinal !== undefined &&
      (!Number.isInteger(input.ordinal) || input.ordinal < 0)
    ) {
      return refuse("invalid");
    }
    if (input.laneId !== undefined && !laneIdSchema.safeParse(input.laneId).success) {
      return refuse("invalid");
    }

    const session = await openSession(input);
    if (session === undefined) {
      return refuse("not_found");
    }
    if (session.state !== "open") {
      return refuse("session_closed");
    }

    // Appended to the end when the caller does not say where. Two concurrent
    // appends may pick the same ordinal; that is allowed, because the order is
    // `(ordinal, id)` and therefore still total.
    const ordinal =
      input.ordinal ??
      (await plan.listSteps(input.workspaceId, input.sessionId)).reduce(
        (highest, step) => Math.max(highest, step.ordinal + 1),
        0,
      );

    const at = nowIso();
    const step: StoredPlanStep = {
      stepId: input.stepId,
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      ordinal,
      title: input.title,
      state: "pending",
      version: 1,
      createdBy: input.actorUserId,
      createdAt: at,
      updatedAt: at,
      ...(input.laneId === undefined ? {} : { laneId: input.laneId }),
    };

    if (!(await plan.createStep(step))) {
      return refuse("already_exists");
    }
    return ok(step);
  };

  const updateStep = async (input: UpdateStepInput): Promise<PlanOutcome<StoredPlanStep>> => {
    if (!(await allowed(input, "plan.update"))) {
      return refuse("forbidden");
    }
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
      return refuse("invalid");
    }
    if (input.state !== undefined && !isPlanState(input.state)) {
      return refuse("invalid");
    }
    if (
      input.title !== undefined &&
      (typeof input.title !== "string" || input.title.length < 1 || input.title.length > TITLE_MAX)
    ) {
      return refuse("invalid");
    }
    if (
      input.ordinal !== undefined &&
      (!Number.isInteger(input.ordinal) || input.ordinal < 0)
    ) {
      return refuse("invalid");
    }
    if (
      input.title === undefined &&
      input.state === undefined &&
      input.ordinal === undefined
    ) {
      // An update that changes nothing is a caller bug, not a no-op: it would
      // still bump the version and invalidate every other client's token.
      return refuse("invalid");
    }

    const session = await openSession(input);
    if (session === undefined) {
      return refuse("not_found");
    }
    if (session.state !== "open") {
      return refuse("session_closed");
    }

    const stored = await plan.findStep(input.workspaceId, input.stepId);
    if (stored === undefined || stored.sessionId !== input.sessionId) {
      return refuse("not_found");
    }

    // The merged next row, version included. The port writes it whole or not at
    // all, so a merge bug cannot half-apply.
    const next: StoredPlanStep = {
      ...stored,
      title: input.title ?? stored.title,
      state: input.state === undefined ? stored.state : input.state,
      ordinal: input.ordinal ?? stored.ordinal,
      version: input.expectedVersion + 1,
      updatedAt: nowIso(),
    };

    const written = await plan.replaceStep(next, input.expectedVersion);
    if (written === undefined) {
      // Someone else wrote between the read and the write. Re-read so the
      // response carries what actually won, not what we saw before the race.
      const current = await plan.findStep(input.workspaceId, input.stepId);
      return {
        ok: false,
        reason: "version_conflict",
        ...(current === undefined ? {} : { current }),
      };
    }
    return ok(written);
  };

  const addDependency = async (
    input: DependencyInput,
  ): Promise<PlanOutcome<StoredStepDependency>> => {
    if (!(await allowed(input, "plan.update"))) {
      return refuse("forbidden");
    }
    if (
      !planStepIdSchema.safeParse(input.stepId).success ||
      !planStepIdSchema.safeParse(input.dependsOnStepId).success
    ) {
      return refuse("invalid");
    }

    const session = await openSession(input);
    if (session === undefined) {
      return refuse("not_found");
    }
    if (session.state !== "open") {
      return refuse("session_closed");
    }

    // Both ends must be steps of THIS session. A step id from another session is
    // `not_found`, which also stops this from being a cross-session probe.
    const step = await plan.findStep(input.workspaceId, input.stepId);
    const dependsOn = await plan.findStep(input.workspaceId, input.dependsOnStepId);
    if (
      step === undefined ||
      dependsOn === undefined ||
      step.sessionId !== input.sessionId ||
      dependsOn.sessionId !== input.sessionId
    ) {
      return refuse("not_found");
    }

    const dependencies = await plan.listDependencies(input.workspaceId, input.sessionId);
    // Read here for the fast answer, and again inside the port's transaction for
    // the authoritative one. This read cannot be the decision: an edge added by
    // someone else between it and the insert would be invisible to it. It exists
    // so the common refusal does not take a lock.
    if (wouldCreateCycle(dependencies, input.stepId, input.dependsOnStepId)) {
      return refuse("cycle");
    }

    const edge: StoredStepDependency = {
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      stepId: input.stepId,
      dependsOnStepId: input.dependsOnStepId,
      createdAt: nowIso(),
    };
    // The port re-evaluates the same rule under its lock and inserts in the same
    // step, so two opposite edges cannot both pass.
    const appended = await plan.addDependency(edge, (existing) =>
      wouldCreateCycle(existing, input.stepId, input.dependsOnStepId),
    );
    if (appended === "cycle") {
      return refuse("cycle");
    }
    if (appended === "exists") {
      return refuse("already_exists");
    }
    return ok(edge);
  };

  const removeDependency = async (input: DependencyInput): Promise<PlanOutcome<PlanView>> => {
    if (!(await allowed(input, "plan.update"))) {
      return refuse("forbidden");
    }
    const session = await openSession(input);
    if (session === undefined) {
      return refuse("not_found");
    }
    if (session.state !== "open") {
      return refuse("session_closed");
    }
    // Idempotent: an edge that is not there is already what the caller asked for.
    await plan.removeDependency(
      input.workspaceId,
      input.sessionId,
      input.stepId,
      input.dependsOnStepId,
    );
    return ok(await view(input));
  };

  return { readPlan, createStep, updateStep, addDependency, removeDependency };
};
