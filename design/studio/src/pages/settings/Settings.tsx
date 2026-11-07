import { useEffect, useState } from "react";
import { ChevronRight, GitBranch, ScrollText, UserPlus, Users } from "lucide-react";
import type { ReactNode } from "react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Alert } from "../../ui/Alert.tsx";
import { Badge } from "../../ui/Badge.tsx";
import {
  readInvitations,
  readMembers,
  readRepository,
  resolveWorkspace,
  type ActiveWorkspace,
  type InvitationRecord,
  type Member,
  type WorkspaceRepository,
} from "../../lib/api.ts";
import { describe } from "../../lib/session.ts";

const LinkCard = ({
  href,
  icon,
  title,
  detail,
  note,
}: {
  readonly href: string;
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail: string;
  readonly note: string;
}) => (
  <a
    href={href}
    className="ring-focus group flex items-start gap-3 rounded-[16px] border border-line bg-ink-850 p-4 transition-colors hover:border-line-2 hover:bg-ink-800"
  >
    <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-white/5 text-fg-4">
      {icon}
    </span>
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-2">
        <span className="text-[13px] font-medium text-fg">{title}</span>
        <ChevronRight
          aria-hidden
          size={13}
          className="text-fg-4 transition-transform group-hover:translate-x-0.5"
        />
      </span>
      <span className="mt-0.5 block text-[12px] text-fg-3">{detail}</span>
      <span className="mt-1 block text-[11px] leading-relaxed text-fg-4">{note}</span>
    </span>
  </a>
);

const ACCOUNT: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/account", label: "Profile" },
  { href: "/account/password", label: "Password" },
  { href: "/account/devices", label: "Devices" },
  { href: "/account/notifications", label: "Notifications" },
];

interface Overview {
  readonly active: ActiveWorkspace;
  readonly members: readonly Member[];
  readonly invitations: readonly InvitationRecord[];
  readonly repository: WorkspaceRepository | null;
}

/**
 * The settings overview.
 *
 * Every count on this page is a number a route answered: the roster from
 * `GET …/members`, the invitations from `GET /v1/invitations`, the link from
 * `GET …/repository`. The one thing a person would expect here that no route
 * reports — when the workspace was created — is said rather than invented.
 */
export const Settings = () => {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    resolveWorkspace()
      .then(async (active) => {
        if (!live || active === null) {
          if (live) setLoaded(true);
          return;
        }
        const [members, invitations, repository] = await Promise.all([
          readMembers(active.workspaceId),
          readInvitations(),
          readRepository(active.workspaceId),
        ]);
        if (!live) return;
        setOverview({
          active,
          members: members.members,
          invitations: invitations.invitations,
          repository: repository.repository,
        });
        setLoaded(true);
      })
      .catch((reason: unknown) => {
        if (!live) return;
        setLoadError(describe(reason));
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const memberCount = overview?.members.length ?? 0;
  const invitationCount = overview?.invitations.length ?? 0;
  const revokedCount = overview?.invitations.filter((entry) => entry.revokedAt !== undefined).length ?? 0;

  const membersDetail =
    overview === null
      ? loaded
        ? "No workspace yet"
        : "Loading…"
      : `${memberCount} ${memberCount === 1 ? "person" : "people"}`;

  const invitationsDetail =
    overview === null
      ? loaded
        ? "No workspace yet"
        : "Loading…"
      : `${invitationCount} ${invitationCount === 1 ? "link" : "links"}${
          revokedCount === 0 ? "" : ` · ${revokedCount} revoked`
        }`;

  const repositoryDetail =
    overview === null
      ? loaded
        ? "No workspace yet"
        : "Loading…"
      : overview.repository === null
        ? "No repository linked"
        : `${overview.repository.remoteUrl} on ${overview.repository.defaultBranch}`;

  return (
    <SettingsShell section="overview">
      <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
        <header>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">
              {overview?.active.name ?? (loaded ? "No workspace yet" : "Workspace")}
            </h1>
            {overview !== null && (
              <Badge tone={overview.active.role === "owner" ? "violet" : "neutral"}>
                {overview.active.role}
              </Badge>
            )}
          </div>

          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-fg-3">
            {overview === null ? (
              <span>{loaded ? "No workspace yet. Create one to see its settings." : "Loading the workspace…"}</span>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <GitBranch aria-hidden size={12} />
                  {overview.repository?.remoteUrl ?? "No repository linked"}
                </span>
                {overview.repository !== null && (
                  <>
                    <span aria-hidden className="text-fg-4">
                      ·
                    </span>
                    <span>{overview.repository.defaultBranch}</span>
                  </>
                )}
                <span aria-hidden className="text-fg-4">
                  ·
                </span>
                <span>
                  {memberCount} {memberCount === 1 ? "member" : "members"}
                </span>
              </>
            )}
          </p>

          {overview !== null && (
            <p className="mt-2 text-[11px] leading-relaxed text-fg-4">
              No route reports when this workspace was created.
            </p>
          )}
        </header>

        {loadError !== null && (
          <Alert tone="error" className="mt-4">
            <span className="font-medium text-fg-2">This workspace could not be read.</span> {loadError}
          </Alert>
        )}

        <section className="mt-5">
          <h2 className="px-1 text-[13px] font-semibold text-fg">Workspace</h2>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <LinkCard
              href="/settings/members"
              icon={<Users size={14} />}
              title="Members"
              detail={membersDetail}
              note="Removal is irreversible, so it takes a slide."
            />
            <LinkCard
              href="/settings/invitations"
              icon={<UserPlus size={14} />}
              title="Invitations"
              detail={invitationsDetail}
              note="A link is shown once: the API stores only its hash."
            />
            <LinkCard
              href="/settings/repository"
              icon={<GitBranch size={14} />}
              title="Repository"
              detail={repositoryDetail}
              note="Re-linking a different identity needs replace, or the API answers 409."
            />
            <LinkCard
              href="/settings/audit"
              icon={<ScrollText size={14} />}
              title="Audit log"
              detail="The workspace's activity events"
              note="Read from GET /v1/workspaces/:id/activity, the same durable log the app replays."
            />
          </div>
        </section>

        <section className="mt-5">
          <h2 className="px-1 text-[13px] font-semibold text-fg">Account</h2>
          <p className="px-1 text-[11.5px] text-fg-4">
            These belong to you, not to the workspace, and they do not change when you switch workspace.
          </p>
          <nav aria-label="Account settings" className="mt-2 flex flex-wrap gap-2">
            {ACCOUNT.map((entry) => (
              <a
                key={entry.href}
                href={entry.href}
                className="ring-focus inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-line bg-ink-850 px-3 text-[12.5px] text-fg-2 transition-colors hover:border-line-2 hover:text-fg"
              >
                {entry.label}
                <ChevronRight aria-hidden size={12} className="text-fg-4" />
              </a>
            ))}
          </nav>
        </section>
      </div>
    </SettingsShell>
  );
};
