import { readActivity, readMembers, readPresence, readRepository, readSessions, listSnapshots } from "../../lib/api.ts";
import { SessionError } from "../../lib/http.ts";
import { describe } from "../../lib/session.ts";
import { readSessionPage } from "../session/session-data.ts";
import type { DashboardData, ActivityEntry, HealthRow, NeedEntry } from "./data.ts";

export type DashboardReadState =
  | { readonly status: "loading" }
  | { readonly status: "signed-out" | "no-workspace" | "no-sessions" }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "loaded"; readonly data: DashboardData; readonly shape: boolean };

const textPayload = (payload: unknown): string => {
  if (typeof payload !== "object" || payload === null) return "";
  const summary = (payload as { summary?: unknown }).summary;
  return typeof summary === "string" ? summary : "";
};

const activityKind = (type: string): ActivityEntry["kind"] => {
  if (type.includes("snapshot")) return "snapshot";
  if (type.includes("lane")) return "lane";
  if (type.includes("session")) return "session";
  return "comment";
};

const repositoryDisplay = (remoteUrl: string | undefined): string => {
  if (remoteUrl === undefined) return "Not linked";
  return /^[^/]+\/[^/]+\/[^/]+$/.test(remoteUrl) && !remoteUrl.startsWith("/") &&
    !/^[a-z]:/i.test(remoteUrl) && !remoteUrl.includes("\\")
    ? remoteUrl
    : "Linked locally";
};

export const readDashboard = async (): Promise<DashboardReadState> => {
  const page = await readSessionPage();
  if (page.status !== "loaded") return page;
  try {
    const [activity, presenceResult, memberResult, repositoryResult, sessionsResult, snapshots] = await Promise.all([
      readActivity(page.workspace.workspaceId),
      readPresence(page.workspace.workspaceId),
      readMembers(page.workspace.workspaceId),
      readRepository(page.workspace.workspaceId),
      readSessions(page.workspace.workspaceId),
      Promise.all(page.lanes.filter(({ lane }) => lane.actorId !== page.workspace.userId)
        .map(({ lane }) => listSnapshots(page.workspace.workspaceId, page.session.sessionId, lane.laneId))),
    ]);
    const now = Date.now();
    const activePresence = presenceResult.presence.filter((entry) => Date.parse(entry.expiresAt) > now);
    const incoming = snapshots.flatMap((result) => result.snapshots).filter((snapshot) => snapshot.state === "published");
    const activityEntries: ActivityEntry[] = activity.events.map((event) => {
      const summary = textPayload(event.payload);
      return {
        id: event.eventId,
        kind: activityKind(event.type),
        time: event.occurredAt,
        parts: [
          { text: event.type.replaceAll("_", " "), strong: true },
          ...(event.laneId ? [{ text: ` · lane ${event.laneId}` }] : []),
          ...(summary ? [{ text: ` · ${summary}` }] : []),
        ],
      };
    });
    const needs: NeedEntry[] = incoming.map((snapshot) => ({
      id: snapshot.snapshotId, kind: "diff", title: `Snapshot from ${snapshot.laneId}`,
      detail: `Commit ${snapshot.commit} is awaiting review.`,
      action: { label: "Review", route: "/incoming-changes" },
    }));
    const repository = repositoryDisplay(repositoryResult.repository?.remoteUrl);
    const health: HealthRow[] = [
      { label: "Repository", value: repository },
      { label: "Presence", value: `${activePresence.length} active leases` },
      { label: "Members", value: `${memberResult.members.length} members` },
      ...(snapshots.flatMap((result) => result.snapshots).length ? [{ label: "Snapshots", value: `${snapshots.flatMap((result) => result.snapshots).length} recorded` }] : []),
    ];
    const branch = page.lanes.find(({ lane }) => lane.worktree)?.lane.worktree?.branch ?? repositoryResult.repository?.defaultBranch ?? "Unknown";
    const data: DashboardData = {
      workspace: {
        name: page.workspace.name, slug: page.workspace.workspaceId, role: page.workspace.role,
        repository, members: memberResult.members.length, branch,
      },
      metrics: [
        { label: "Open sessions", value: sessionsResult.sessions.filter((session) => session.state === "open").length, detail: "Open sessions", trend: [] },
        { label: "Active lanes", value: page.lanes.filter(({ lane }) => lane.coordinationState === "active").length, detail: "Active in this session", trend: [] },
        { label: "Incoming changes", value: incoming.length, detail: "Published snapshots", trend: [], accent: incoming.length > 0 },
        { label: "Members", value: memberResult.members.length, detail: "Workspace members", trend: [] },
      ],
      events: [], lanes: [], activity: activityEntries, needs, health,
    };
    return { status: "loaded", data, shape: true };
  } catch (error) {
    if (error instanceof SessionError && (error.code === "no_session" || error.code === "unauthorized")) return { status: "signed-out" };
    return { status: "refused", message: describe(error) };
  }
};
