import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Session } from "../../src/pages/Session.tsx";

describe("the lane surface", () => {
  const html = renderToHtml(<Session />);

  it("shows each lane with its provider", () => {
    expect(html).toContain("backend-api");
    expect(html).toContain("codex");
  });

  it("marks the running lane and the waiting one differently in words", () => {
    expect(html).toContain("Running");
    expect(html).toContain("waiting");
  });

  it("does not apply a snapshot without a review", () => {
    expect(html).toContain("Review diff");
    expect(html).not.toContain("Applied");
  });

  it("wires the picker to exactly the four provider values", () => {
    expect(html).toContain("opencode · codex · claude-code · generic");
  });

  it("asks about the launch with the command the bridge will run", () => {
    expect(html).toContain("Approve the launch");
    expect(html).toContain("executable");
    expect(html).toContain("--full-auto");
    expect(html).toContain("Deny");
  });
});
