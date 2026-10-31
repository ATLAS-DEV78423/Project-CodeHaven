import type { ReactNode } from "react";
import { ScrollText, Settings2, SlidersHorizontal, UserPlus, Users } from "lucide-react";
import { IdeShell, SidebarSection, type Tab } from "./IdeShell.tsx";
import { cn } from "../lib/cn.ts";
import { navigate } from "../lib/router.ts";

export type SettingsSection = "overview" | "members" | "invitations" | "repository" | "audit";

const SECTIONS: ReadonlyArray<{ id: SettingsSection; label: string; path: string; icon: ReactNode }> = [
  { id: "overview", label: "Overview", path: "/settings", icon: <SlidersHorizontal size={13} /> },
  { id: "members", label: "Members", path: "/settings/members", icon: <Users size={13} /> },
  { id: "invitations", label: "Invitations", path: "/settings/invitations", icon: <UserPlus size={13} /> },
  { id: "repository", label: "Repository", path: "/settings/repository", icon: <Settings2 size={13} /> },
  { id: "audit", label: "Audit log", path: "/settings/audit", icon: <ScrollText size={13} /> },
];

/** A hash link shaped like a tree row, so settings nav works without JS state. */
const NavRow = ({ entry, current }: { readonly entry: (typeof SECTIONS)[number]; readonly current: boolean }) => (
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
 */
export const SettingsShell = ({
  section,
  children,
}: {
  readonly section: SettingsSection;
  readonly children: ReactNode;
}) => {
  const current = SECTIONS.find((entry) => entry.id === section) ?? SECTIONS[0]!;
  const tabs: readonly Tab[] = SECTIONS.map(({ id, label, icon }) => ({ id, label, icon }));

  return (
    <IdeShell
      breadcrumb={["codehaven", "acme-api", "Settings", current.label]}
      activity="settings"
      sidebar={
        <SidebarSection title="Workspace settings">
          {SECTIONS.map((entry) => (
            <NavRow key={entry.id} entry={entry} current={entry.id === section} />
          ))}
        </SidebarSection>
      }
      tabs={tabs}
      activeTab={section}
      onNavigate={(tabId) => {
        const next = SECTIONS.find((entry) => entry.id === tabId);
        if (next !== undefined) navigate(next.path);
      }}
      statusLeft="Signed in as owner"
      statusRight={
        <>
          <span>4 members</span>
          <span>main</span>
        </>
      }
    >
      {children}
    </IdeShell>
  );
};
