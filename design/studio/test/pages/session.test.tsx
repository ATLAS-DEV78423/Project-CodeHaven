import { describe, expect, it } from "vitest";
import { renderToText } from "../render.tsx";
import { SessionSurface } from "../../src/pages/Session.tsx";
import type { SessionPageState } from "../../src/pages/session/session-data.ts";

type LoadedState = Extract<SessionPageState, { status: "loaded" }>;
const loaded = (overrides: Partial<LoadedState> = {}): LoadedState => ({
  status: "loaded",
  workspace: { workspaceId: "workspace-1", name: "CodeHaven", role: "owner", userId: "user-1" },
  session: {
    sessionId: "session-1", workspaceId: "workspace-1", goal: "Ship the browser activity signal",
    baseCommit: "abc123", state: "open", createdBy: "user-1", createdAt: "2026-11-07T10:00:00.000Z",
  },
  lanes: [{
    lane: {
      laneId: "lane-1", sessionId: "session-1", actorId: "user-1", providerId: "codex",
      capabilities: { structuredEvents: true, approvals: true, cancellation: true, resume: true, hooks: true,
        modelSelection: true, transcriptExport: false, localOnly: true, memoryContext: false, structuredMemoryProposals: false },
      agentStatus: "working", coordinationState: "active", joinedAt: "2026-11-07T10:01:00.000Z",
      worktree: { label: "web-activity", branch: "feature/web-activity", baseCommit: "abc123", state: "ready" },
    },
    events: [{
      eventId: "event-1", runId: "run-1", runSequence: 1, laneSequence: 1,
      type: "browser_activity", browserActivity: "started", agentState: "running",
      occurredAt: "2026-11-07T10:02:00.000Z", recordedAt: "2026-11-07T10:02:00.100Z", detail: "Opened documentation",
    }],
  }],
  planSteps: [{ stepId: "step-1", sessionId: "session-1", ordinal: 1, title: "Render durable lane events",
    state: "in_progress", version: 1, createdBy: "user-1", createdAt: "2026-11-07T10:00:00.000Z", updatedAt: "2026-11-07T10:00:00.000Z" }],
  ...overrides,
});

describe("the wired session surface", () => {
  it("renders the session, real lanes, plan and event details", () => {
    const text = renderToText(<SessionSurface state={loaded()} />);
    expect(text).toContain("Ship the browser activity signal");
    expect(text).toContain("lane-1");
    expect(text).toContain("codex");
    expect(text).toContain("working");
    expect(text).toContain("web-activity");
    expect(text).toContain("Render durable lane events");
    expect(text).toContain("Opened documentation");
    expect(text).toContain("Browsing the web");
    expect(text).toContain("opencode · codex · claude-code · generic");
  });

  it("clears the browsing badge when the last browser activity finished", () => {
    const lane = loaded().lanes[0];
    const state = loaded({ lanes: [{
      ...lane, events: [
        { ...lane.events[0], browserActivity: "started" },
        { ...lane.events[0], eventId: "event-2", laneSequence: 2, browserActivity: "finished" },
      ],
    }] });
    expect(renderToText(<SessionSurface state={state} />)).not.toContain("Browsing the web");
  });

  it("shows the browsing badge when browser activity is in the returned tail page", () => {
    const lane = loaded().lanes[0];
    const state = loaded({ lanes: [{ ...lane, events: [
      { ...lane.events[0], eventId: "tail-event", laneSequence: 501, browserActivity: "started" },
    ] }] });
    expect(renderToText(<SessionSurface state={state} />)).toContain("Browsing the web");
  });

  it("explains empty event and plan reads without filling them with demo values", () => {
    const state = loaded({ lanes: [{ ...loaded().lanes[0], events: [] }], planSteps: [] });
    const text = renderToText(<SessionSurface state={state} />);
    expect(text).toContain("No lane events were returned");
    expect(text).toContain("No plan steps were returned");
    expect(text).not.toContain("3 files changed");
  });

  it("states when no workspace or session is available and renders refusal messages", () => {
    expect(renderToText(<SessionSurface state={{ status: "no-workspace" }} />)).toContain("No workspace is available");
    expect(renderToText(<SessionSurface state={{ status: "no-sessions" }} />)).toContain("No sessions were returned");
    expect(renderToText(<SessionSurface state={{ status: "refused", message: "Sign in to continue." }} />))
      .toContain("Sign in to continue.");
  });

  it("keeps the approval copy tied to the editor command", () => {
    const text = renderToText(<SessionSurface state={loaded()} />);
    expect(text).toContain("Approve the launch in the editor");
    expect(text).toContain("executable");
    expect(text).toContain("--full-auto");
    expect(text).toContain("Deny");
    expect(text).toContain("Review diff");
  });
});
