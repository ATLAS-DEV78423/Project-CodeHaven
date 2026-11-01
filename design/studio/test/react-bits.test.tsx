import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToHtml } from "./render.tsx";
import { BranchedMenu } from "../src/components/reactbits/branched-menu.tsx";
import { CallChip } from "../src/components/reactbits/call-chip.tsx";
import { LatticeLoader } from "../src/components/reactbits/lattice-loader.tsx";
import { StatusMark } from "../src/components/reactbits/status-mark.tsx";
import { ThoughtLine } from "../src/components/reactbits/thought-line.tsx";

const dir = join(import.meta.dirname, "..", "src", "components", "reactbits");

describe("the vendored react-bits components", () => {
  it("marks itself as vendored, so the compat layer reaches it", () => {
    const mark = renderToHtml(<StatusMark status="done" />);
    const chip = renderToHtml(<CallChip name="bash" argument="pnpm test" />);
    const line = renderToHtml(<ThoughtLine label="Reading the diff" />);
    const lattice = renderToHtml(<LatticeLoader />);
    const menu = renderToHtml(<BranchedMenu items={[]} />);
    for (const html of [mark, chip, line, lattice, menu]) {
      expect(html).toContain("data-vendored");
    }
  });

  it("carries no literal colour of its own", () => {
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".css")) continue;
      const css = readFileSync(join(dir, file), "utf8");
      expect(css, file).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });
});

describe("status mark", () => {
  it("says the state in words as well as in the glyph", () => {
    expect(renderToHtml(<StatusMark status="done" />)).toContain("Completed");
    expect(renderToHtml(<StatusMark status="failed" />)).toContain("Failed");
    expect(renderToHtml(<StatusMark status="running" />)).toContain("In progress");
  });

  it("keeps the label beside the glyph, and strikes it when the work is done", () => {
    const html = renderToHtml(<StatusMark status="done" label="Publish the snapshot" />);
    expect(html).toContain("Publish the snapshot");
    expect(html).toContain('data-status="done"');
    expect(html).toContain("status-mark__strike");
  });

  it("reports a determinate progress as a percentage", () => {
    expect(renderToHtml(<StatusMark status="running" progress={0.42} />)).toContain("42%");
  });
});

describe("thought line", () => {
  it("names the work and keeps the step trace under it", () => {
    const html = renderToHtml(
      <ThoughtLine label="Reading the diff" steps={["read the diff", "write the patch"]} />,
    );
    expect(html).toContain("Reading the diff");
    expect(html).toContain("read the diff");
    expect(html).toContain("write the patch");
    expect(html).toContain('data-working');
  });

  it("says what it is doing to a reader, not only to the eye", () => {
    const html = renderToHtml(<ThoughtLine label="Reading the diff" />);
    expect(html).toContain('role="status"');
    expect(html).toContain("Reading the diff");
  });
});

describe("call chip", () => {
  it("names the call and the argument it was given", () => {
    const html = renderToHtml(<CallChip name="bash" argument="pnpm test" status="running" />);
    expect(html).toContain("bash");
    expect(html).toContain("pnpm test");
    expect(html).toContain('data-status="running"');
  });

  it("keeps the state out of colour alone", () => {
    const html = renderToHtml(<CallChip name="bash" argument="pnpm test" status="done" />);
    expect(html).toContain('data-status="done"');
    expect(html).toContain("bash pnpm test, done");
  });
});

describe("lattice loader", () => {
  it("draws one cell per square of the grid", () => {
    const three = renderToHtml(<LatticeLoader grid={3} />);
    expect((three.match(/lattice-loader__cell/g) ?? []).length).toBe(18);
    const four = renderToHtml(<LatticeLoader grid={4} />);
    expect((four.match(/lattice-loader__cell/g) ?? []).length).toBe(32);
  });

  it("names the state it is in", () => {
    expect(renderToHtml(<LatticeLoader status="working" label="Thinking" />)).toContain("Thinking");
    expect(renderToHtml(<LatticeLoader status="done" />)).toContain('data-status="done"');
  });
});

describe("branched menu", () => {
  const items = [
    {
      label: "Memory core",
      children: [
        { value: "read", label: "Read" },
        { value: "write", label: "Write" },
      ],
    },
    { label: "Repository access", value: "repo" },
  ];

  it("draws the sections and the entries under them", () => {
    const html = renderToHtml(<BranchedMenu items={items} defaultOpen={0} defaultActive="read" />);
    expect(html).toContain("Memory core");
    expect(html).toContain("Read");
    expect(html).toContain("Write");
    expect(html).toContain("Repository access");
  });

  it("marks the current entry, so the branch is not the only signal", () => {
    const html = renderToHtml(<BranchedMenu items={items} defaultOpen={0} defaultActive="read" />);
    expect(html).toContain('aria-current="true"');
  });

  it("draws the rail, a branch per entry and the reach to the current one", () => {
    const html = renderToHtml(<BranchedMenu items={items} defaultOpen={0} defaultActive="read" />);
    // One trunk, one branch and one reach per entry under it.
    expect((html.match(/<path/g) ?? []).length).toBe(5);
  });
});
