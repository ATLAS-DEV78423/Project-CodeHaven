import { describe, expect, it } from "vitest";
import { renderToHtml, renderToText } from "../render.tsx";
import { IncomingChanges } from "../../src/pages/IncomingChanges.tsx";
import { MemoryQueue } from "../../src/pages/MemoryQueue.tsx";

describe("the two review surfaces", () => {
  it("shows a conflict as a conflict, with both sides named", () => {
    const html = renderToHtml(<IncomingChanges />);
    expect(html).toContain("conflict");
    expect(html).toContain("contracts/index.ts");
    expect(html).toContain("main · 7c1f9a02");
    expect(html).toContain("ui-surface · 299fbaaf");
  });

  it("does not offer apply before review", () => {
    const html = renderToHtml(<IncomingChanges />);
    expect(html).toContain("Review diff");
    expect(html).not.toMatch(/Apply now/);
    expect(html).not.toContain("Applied");
  });

  it("keeps apply disabled until a reviewer resolves the conflict", () => {
    const html = renderToHtml(<IncomingChanges />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Apply to main<\/button>/);
    expect(html).toContain("Disabled until the conflict above has a resolution.");
  });

  it("offers a resolution per conflict and names the route apply will call", () => {
    const html = renderToHtml(<IncomingChanges />);
    expect(html).toContain("Keep main");
    expect(html).toContain("Take ui-surface");
    expect(renderToText(<IncomingChanges />)).toContain("snapshots/:snapshotId/apply");
  });

  it("withholds a secret rather than redacting it", () => {
    const html = renderToHtml(<MemoryQueue />);
    expect(html).toMatch(/withheld/i);
    expect(html).not.toMatch(/sk-[a-z0-9]{8}/i);
  });

  it("gives every withheld chunk a reason and never a masked string", () => {
    const html = renderToHtml(<MemoryQueue />);
    expect(html).toContain("matches MEMORY_SECRET_PATTERN");
    expect(html).not.toMatch(/\*{3,}/);
    expect(html).not.toMatch(/[•·]{3,}/);
  });

  it("keeps an anchor as a tooltip, not as a pasted excerpt", () => {
    const html = renderToHtml(<MemoryQueue />);
    expect(html).toContain('title="anchor file pnpm-workspace.yaml');
    expect(html).toContain("anchor pnpm-workspace.yaml#packages");
  });

  it("says what approving a proposal does to the next prompt", () => {
    const html = renderToHtml(<MemoryQueue />);
    expect(html).toContain("not shared truth until a person approves it");
    expect(renderToText(<MemoryQueue />)).toContain("memory/:memoryId/decision");
  });
});
