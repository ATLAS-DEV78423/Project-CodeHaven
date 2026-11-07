import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { OnboardingWorkspace } from "../../src/pages/OnboardingWorkspace.tsx";
import { OnboardingProfile } from "../../src/pages/OnboardingProfile.tsx";

describe("onboarding", () => {
  it("step 2 marks the workspace step current and step 1 done", () => {
    const html = renderToHtml(<OnboardingWorkspace />);
    expect(html).toContain('aria-current="step"');
    expect(html).toMatch(/Set up your workspace/);
    expect(html).toContain("complete");
  });

  it("step 2 previews the canonical path the remote will be stored as", () => {
    const html = renderToHtml(<OnboardingWorkspace />);
    // The ssh spelling in the field collapses to one stored path.
    expect(html).toContain("github.com/acme/api");
    // The preview is the vendored tree, not a paragraph dressed up as one:
    // a folder row per path segment, and the repo as a leaf.
    expect(html.match(/lucide-folder/g) ?? []).toHaveLength(2);
    expect(html).toContain("<span>api</span>");
  });

  it("step 3 marks the profile step current", () => {
    const html = renderToHtml(<OnboardingProfile />);
    expect(html).toContain("Finish setup");
    expect(html).toContain("Set up your profile");
    expect(html).toContain('aria-current="step"');
  });

  it("step 3 offers initials only, because there is no avatar field to save", () => {
    const html = renderToHtml(<OnboardingProfile />);
    expect(html).toContain("JD");
    expect(html).toMatch(/no avatar field/i);
    expect(html).not.toContain("type=\"file\"");
  });

  it("warns that creating a workspace does not rebind the device", () => {
    expect(renderToHtml(<OnboardingWorkspace />)).toContain("does not switch this device");
  });
});
