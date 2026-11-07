import { describe, expect, it } from "vitest";
import { renderToHtml } from "./render.tsx";
import { IdeShell } from "../src/layouts/IdeShell.tsx";
import { CommandPalette } from "../src/ui/CommandPalette.tsx";
import { Dashboard } from "../src/pages/Dashboard.tsx";

// The studio's design surface paints the labelled mock through the `shape`
// prop; there is no silent default to fall back on, so the caller names it.
const dashboard = renderToHtml(<Dashboard shape />);

const frame = (activity: "settings" | "source" | "memory") =>
  renderToHtml(
    <IdeShell
      breadcrumb={["codehaven", "acme-api"]}
      activity={activity}
      sidebar={null}
      tabs={[{ id: "one", label: "One" }]}
      activeTab="one"
      statusLeft="Connected · 3 lanes · main"
      statusRight={<span>UTF-8</span>}
      tasks={[{ id: "snapshot", label: "Snapshot published", detail: "ui-surface", status: "done" }]}
    >
      body
    </IdeShell>,
  );

describe("editor chrome", () => {
  it("offers the command palette from the title bar", () => {
    expect(dashboard).toContain("⌘K");
    expect(dashboard).toContain("Open the command palette");
  });

  it("names the connection state in words, not only a dot", () => {
    expect(dashboard).toContain("Connected");
  });

  it("keeps the status bar's right-hand metadata", () => {
    expect(dashboard).toContain("UTF-8");
    expect(dashboard).toContain("TypeScript");
  });

  it("lists the pages as commands, grouped by where they live", () => {
    const html = renderToHtml(<CommandPalette open onOpenChange={() => {}} />);
    expect(html).toContain("Jump to a page");
    for (const label of ["Incoming changes", "Memory review", "Workspace settings", "Enter your code"]) {
      expect(html).toContain(label);
    }
    for (const group of ["Front door", "Onboarding", "Settings", "Account", "Editor"]) {
      expect(html).toContain(group);
    }
  });

  it("closes to nothing, so the frame carries no hidden palette", () => {
    expect(renderToHtml(<CommandPalette open={false} onOpenChange={() => {}} />)).toBe("");
  });

  it("marks the settings entry as current, so settings pages have an indicator", () => {
    expect(frame("settings")).toMatch(/<button[^>]*title="Settings"[^>]*aria-current="page"/);
  });

  it("gives the review surfaces an entry in the activity bar", () => {
    expect(frame("source")).toMatch(/<button[^>]*title="Source control"[^>]*aria-current="page"/);
    expect(frame("source")).toContain('title="Memory"');
    expect(frame("memory")).toMatch(/<button[^>]*title="Memory"[^>]*aria-current="page"/);
  });

  it("reports background work in the island without losing the status text", () => {
    const html = frame("source");
    expect(html).toContain("Snapshot published");
    expect(html).toContain("Connected · 3 lanes · main");
  });
});
