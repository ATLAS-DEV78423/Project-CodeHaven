import { describe, expect, it } from "vitest";
import { renderToText } from "../render.tsx";
import { CollaborativeWorkspaceView, type CollaborativeWorkspaceState } from "../../src/pages/CollaborativeWorkspace.tsx";

const lane = {
  laneId: "lane-codex", sessionId: "session-1", actorId: "user-1", providerId: "codex" as const,
  capabilities: { structuredEvents: true, approvals: true, cancellation: true, resume: true, hooks: true, modelSelection: true, transcriptExport: true, localOnly: true as const, memoryContext: true, structuredMemoryProposals: true },
  agentStatus: "working" as const, coordinationState: "active" as const, joinedAt: "2026-11-07T10:00:00Z",
  worktree: { label: "feature/session", branch: "feature/session", baseCommit: "abc123", state: "ready" as const },
};

const loaded = (overrides: Partial<Extract<CollaborativeWorkspaceState, { status: "loaded" }>> = {}): CollaborativeWorkspaceState => ({
  status: "loaded",
  sessionPage: {
    status: "loaded",
    workspace: { workspaceId: "workspace-1", name: "CodeHaven", role: "owner", userId: "user-1" },
    session: { sessionId: "session-1", workspaceId: "workspace-1", goal: "Ship collaboration", baseCommit: "base1", state: "open", createdBy: "user-1", createdAt: "2026-11-07T09:00:00Z" },
    lanes: [{ lane, events: [{ eventId: "event-1", runId: "run-1", runSequence: 1, laneSequence: 1, type: "progress_summary", agentState: "running", occurredAt: "2026-11-07T10:01:00Z", recordedAt: "2026-11-07T10:01:00Z", detail: "Building the shared view" }] }],
    planSteps: [{ stepId: "step-1", sessionId: "session-1", ordinal: 1, title: "Build shared view", state: "in_progress", version: 1, createdBy: "user-1", createdAt: "2026-11-07T09:30:00Z", updatedAt: "2026-11-07T10:00:00Z", laneId: "lane-codex" }],
  },
  presence: [{ userId: "user-1", seenAt: "2026-11-07T10:00:00Z", expiresAt: "2026-11-07T10:10:00Z", sessionId: "session-1" }],
  activity: [],
  members: [{ userId: "user-1", role: "owner", displayName: "Morgan", email: null, joinedAt: null }],
  ...overrides,
});

describe("collaborative workspace", () => {
  it("renders real lane, assigned plan, provider, worktree, event and live presence", () => {
    const text = renderToText(<CollaborativeWorkspaceView state={loaded()} now={Date.parse("2026-11-07T10:05:00Z")} />);
    for (const value of ["CodeHaven", "Ship collaboration", "Morgan", "lane-codex", "codex", "working", "feature/session", "Build shared view", "Building the shared view", "Online", "Design-only diagram"]) expect(text).toContain(value);
  });

  it("does not treat an expired presence lease as online", () => {
    const text = renderToText(<CollaborativeWorkspaceView state={loaded()} now={Date.parse("2026-11-07T10:11:00Z")} />);
    expect(text).toContain("Offline");
    expect(text).not.toContain("Online");
  });

  it("labels extra lanes beyond the two visual slots", () => {
    const state = loaded();
    if (state.status !== "loaded" || state.sessionPage.status !== "loaded") throw new Error("fixture expected loaded");
    const expanded = { ...state, sessionPage: { ...state.sessionPage, lanes: [...state.sessionPage.lanes, { lane: { ...lane, laneId: "lane-second", providerId: "opencode" as const }, events: [] }, { lane: { ...lane, laneId: "lane-extra", providerId: "generic" as const }, events: [] }] } };
    expect(renderToText(<CollaborativeWorkspaceView state={expanded} now={Date.parse("2026-11-07T10:05:00Z")} />)).toContain("1 additional lane");
  });

  it("renders loading, missing session, signed-out and refusal states", () => {
    for (const [state, message] of [
      [{ status: "loading" }, "Loading collaborative workspace"],
      [{ status: "no-sessions" }, "No session is available"],
      [{ status: "signed-out" }, "Sign in"],
      [{ status: "no-workspace" }, "No workspace is selected"],
      [{ status: "refused", message: "Workspace access denied" }, "Workspace access denied"],
    ] as const) expect(renderToText(<CollaborativeWorkspaceView state={state as CollaborativeWorkspaceState} now={0} />)).toContain(message);
  });

  it("contains no unlabelled Alex/Sarah fixture values", () => {
    const text = renderToText(<CollaborativeWorkspaceView state={loaded()} now={Date.parse("2026-11-07T10:05:00Z")} />);
    expect(text).toContain("Design-only diagram");
    expect(text).not.toContain("Alex");
    expect(text).not.toContain("Sarah");
    expect(text).not.toContain("Central memory");
    expect(text).not.toContain("24 memories");
  });
});
