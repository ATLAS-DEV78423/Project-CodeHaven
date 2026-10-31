import { ChevronRight, GitBranch, ScrollText, UserPlus, Users } from "lucide-react";
import type { ReactNode } from "react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Badge } from "../../ui/Badge.tsx";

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
    href={`#${href}`}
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

export const Settings = () => (
  <SettingsShell section="overview">
    <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
      <header>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">acme-api</h1>
          <Badge tone="violet">Owner</Badge>
        </div>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-fg-3">
          <span className="inline-flex items-center gap-1.5">
            <GitBranch aria-hidden size={12} />
            github.com/acme/api
          </span>
          <span aria-hidden className="text-fg-4">·</span>
          <span>main</span>
          <span aria-hidden className="text-fg-4">·</span>
          <span>4 members</span>
          <span aria-hidden className="text-fg-4">·</span>
          <span>created Aug 14, 2026</span>
        </p>
      </header>

      <section className="mt-5">
        <h2 className="px-1 text-[13px] font-semibold text-fg">Workspace</h2>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <LinkCard
            href="/settings/members"
            icon={<Users size={14} />}
            title="Members"
            detail="4 people: 1 owner, 2 editors, 1 commenter"
            note="Removal is irreversible, so it takes a slide. Role change is disabled — no route."
          />
          <LinkCard
            href="/settings/invitations"
            icon={<UserPlus size={14} />}
            title="Invitations"
            detail="3 links, 2 still usable"
            note="A link is shown once: the API stores only its hash."
          />
          <LinkCard
            href="/settings/repository"
            icon={<GitBranch size={14} />}
            title="Repository"
            detail="github.com/acme/api on main"
            note="Re-linking a different identity needs replace, or the API answers 409."
          />
          <LinkCard
            href="/settings/audit"
            icon={<ScrollText size={14} />}
            title="Audit log"
            detail="Writes are recorded; nothing reads them back"
            note="No read route. The rows sit in audit_events, from migration 0002."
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
              href={`#${entry.href}`}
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
