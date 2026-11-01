import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Workspaces } from "../../src/pages/Workspaces.tsx";
import { WorkspaceNew } from "../../src/pages/WorkspaceNew.tsx";
import { WorkspaceRepository } from "../../src/pages/WorkspaceRepository.tsx";
import { OnboardingWorkspace } from "../../src/pages/OnboardingWorkspace.tsx";

/** The one canonical string the preview shows, read back out of the markup. */
const storedPath = (html: string): string | null =>
  /Stored path<\/span><code[^>]*>([^<]*)<\/code>/.exec(html)?.[1] ?? null;

describe("workspace picker", () => {
  it("lists both memberships with the role each one carries", () => {
    const html = renderToHtml(<Workspaces />);
    expect(html).toContain("Acme API");
    expect(html).toContain("docs-pass");
    expect(html).toContain(">owner<");
    expect(html).toContain(">editor<");
    expect(html).toContain("4 members");
    expect(html).toContain("2 members");
  });

  it("says in words that picking a workspace binds this device", () => {
    const html = renderToHtml(<Workspaces />);
    expect(html).toMatch(/binds this device/i);
    expect(html).toContain("bound at sign-in");
    // The select action is a real route; naming it keeps the claim checkable.
    expect(html).toContain("/v1/workspaces/:id/select");
  });

  it("offers creation as the secondary way out", () => {
    const html = renderToHtml(<Workspaces />);
    expect(html).toContain("Create a workspace");
    expect(html).not.toContain("Not built yet");
  });
});

describe("create a workspace", () => {
  it("previews the slug the URL will carry", () => {
    const html = renderToHtml(<WorkspaceNew />);
    expect(html).toContain('value="acme-api"');
    expect(html).toContain("Create workspace");
  });

  it("keeps onboarding's sentence about the device not switching, word for word", () => {
    const sentence =
      "Creating a workspace does not switch this device into it. The device session is bound at sign-in, so your editor stays where it is.";
    expect(renderToHtml(<WorkspaceNew />)).toContain(sentence);
    expect(renderToHtml(<OnboardingWorkspace />)).toContain(sentence);
  });
});

describe("link a repository", () => {
  it("stores two spellings of one remote as one canonical string", () => {
    const ssh = renderToHtml(<WorkspaceRepository initialRemote="git@github.com:acme/api.git" />);
    const https = renderToHtml(<WorkspaceRepository initialRemote="https://github.com/acme/api" />);
    expect(storedPath(ssh)).toBe("github.com/acme/api");
    expect(storedPath(https)).toBe(storedPath(ssh));
  });

  it("previews host, owner and repo — three segments and no invented files", () => {
    const html = renderToHtml(<WorkspaceRepository initialRemote="https://github.com/acme/api" />);
    expect(html.match(/lucide-folder/g) ?? []).toHaveLength(2);
    expect(html).toContain("<span>github.com</span>");
    expect(html).toContain("<span>acme</span>");
    expect(html).toContain("<span>api</span>");
  });

  it("replaces the tree with one line of instruction when the input cannot parse", () => {
    const html = renderToHtml(<WorkspaceRepository initialRemote="acme/api" />);
    expect(html).not.toContain("lucide-folder");
    expect(storedPath(html)).toBe("—");
    expect(html).toMatch(/Paste a repository URL/);
  });

  it("calls the remote optional and offers the way past it", () => {
    const html = renderToHtml(<WorkspaceRepository />);
    expect(html).toMatch(/optional/i);
    expect(html).toMatch(/two spellings/i);
    expect(html).toContain("Link repository");
    expect(html).toContain("Do this later");
  });
});
