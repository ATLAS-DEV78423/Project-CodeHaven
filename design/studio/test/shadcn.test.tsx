import { describe, expect, it } from "vitest";
import { renderToHtml } from "./render.tsx";
import { Skeleton } from "../src/components/shadcn/skeleton.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../src/components/shadcn/tooltip.tsx";

describe("the shadcn ports", () => {
  it("draws a skeleton in the studio's own surface", () => {
    const html = renderToHtml(<Skeleton className="h-4 w-20" />);
    expect(html).toContain("bg-ink-800");
    expect(html).toContain("animate-pulse");
    expect(html).toContain("data-vendored");
  });

  it("renders a tooltip without a provider, so a page cannot forget it", () => {
    expect(() =>
      renderToHtml(
        <Tooltip>
          <TooltipTrigger>Open</TooltipTrigger>
          <TooltipContent>The lane is waiting for a slot</TooltipContent>
        </Tooltip>,
      ),
    ).not.toThrow();
  });

  it("keeps the trigger in the markup", () => {
    const html = renderToHtml(
      <Tooltip>
        <TooltipTrigger aria-label="Open the snapshot">Open</TooltipTrigger>
      </Tooltip>,
    );
    expect(html).toContain('aria-label="Open the snapshot"');
    expect(html).toContain("data-slot=\"tooltip-trigger\"");
  });
});
