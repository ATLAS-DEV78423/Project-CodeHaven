import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Members } from "../../src/pages/settings/Members.tsx";
import { Invitations } from "../../src/pages/settings/Invitations.tsx";
import { Audit } from "../../src/pages/settings/Audit.tsx";
import { Settings } from "../../src/pages/settings/Settings.tsx";
import { SettingsRepository } from "../../src/pages/settings/SettingsRepository.tsx";

describe("workspace settings", () => {
  it("removing a member needs a deliberate gesture, not a click", () => {
    const html = renderToHtml(<Members />);
    expect(html).toContain("Remove");
    expect(html).toContain("slide");
    expect(html).toContain("irreversible");
  });

  it("names the missing route on the role control and disables it", () => {
    const html = renderToHtml(<Members />);
    expect(html).toContain("needs POST /v1/workspaces/:id/members/:userId/role");
    expect(html).toContain("disabled");
  });

  it("shows an invitation link once, and says so", () => {
    const html = renderToHtml(<Invitations />);
    expect(html).toContain("Copy link");
    expect(html).toMatch(/shown once|only once/i);
    expect(html).toContain("Revoke");
    expect(html).toContain("Regenerate");
  });

  it("marks the audit log as unbuilt rather than inventing rows", () => {
    const html = renderToHtml(<Audit />);
    expect(html).toContain("no read route");
    expect(html).toContain("audit_events");
    expect(html).toContain("0002");
  });

  it("re-links the repository through the canonical form, and names the 409", () => {
    const html = renderToHtml(<SettingsRepository />);
    expect(html).toContain("github.com/acme/api");
    expect(html).toContain("Re-link repository");
    expect(html).toContain("replace");
    expect(html).toContain("409");
  });

  it("the overview links to the four sections and the account", () => {
    const html = renderToHtml(<Settings />);
    for (const path of ["/settings/members", "/settings/invitations", "/settings/repository", "/settings/audit"]) {
      expect(html).toContain(`href="#${path}"`);
    }
    expect(html).toContain('href="#/account"');
  });

  it("sits in the editor frame, with settings in the sidebar, not a second frame", () => {
    const html = renderToHtml(<Members />);
    expect(html).toContain('aria-label="Activity"');
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('href="#/settings/audit"');
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain("Not built yet");
  });
});
