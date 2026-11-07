import {
  readLaneEvents,
  readLanes,
  readPlan,
  readSession,
  readSessions,
  resolveWorkspace,
  type ActiveWorkspace,
  type LaneEventRecord,
  type LaneRecord,
  type PlanStep,
  type SessionRecord,
} from "../../lib/api.ts";
import { SessionError } from "../../lib/http.ts";

export interface LaneWithEvents {
  readonly lane: LaneRecord;
  readonly events: readonly LaneEventRecord[];
}

export interface SessionPageData {
  readonly workspace: ActiveWorkspace;
  readonly session: SessionRecord;
  readonly lanes: readonly LaneWithEvents[];
  readonly planSteps: readonly PlanStep[];
}

export type SessionPageState =
  | { readonly status: "loading" }
  | { readonly status: "signed-out" }
  | { readonly status: "no-workspace" }
  | { readonly status: "no-sessions" }
  | { readonly status: "refused"; readonly message: string }
  | ({ readonly status: "loaded" } & SessionPageData);

const newestFirst = (left: SessionRecord, right: SessionRecord): number =>
  Date.parse(right.createdAt) - Date.parse(left.createdAt);

// Matches the server's LANE_EVENT_PAGE_LIMIT; Studio cannot import contracts.
const LANE_EVENT_PAGE_SIZE = 500;

export const readSessionPage = async (): Promise<SessionPageState> => {
  try {
    const workspace = await resolveWorkspace();
    if (workspace === null) return { status: "no-workspace" };

    const { sessions } = await readSessions(workspace.workspaceId);
    if (sessions.length === 0) return { status: "no-sessions" };
    const newest = [...sessions].sort(newestFirst);
    const session = newest.find((entry) => entry.state === "open") ?? newest[0];
    const [sessionView, { lanes }, plan] = await Promise.all([
      readSession(workspace.workspaceId, session.sessionId),
      readLanes(workspace.workspaceId, session.sessionId),
      readPlan(workspace.workspaceId, session.sessionId),
    ]);
    const laneViews = await Promise.all(lanes.map(async (lane) => {
      const probe = await readLaneEvents(workspace.workspaceId, session.sessionId, lane.laneId, { limit: 1 });
      const page = probe.latest > LANE_EVENT_PAGE_SIZE
        ? await readLaneEvents(workspace.workspaceId, session.sessionId, lane.laneId, {
          after: probe.latest - LANE_EVENT_PAGE_SIZE,
          limit: LANE_EVENT_PAGE_SIZE,
        })
        : await readLaneEvents(workspace.workspaceId, session.sessionId, lane.laneId, { limit: LANE_EVENT_PAGE_SIZE });
      return { lane, events: page.events };
    }));
    return { status: "loaded", workspace, session: sessionView.session, lanes: laneViews, planSteps: plan.steps };
  } catch (error) {
    if (error instanceof SessionError) {
      if (error.code === "no_session" || error.code === "unauthorized") return { status: "signed-out" };
      return { status: "refused", message: error.message };
    }
    return { status: "refused", message: "The session could not be loaded because the page encountered an unexpected error." };
  }
};

