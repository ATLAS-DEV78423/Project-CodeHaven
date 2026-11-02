import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { CollaborativeWorkspace } from "../../src/pages/CollaborativeWorkspace.tsx";

describe("collaborative workspace", () => {
  const html = renderToHtml(<CollaborativeWorkspace />);

  it("renders the IDE graph with two agents and shared memory", () => {
    expect(html).toContain("Collaborative workspace");
    expect(html).toContain("Alex");
    expect(html).toContain("Sarah");
    expect(html).toContain("Central memory");
    expect(html).toContain("Shared browser");
    expect(html).toContain("Installed skills");
    expect(html).toContain("Agent communication map");
  });

  it("labels each connection so active work can be understood without colour", () => {
    for (const label of ["Alex ↔ memory", "Sarah ↔ memory", "Alex ↔ Sarah", "Alex ↔ browser", "Sarah ↔ browser", "Alex ↔ installed skills", "Sarah ↔ installed skills"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("using browser");
    expect(html).toContain("Live trace");
    expect(html).toContain("connection-group--violet is-active");
    expect(html).toContain('aria-live="polite"');
  });

  it("keeps the agent work visible inside each node", () => {
    for (const label of ["Task checklist", "File / code activity", "Files touched", "What we are doing", "Shared browser", "Installed skills"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("Implement shared authentication");
    expect(html).toContain("Review the session handoff");
  });
});
