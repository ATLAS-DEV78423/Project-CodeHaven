import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { MemberRow, Members } from "../../src/pages/settings/Members.tsx";
import type { ActivityEntry, InvitationRecord, Member, WorkspaceRepository } from "../../src/lib/api.ts";
import { InvitationRow, Invitations } from "../../src/pages/settings/Invitations.tsx";
import { ActivityRow, Audit } from "../../src/pages/settings/Audit.tsx";
import { Settings } from "../../src/pages/settings/Settings.tsx";
import { RepositoryCard, SettingsRepository } from "../../src/pages/settings/SettingsRepository.tsx";

const MEMBER: Member = {
  userId: "11111111-1111-1111-1111-111111111111",
  role: "editor",
  displayName: "Ada Lovelace",
  email: "ada@acme.dev",
  joinedAt: "2026-09-02T10:00:00.000Z",
};

const OWNER: Member = { ...MEMBER, userId: "22222222-2222-2222-2222-222222222222", role: "owner", displayName: "John Doe" };

/** One invitation as `GET /v1/invitations` sends it — no token on the wire. */
const INVITATION: InvitationRecord = {
  invitationId: "44444444-4444-4444-4444-444444444444",
  createdBy: "22222222-2222-2222-2222-222222222222",
  role: "editor",
  expiresAt: "2026-11-12T09:00:00.000Z",
  maxUses: 3,
  useCount: 1,
};

/** One event as `GET /v1/workspaces/:id/activity` sends it. */
const EVENT: ActivityEntry = {
  eventId: "55555555-5555-5555-5555-555555555555",
  actorId: "22222222-2222-2222-2222-222222222222",
  type: "member.add",
  schemaVersion: 1,
  workspaceSequence: 7,
  payload: { targetUserId: "11111111-1111-1111-1111-111111111111" },
  occurredAt: "2026-11-05T09:00:00.000Z",
  recordedAt: "2026-11-05T09:00:00.000Z",
};

/** One linked repository, with the provenance the confirmation route records. */
const REPOSITORY: WorkspaceRepository = {
  remoteUrl: "github.com/acme/api",
  defaultBranch: "main",
  confirmedAt: "2026-10-28T12:00:00.000Z",
  confirmedBy: "22222222-2222-2222-2222-222222222222",
  confirmedHead: "9f2c1ad0f3b6e2d4c8a1f7b9e5d3c2a0b8f6e4d2",
};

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

  it("waits for the invitation list, and says a token is shown once", () => {
    const html = renderToHtml(<Invitations />);
    expect(html).toContain("Loading invitations");
    expect(html).toMatch(/shown once/i);
    // The mock link this page used to paint as "the newest link".
    expect(html).not.toContain("4f1a9c2e7b6d48f0a3c5e9b2d7f10468");
  });

  it("paints the server's invitation row with its counts and both actions", () => {
    const html = renderToHtml(
      <InvitationRow invitation={INVITATION} pending={false} onRegenerate={() => undefined} onRevoke={() => undefined} />,
    );
    expect(html).toContain(">editor<");
    expect(html).toContain("1 of 3 used");
    expect(html).toMatch(/expires/);
    expect(html).toContain("Revoke");
    expect(html).toContain("Regenerate");
  });

  it("waits for the activity log instead of listing invented events", () => {
    const html = renderToHtml(<Audit />);
    expect(html).toContain("Loading the activity log");
    expect(html).not.toContain("workspace.create");
    expect(html).not.toContain("audit_events");
  });

  it("paints only the fields the activity route returns", () => {
    const html = renderToHtml(
      <ul>
        <ActivityRow event={EVENT} />
      </ul>,
    );
    expect(html).toContain(`#${EVENT.workspaceSequence}`);
    expect(html).toContain("member.add");
    expect(html).toContain(EVENT.actorId);
    // `payload` is carried whole on the wire and is not read into here: it can
    // hold a memory's summary, which belongs behind the route that authorizes it.
    expect(html).not.toContain("targetUserId");
  });

  it("re-links the repository through the canonical form, and names the 409", () => {
    const html = renderToHtml(<SettingsRepository />);
    expect(html).toContain("Re-link repository");
    expect(html).toContain("replace");
    expect(html).toContain("409");
  });

  it("waits for the repository link instead of showing one", () => {
    const html = renderToHtml(<SettingsRepository />);
    expect(html).toContain("Loading the repository");
    expect(html).not.toContain("github.com/acme/api");
  });

  it("claims a confirmed state only when the read reports a confirmation", () => {
    const confirmed = renderToHtml(<RepositoryCard repository={REPOSITORY} />);
    expect(confirmed).toContain("github.com/acme/api");
    expect(confirmed).toContain("main");
    expect(confirmed).toContain(REPOSITORY.confirmedHead);
    expect(confirmed).toContain(">Confirmed<");

    const linked = renderToHtml(
      <RepositoryCard
        repository={{ remoteUrl: "github.com/acme/api", defaultBranch: "main" }}
      />,
    );
    expect(linked).toContain(">Linked<");
    expect(linked).not.toContain(">Confirmed<");

    const absent = renderToHtml(<RepositoryCard repository={null} />);
    expect(absent).toContain("No repository is linked");
    expect(absent).toContain(">Not linked<");
    expect(absent).not.toContain(">Confirmed<");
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
