import { describe, expect, it } from "vitest";
import { renderToHtml } from "./render.tsx";
import { Badge } from "../src/ui/Badge.tsx";

describe("the foundation", () => {
  it("renders a component to a string with no DOM", () => {
    const html = renderToHtml(<Badge tone="violet">Live</Badge>);
    expect(html).toContain("Live");
    expect(html).toContain("uppercase");
  });
});
