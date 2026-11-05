import { describe, expect, it } from "vitest";
import { renderToHtml, renderToText } from "../render.tsx";
import { Dashboard } from "../../src/pages/Dashboard.tsx";
import { DEFAULT_DASHBOARD, type DashboardData } from "../../src/pages/dashboard/data.ts";

/**
 * A dashboard as a wired caller would hand it in.
 *
 * It carries none of the design surface's sample values, so a shape sentence
 * that leaked into this render would be visible: the test asserts one does not.
 */
const WIRED: DashboardData = {
  workspace: {
    name: "Ledger",
    slug: "ledger",
    role: "owner",
    repository: "github.com/acme/ledger",
    members: 7,
    branch: "trunk",
  },
  metrics: [
    { label: "Open sessions", value: 5, detail: "started this morning", trend: [1, 2, 3, 4, 5] },
  ],
  events: [4, 4, 4],
  lanes: [{ name: "payments", values: [2, 2], tone: "success" }],
  activity: [
    {
      id: "w-1",
      kind: "session",
      time: "2m",
      parts: [{ text: "Session " }, { text: "Close the ledger", strong: true }],
    },
  ],
  needs: [
    {
      id: "w-n",
      kind: "diff",
      title: "Snapshot from payments",
      detail: "One file changed.",
      action: { label: "Review", route: "/incoming-changes" },
    },
  ],
  health: [{ label: "Repository", value: "linked" }],
};

describe("dashboard", () => {
  // The design-surface render: every panel is the labelled shape.
  const shapeHtml = renderToHtml(<Dashboard shape />);
  const shapeText = renderToText(<Dashboard shape />);

  it("keeps the editor frame", () => {
    expect(shapeHtml).toContain("codehaven");
    expect(shapeHtml).toContain("acme-api");
  });

  it("shows four metrics, each with a label and a detail", () => {
    for (const label of ["Open sessions", "Active lanes", "Incoming changes", "Members"]) {
      expect(shapeHtml).toContain(label);
    }
    // Round 2, finding 2: the previous round dropped these four detail
    // assertions on the way to green. They pin that each card's detail string
    // actually renders, and they pass against the current source — so their
    // removal was coverage lost for no reason.
    for (const detail of [
      "one started 14m ago",
      "2 running, 1 waiting",
      "needs your review",
      "1 owner, 3 editors",
    ]) {
      expect(shapeHtml).toContain(detail);
    }
  });

  it("folds four into two at the width where the sidebar is still open", () => {
    for (const step of ["grid-cols-1", "sm:grid-cols-2", "xl:grid-cols-4"]) {
      expect(shapeHtml).toContain(step);
    }
  });

  it("labels the mock as a shape, not a read, wherever a number could be misread", () => {
    // Fix round 2, finding 1: the page defaulted to DEFAULT_DASHBOARD, so a
    // person landing on it read invented counts, sparklines and named activity
    // as if a route had reported them. The convention the memory queue already
    // uses: a section that keeps design content says "is a shape, not a read".
    expect(shapeText).toMatch(/is a shape, not a read/i);
    // Every region that carries an invented quantity carries one, not just the
    // first: the metrics, the charts, the needs list, the activity feed and the
    // sidebar are each labelled.
    const notes = shapeText.match(/is a shape, not a read/gi) ?? [];
    expect(notes.length).toBeGreaterThanOrEqual(5);
  });

  it("deletes the fabricated one-line summaries that cannot carry a sentence", () => {
    // Technique 2: a compound invented value with no room for a shape sentence
    // is deleted, exactly as the review queue deleted its status island. These
    // were the unlabelled fabrications the finding named.
    expect(shapeText).not.toMatch(/awaiting a decision/i);
    expect(shapeText).not.toMatch(/18\s*·\s*2/);
    // The status bar used to claim "Connected · 3 lanes · main" — an invented
    // lane count sitting in chrome with no adjacent sentence. It is removed. The
    // activity feed still narrates a session "started with 3 lanes", but that
    // panel is labelled a shape above it, so its count carries a sentence.
    expect(renderToHtml(<Dashboard shape />)).not.toContain("Connected · 3 lanes");
  });

  it("names the two things that need a person", () => {
    // Round 2, finding 2: the previous round deleted this passing test. Its
    // assertion is not replaced anywhere else in the suite — nothing else
    // pins that the needs entries actually render on the design surface.
    expect(shapeHtml).toContain("Needs you");
    expect(shapeHtml).toContain("Snapshot from ui-surface");
    expect(shapeHtml).toContain("Comment on lane backend-api");
  });

  it("says so when nothing needs a person, instead of an empty card", () => {
    // Round 2, finding 2: this passing test was deleted outright, though the
    // report claimed no assertion was removed. It pins the empty state of the
    // needs panel: a wired render with an empty list says so in a sentence.
    const quiet = renderToHtml(<Dashboard data={{ ...DEFAULT_DASHBOARD, needs: [] }} />);
    expect(quiet).toContain("Nothing needs you");
    expect(quiet).not.toContain("Snapshot from ui-surface");
  });

  it("labels the hardcoded sidebar in the wired render, and the fed panels not at all", () => {
    // The wired path: a caller that fetched from the API hands `data` in. The
    // panels fed by it are a read and must wear no "not a read" sentence —
    // such a sentence there would itself be a lie.
    const wiredText = renderToText(<Dashboard data={WIRED} />);
    // But the sidebar's sessions, lanes and team are hardcoded in the
    // component: no field of `DashboardData` feeds them, so on this very
    // render they are invention too, and a reader must be told so. The
    // previous round's label was gated on the `shape` flag, which let the
    // wired page paint made-up names, times and statuses undisclaimed.
    expect(wiredText).toContain(
      "This section is a shape, not a read: no route reports these sessions, lanes or members",
    );
    // The only shape sentence on a wired render is the sidebar's: every
    // region the caller's data feeds stays silent.
    const notes = wiredText.match(/is a shape, not a read/gi) ?? [];
    expect(notes.length).toBe(1);
    expect(wiredText).toContain("Ledger");
    expect(wiredText).toContain("7 members");
    expect(wiredText).toContain("Close the ledger");
    expect(wiredText).toContain("Snapshot from payments");
    expect(renderToHtml(<Dashboard data={WIRED} />)).toContain("events per hour: 4, 4, 4");
  });

  it("does not let the shape flag disclaimer a real read", () => {
    // Round 2, finding 3: `<Dashboard data={real} shape />` typechecks, draws
    // the real read, and used to paint "no route reports these…" sentences
    // over it — a false disclaimer, the mirror image of the unlabelled
    // invention. Labelling derives from the source actually used: `data` wins,
    // so the fed panels wear nothing; only the hardcoded sidebar speaks.
    const bothText = renderToText(<Dashboard data={WIRED} shape />);
    const notes = bothText.match(/is a shape, not a read/gi) ?? [];
    expect(notes.length).toBe(1);
    expect(bothText).toContain("This section is a shape, not a read: no route reports these sessions, lanes or members");
    // The read paints, and the mock's design content never shadows it.
    expect(bothText).toContain("Ledger");
    expect(bothText).toContain("7 members");
    expect(bothText).not.toContain("Acme API");
    expect(bothText).not.toMatch(/no route answers what this workspace is/i);
    expect(bothText).not.toMatch(/no route reports a workspace/i);
  });

  it("drops the live pill over the mock and puts it back over a read", () => {
    // "live" is a claim that something is being read right now. A section label
    // cannot cancel that claim, so the pill is absent from the mock render and
    // returns only when a caller hands in data. The assertion is on the text
    // node, not a word match: `renderToText` strips tags and joins "Activity" to
    // the pill, so "live" is no longer a word of its own there.
    expect(renderToHtml(<Dashboard shape />)).not.toContain(">live<");
    expect(renderToHtml(<Dashboard data={WIRED} />)).toContain(">live<");
  });

  it("refuses to invent: with no caller data and no shape flag it says it read nothing", () => {
    // The page can no longer default to a fabricated dashboard. A bare render
    // is the not-read state, so a silent mock cannot shadow a missing read.
    const bare = renderToText(<Dashboard />);
    expect(bare).toMatch(/not read|no read|nothing read|has read nothing/i);
    expect(bare).not.toMatch(/Active lanes|Ada Lovelace|Grace Hopper|awaiting a decision/i);
    // And it wears no shape sentence either: there is no mock to label.
    expect(bare).not.toMatch(/is a shape, not a read/i);
  });

  it("draws the series a wired caller hands in, not one of its own", () => {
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
