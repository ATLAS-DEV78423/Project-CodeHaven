import type { ReactNode } from "react";
import { Bell, KeyRound, MonitorSmartphone, ScrollText, Settings2, SlidersHorizontal, UserRound, UserPlus, Users } from "lucide-react";
import { IdeShell, SidebarSection, type Tab } from "./IdeShell.tsx";
import { cn } from "../lib/cn.ts";
import { navigate } from "../lib/router.ts";

export type WorkspaceSection = "overview" | "members" | "invitations" | "repository" | "audit";
export type AccountSection = "account" | "password" | "devices" | "notifications";
export type SettingsSection = WorkspaceSection | AccountSection;

interface NavEntry<S extends string> {
  readonly id: S;
  readonly label: string;
  readonly path: string;
  readonly icon: ReactNode;
}

const WORKSPACE: ReadonlyArray<NavEntry<WorkspaceSection>> = [
  { id: "overview", label: "Overview", path: "/settings", icon: <SlidersHorizontal size={13} /> },
  { id: "members", label: "Members", path: "/settings/members", icon: <Users size={13} /> },
  { id: "invitations", label: "Invitations", path: "/settings/invitations", icon: <UserPlus size={13} /> },
  { id: "repository", label: "Repository", path: "/settings/repository", icon: <Settings2 size={13} /> },
  { id: "audit", label: "Audit log", path: "/settings/audit", icon: <ScrollText size={13} /> },
];

/** Account settings are not workspace-scoped: they follow the person, not the tenant. */
const ACCOUNT: ReadonlyArray<NavEntry<AccountSection>> = [
  { id: "account", label: "Account", path: "/account", icon: <UserRound size={13} /> },
  { id: "password", label: "Change password", path: "/account/password", icon: <KeyRound size={13} /> },
  { id: "devices", label: "Devices", path: "/account/devices", icon: <MonitorSmartphone size={13} /> },
  { id: "notifications", label: "Notifications", path: "/account/notifications", icon: <Bell size={13} /> },
];

const isAccount = (section: SettingsSection): section is AccountSection =>
  ACCOUNT.some((entry) => entry.id === section);

/** A hash link shaped like a tree row, so settings nav works without JS state. */
const NavRow = ({ entry, current }: { readonly entry: NavEntry<string>; readonly current: boolean }) => (
  <a
    href={`#${entry.path}`}
    aria-current={current ? "page" : undefined}
    className={cn(
      "ring-focus flex h-7 items-center gap-2 rounded-[6px] px-1.5 text-[12px] transition-colors",
      current ? "bg-white/8 text-fg" : "text-fg-3 hover:bg-white/5 hover:text-fg-2",
    )}
  >
    <span className="shrink-0 text-fg-4">{entry.icon}</span>
    {entry.label}
  </a>
);

/**
 * The editor frame with a settings sidebar in place of the explorer. The frame
 * is `IdeShell`; this file supplies navigation and nothing else.
 *
 * One shell, two scopes. The section id decides which: the two id sets are
 * disjoint, so a caller never passes a scope flag that could contradict its own
 * section. Account pages get the same frame because settings that look like a
 * different product are settings people cannot find twice.
 */
export const SettingsShell = ({
  section,
  children,
}: {
  readonly section: SettingsSection;
  readonly children: ReactNode;
}) => {
  const account = isAccount(section);
  const sections: ReadonlyArray<NavEntry<string>> = account ? ACCOUNT : WORKSPACE;
  const current = sections.find((entry) => entry.id === section) ?? sections[0]!;
  const tabs: readonly Tab[] = sections.map(({ id, label, icon }) => ({ id, label, icon }));

  // The crumb is the scope plus the section, unless the section IS the scope —
  // "Account / Account" reads like a bug because it is one.
  const crumbs = account
    ? current.label === "Account"
      ? ["codehaven", "Account"]
      : ["codehaven", "Account", current.label]
    : ["codehaven", "acme-api", "Settings", current.label];

  return (
    <IdeShell
      breadcrumb={crumbs}
      activity="settings"
      sidebar={
        <SidebarSection title={account ? "Your account" : "Workspace settings"}>
          {sections.map((entry) => (
            <NavRow key={entry.id} entry={entry} current={entry.id === section} />
          ))}
        </SidebarSection>
      }
      tabs={tabs}
      activeTab={section}
      onNavigate={(tabId) => {
        const next = sections.find((entry) => entry.id === tabId);
        if (next !== undefined) navigate(next.path);
      }}
      statusLeft="Signed in as owner"
      statusRight={
        account ? (
          <>
            <span>2 devices</span>
            <span>main</span>
          </>
        ) : (
          <>
            <span>4 members</span>
            <span>main</span>
          </>
        )
      }
    >
      {children}
    </IdeShell>
  );
};
