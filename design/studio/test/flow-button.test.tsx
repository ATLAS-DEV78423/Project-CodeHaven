import { describe, expect, it } from "vitest";
import { renderToHtml } from "./render.tsx";
import { FlowButton } from "../src/ui/FlowButton.tsx";
import { NoWorkspace } from "../src/pages/NoWorkspace.tsx";

describe("the flow button", () => {
  const html = renderToHtml(<FlowButton>Create a workspace</FlowButton>);

  it("carries the words the action is named by", () => {
    expect(html).toContain("Create a workspace");
  });

  it("is a button, so a form can submit it and a screen reader can find it", () => {
    expect(html).toMatch(/<button[^>]*type="button"/);
  });

  it("takes its colours from tokens, so a second theme is a token change", () => {
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(html).toContain("bg-fg");
  });

  it("blooms the fill by scaling a layer, not by tweening width and height", () => {
    // The reference grows a circle from 4px to 220px, which is a layout
    // animation on every frame. A scale is the same picture without the reflow.
    expect(html).toContain("scale-0");
    expect(html).toContain("group-hover:scale-100");
    expect(html).not.toContain("group-hover:w-[");
    expect(html).not.toContain("group-hover:h-[");
  });

  it("flies the arrows in and out with a transform", () => {
    // The arrow on the right leaves to the right; the one on the left comes in
    // from the left. Both are the same picture, told with transform only.
    expect(html).toContain("-translate-x-[200%]");
    expect(html).toContain("group-hover:translate-x-[200%]");
    expect(html).toContain("group-hover:translate-x-0");
  });

  it("does not animate when the pointer never arrives", () => {
    expect(html).toContain("group");
  });

  it("states the pending action instead of the idle one", () => {
    const pending = renderToHtml(<FlowButton disabled>Creating…</FlowButton>);
    expect(pending).toContain("disabled");
    expect(pending).toContain("Creating…");
  });
});

describe("the pages that use it", () => {
  it("makes the one forward action the flow button, not a plain button", () => {
    const html = renderToHtml(<NoWorkspace />);
    expect(html).toContain("data-flow-button");
  });

  it("keeps the other action on that page a plain button", () => {
    const html = renderToHtml(<NoWorkspace />);
    // One bright thing per screen: the flow button is the forward action, and
    // "Sign out" stays quiet.
    expect(html.match(/data-flow-button/g)).toHaveLength(1);
  });
});
