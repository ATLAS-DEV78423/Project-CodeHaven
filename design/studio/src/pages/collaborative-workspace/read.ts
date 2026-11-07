import { readActivity, readMembers, readPresence, type ActivityEntry, type Member, type PresenceEntry } from "../../lib/api.ts";
import { readSessionPage, type SessionPageState } from "../session/session-data.ts";

export type CollaborativeWorkspaceState =
  | { readonly status: "loading" }
  | Extract<SessionPageState, { status: "signed-out" | "no-workspace" | "no-sessions" | "refused" }>
  | { readonly status: "loaded"; readonly sessionPage: Extract<SessionPageState, { status: "loaded" }>; readonly presence: readonly PresenceEntry[]; readonly activity: readonly ActivityEntry[]; readonly members: readonly Member[] };

export const readCollaborativeWorkspace = async (): Promise<CollaborativeWorkspaceState> => {
  const sessionPage = await readSessionPage();
  if (sessionPage.status !== "loaded") return sessionPage;
  try {
    const [presence, activity, members] = await Promise.all([
      readPresence(sessionPage.workspace.workspaceId),
      readActivity(sessionPage.workspace.workspaceId),
      readMembers(sessionPage.workspace.workspaceId),
    ]);
    return { status: "loaded", sessionPage, presence: presence.presence, activity: activity.events, members: members.members };
  } catch {
    return { status: "refused", message: "The workspace collaboration data was refused or could not be loaded." };
  }
};
