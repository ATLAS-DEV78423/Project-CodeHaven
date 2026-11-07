import { describe, expect, it, vi } from "vitest";
import { renderToHtml, renderToText } from "../render.tsx";
import { Dashboard } from "../../src/pages/Dashboard.tsx";
import type { DashboardData } from "../../src/pages/dashboard/data.ts";
import { readDashboard } from "../../src/pages/dashboard/read.ts";
import type { DashboardReadState } from "../../src/pages/dashboard/read.ts";
import { StatCardLine } from "../../src/pages/dashboard/StatCardLine.tsx";

vi.mock("../../src/pages/session/session-data.ts", () => ({
  readSessionPage: vi.fn(async () => ({ status: "loaded", workspace: { workspaceId: "w-1", name: "Ledger", role: "owner" }, session: { sessionId: "s-1" }, lanes: [], planSteps: [] })),
}));
vi.mock("../../src/lib/api.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/lib/api.ts")>(),
  readActivity: vi.fn(async () => ({ events: [] })),
  readPresence: vi.fn(async () => ({ presence: [] })),
  readMembers: vi.fn(async () => ({ members: [] })),
  readRepository: vi.fn(async () => ({ repository: null })),
  readSessions: vi.fn(async () => ({ sessions: [] })),
  listSnapshots: vi.fn(async () => ({ snapshots: [] })),
}));

const WIRED: DashboardData = {
  workspace: { name: "Ledger", slug: "ledger", role: "owner", repository: "ledger.git", members: 2, branch: "trunk" },
  metrics: [
    { label: "Open sessions", value: 1, detail: "Open sessions", trend: [] },
    { label: "Active lanes", value: 1, detail: "Active in this session", trend: [] },
    { label: "Incoming changes", value: 1, detail: "Published snapshots", trend: [], accent: true },
    { label: "Members", value: 2, detail: "Workspace members", trend: [] },
  ],
  events: [9, 9, 9, 9], lanes: [{ name: "probe-lane", values: [5, 5], tone: "success" }],
  activity: [{ id: "event-1", kind: "lane", time: "10:00", parts: [{ text: "lane_status_changed", strong: true }, { text: " · lane lane-1" }] }],
  needs: [{ id: "snap-1", kind: "diff", title: "Snapshot from lane-1", detail: "Commit abc123 is awaiting review.", action: { label: "Review", route: "/incoming-changes" } }],
  health: [{ label: "Repository", value: "ledger.git" }, { label: "Presence", value: "1 active leases" }],
};
const loaded: DashboardReadState = { status: "loaded", data: WIRED, shape: true };

describe("dashboard", () => {
  it("keeps the editor frame and responsive four metric grid", () => {
    const html = renderToHtml(<Dashboard shape />);
    expect(html).toContain("codehaven");
    expect(html).toContain("acme-api");
    for (const value of ["Open sessions", "Active lanes", "Incoming changes", "Members", "one started 14m ago", "2 running, 1 waiting", "needs your review", "1 owner, 3 editors"]) expect(html).toContain(value);
    for (const step of ["grid-cols-1", "sm:grid-cols-2", "xl:grid-cols-4"]) expect(html).toContain(step);
  });

  it("labels mock content wherever its numbers or names could be misread", () => {
    const mock = renderToText(<Dashboard shape />);
    expect(mock.match(/is a shape, not a read/gi)?.length).toBeGreaterThanOrEqual(5);
    expect(mock).toContain("Snapshot from ui-surface");
    expect(mock).toContain("Comment on lane backend-api");
    expect(renderToHtml(<Dashboard shape />)).not.toContain(">live<");
  });

  it("bare dashboard shows loading without fabricated workspace content", () => {
    const bare = renderToText(<Dashboard />);
    expect(bare).toContain("Loading workspace dashboard");
    expect(bare).not.toMatch(/Ada Lovelace|Grace Hopper|Acme API|Active lanes|awaiting a decision/);
    expect(bare).not.toContain("is a shape, not a read");
  });

  it("renders wired data even when shape is true, without disclaiming fed regions", () => {
    const text = renderToText(<Dashboard data={WIRED} shape />);
    expect(text).toContain("Ledger");
    expect(text).toContain("Snapshot from lane-1");
    expect(text).toContain("lane_status_changed");
    expect(text).not.toMatch(/Ada Lovelace|Grace Hopper|Acme API|awaiting a decision|3 lanes/);
    expect(text).not.toContain("shape, not a read: workspace identity");
    expect(text.match(/is a shape, not a read/gi)).toHaveLength(2);
    expect(renderToHtml(<Dashboard data={WIRED} />)).toContain(">live<");
  });

  it("shows empty needs state and draws caller-provided series", () => {
    const quiet = renderToText(<Dashboard data={{ ...WIRED, needs: [] }} />);
    expect(quiet).toContain("Nothing needs you");
    expect(quiet).not.toContain("Snapshot from lane-1");
    const html = renderToHtml(<Dashboard data={WIRED} />);
    expect(html).toContain("events per hour: 9, 9, 9, 9");
    expect(html).toContain("lanes over the session: probe-lane 5, 5");
  });

  it("renders loading, refusal, and no-session states", () => {
    expect(renderToText(<Dashboard state={{ status: "loading" }} />)).toContain("Loading workspace dashboard");
    expect(renderToText(<Dashboard state={{ status: "refused", message: "Access refused" }} />)).toContain("Access refused");
    expect(renderToText(<Dashboard state={{ status: "no-sessions" }} />)).toContain("No session is available");
    expect(renderToText(<Dashboard state={{ status: "signed-out" }} />)).toContain("Sign in to read");
    expect(renderToText(<Dashboard state={{ status: "no-workspace" }} />)).toContain("No workspace is selected");
  });

  it("does not expose unexpected server or path text from a rejected read", async () => {
    const { readActivity } = await import("../../src/lib/api.ts");
    vi.mocked(readActivity).mockRejectedValueOnce(new Error("C:\\private\\secret.txt server internals"));
    const state = await readDashboard();
    expect(state.status).toBe("refused");
    if (state.status === "refused") expect(state.message).not.toMatch(/private|secret\.txt|server internals/);
  });

  it("reads published snapshots from other lanes only", async () => {
    const { readSessionPage } = await import("../../src/pages/session/session-data.ts");
    const { listSnapshots } = await import("../../src/lib/api.ts");
    vi.mocked(readSessionPage).mockResolvedValueOnce({
      status: "loaded",
      workspace: { workspaceId: "w-1", userId: "user-1", name: "Ledger", role: "owner" },
      session: { sessionId: "s-1" },
      lanes: [
        { lane: { laneId: "own", actorId: "user-1" } },
        { lane: { laneId: "other", actorId: "user-2" } },
      ],
      planSteps: [],
    } as never);
    const snapshot = (snapshotId: string, laneId: string) => ({
      snapshotId, workspaceId: "w-1", sessionId: "s-1", laneId, baseCommit: "base", commit: "commit",
      tree: "tree", ref: "ref", authorId: "user-2", deviceId: "device", idempotencyKey: snapshotId,
      createdAt: "2026-01-01T00:00:00Z", state: "published" as const, reviewedBy: null,
      appliedLaneId: null, appliedResult: null, resolvedAt: null,
    });
    vi.mocked(listSnapshots).mockImplementation(async (_workspace, _session, laneId) => ({
      snapshots: [snapshot(`${laneId}-snapshot`, laneId)],
    }));

    const state = await readDashboard();

    expect(vi.mocked(listSnapshots).mock.calls.map(([, , laneId]) => laneId)).toEqual(["other"]);
    expect(state.status).toBe("loaded");
    if (state.status === "loaded") {
      expect(state.data.metrics.find(({ label }) => label === "Incoming changes")?.value).toBe(1);
      expect(state.data.needs.map(({ id }) => id)).toEqual(["other-snapshot"]);
    }
  });

  it.each([
    ["github.com/acme/api", "github.com/acme/api"],
    ["C:\\work\\acme\\api", "Linked locally"],
    ["/work/acme/api", "Linked locally"],
    ["work\\acme\\api", "Linked locally"],
  ])("shows repository identity safely for %s", async (remoteUrl, expected) => {
    const { readRepository } = await import("../../src/lib/api.ts");
    vi.mocked(readRepository).mockResolvedValueOnce({ repository: { remoteUrl } } as never);
    const state = await readDashboard();
    expect(state.status).toBe("loaded");
    if (state.status === "loaded") {
      expect(state.data.workspace.repository).toBe(expected);
      expect(state.data.health.find(({ label }) => label === "Repository")?.value).toBe(expected);
    }
  });
});

describe("a metric with no history", () => {
  it("draws no line at all, instead of a path with no moveto", () => {
    const html = renderToHtml(
      <StatCardLine values={[]} label="Events per hour" title="Events per hour" detail="No history yet" />,
    );
    expect(html).toContain("<svg");
    // The empty series produced `d=" L998 64 L2 64 Z"`, which the browser logs as
    // "attribute d: Expected moveto path command ('M' or 'm')" and draws nothing.
    expect(html).not.toMatch(/d="\s/);
  });
});
