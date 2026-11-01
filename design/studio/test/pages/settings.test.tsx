import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { MemberRow, Members } from "../../src/pages/settings/Members.tsx";
import type { Member } from "../../src/lib/api.ts";
import { Invitations } from "../../src/pages/settings/Invitations.tsx";
import { Audit } from "../../src/pages/settings/Audit.tsx";
import { Settings } from "../../src/pages/settings/Settings.tsx";
import { SettingsRepository } from "../../src/pages/settings/SettingsRepository.tsx";

const MEMBER: Member = {
  userId: "11111111-1111-1111-1111-111111111111",
  role: "editor",
  displayName: "Ada Lovelace",
  email: "ada@acme.dev",
  joinedAt: "2026-09-02T10:00:00.000Z",
};

const OWNER: Member = { ...MEMBER, userId: "22222222-2222-2222-2222-222222222222", role: "owner", displayName: "John Doe" };

const row = (member: Member, extra: { readonly open?: boolean; readonly canChange?: boolean } = {}): string =>
  renderToHtml(
    <ul>
      <MemberRow
        member={member}
        workspaceId="33333333-3333-3333-3333-333333333333"
        canChange={extra.canChange ?? true}
        isYou={false}
        open={extra.open ?? false}
        onToggle={() => undefined}
        onRoleChanged={() => undefined}
      />
    </ul>,
  );

describe("workspace settings", () => {
  it("removing a member needs a deliberate gesture, not a click", () => {
    const html = row(MEMBER, { open: true });
    expect(html).toContain("Remove");
    expect(html).toContain("slide");
    // The claim is that removal is not undoable, which is why it is a gesture.
    expect(html).toContain("cannot be undone");
  });

  it("offers a working role control, and never offers owner as a change", () => {
    const html = row(MEMBER);
    expect(html).toContain("<select");
    expect(html).not.toContain("needs POST /v1/workspaces/:id/members/:userId/role");
    // A workspace has one owner; the route refuses the value with 400, so the
    // control must not present it at all.
    expect(html).not.toMatch(/<option value="owner"/);
    expect(html).toMatch(/<option value="editor"/);
    expect(html).toMatch(/<option value="viewer"/);
  });

  it("fixes the owner's row and says why", () => {
    const html = row(OWNER);
    expect(html).not.toContain("<select");
    expect(html).toContain("one owner");
  });

  it("fixes every row for a caller who is not an owner", () => {
    const html = row(MEMBER, { canChange: false });
    expect(html).not.toContain("<select");
    expect(html).toContain("Only an owner");
  });

  it("waits for the roster instead of rendering invented people", () => {
    const html = renderToHtml(<Members />);
    // The page reads before it lists, so a server render is the loading state —
    // and that state names no person at all.
    expect(html).toContain("Loading the roster");
    expect(html).not.toContain("John Doe");
    expect(html).not.toContain("Ada Lovelace");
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
      expect(html).toContain(`href="${path}"`);
    }
    expect(html).toContain('href="/account"');
  });

  it("sits in the editor frame, with settings in the sidebar, not a second frame", () => {
    const html = renderToHtml(<Members />);
    expect(html).toContain('aria-label="Activity"');
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('href="/settings/audit"');
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain("Not built yet");
  });
});
