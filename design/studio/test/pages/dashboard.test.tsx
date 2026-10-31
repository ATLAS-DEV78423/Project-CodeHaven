import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Dashboard } from "../../src/pages/Dashboard.tsx";
import { DEFAULT_DASHBOARD } from "../../src/pages/dashboard/data.ts";

describe("dashboard", () => {
  const html = renderToHtml(<Dashboard />);

  it("keeps the editor frame", () => {
    expect(html).toContain("codehaven");
    expect(html).toContain("acme-api");
  });

  it("shows four metrics, each with a label and a detail", () => {
    for (const label of ["Open sessions", "Active lanes", "Incoming changes", "Members"]) {
      expect(html).toContain(label);
    }
    for (const detail of [
      "one started 14m ago",
      "2 running, 1 waiting",
      "needs your review",
      "1 owner, 3 editors",
    ]) {
      expect(html).toContain(detail);
    }
  });

  it("folds four into two at the width where the sidebar is still open", () => {
    for (const step of ["grid-cols-1", "sm:grid-cols-2", "xl:grid-cols-4"]) {
      expect(html).toContain(step);
    }
  });

  it("names the two things that need a person", () => {
    expect(html).toContain("Needs you");
    expect(html).toContain("Snapshot from ui-surface");
    expect(html).toContain("Comment on lane backend-api");
  });

  it("says so when nothing needs a person, instead of an empty card", () => {
    const quiet = renderToHtml(<Dashboard data={{ ...DEFAULT_DASHBOARD, needs: [] }} />);
    expect(quiet).toContain("Nothing needs you");
    expect(quiet).not.toContain("Snapshot from ui-surface");
  });

  it("draws the series it is handed, not one of its own", () => {
    const custom = renderToHtml(
      <Dashboard
        data={{
          ...DEFAULT_DASHBOARD,
          events: [9, 9, 9, 9],
          lanes: [{ name: "probe-lane", values: [5, 5], tone: "success" }],
        }}
      />,
    );
    expect(custom).toContain("events per hour: 9, 9, 9, 9");
    expect(custom).toContain("lanes over the session: probe-lane 5, 5");
    expect(custom).toContain("probe-lane");
  });
});
