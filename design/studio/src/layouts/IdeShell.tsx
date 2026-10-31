import { useEffect, useState, type ReactNode } from "react";
import {
  Activity,
  Brain,
  Files,
  GitBranch,
  Layers,
  MoreHorizontal,
  Search,
  Settings,
  Sparkles,
} from "lucide-react";
import StatusIsland, { type IslandTask } from "../components/kokonut/status-island.tsx";
import { cn } from "../lib/cn.ts";
import { navigate } from "../lib/router.ts";
import { CommandPalette } from "../ui/CommandPalette.tsx";
import { NotificationsPopover } from "../ui/NotificationsPopover.tsx";

export type ActivityId =
  | "files"
  | "search"
  | "source"
  | "agents"
  | "activity"
  | "memory"
  | "settings";

interface ActivityEntry {
  readonly id: ActivityId;
  readonly label: string;
  readonly icon: ReactNode;
  /** Where the view lives. `search` has no page: it opens the palette. */
  readonly path?: string;
}

const ACTIVITY: ReadonlyArray<ActivityEntry> = [
  { id: "files", label: "Explorer", icon: <Files size={18} />, path: "/dashboard" },
  { id: "search", label: "Search", icon: <Search size={18} /> },
  { id: "source", label: "Source control", icon: <GitBranch size={18} />, path: "/incoming-changes" },
  { id: "agents", label: "Agents", icon: <Sparkles size={18} />, path: "/session" },
  { id: "activity", label: "Activity", icon: <Activity size={18} />, path: "/dashboard" },
  { id: "memory", label: "Memory", icon: <Brain size={18} />, path: "/memory-queue" },
];

const SETTINGS: ActivityEntry = {
  id: "settings",
  label: "Settings",
  icon: <Settings size={18} />,
  path: "/settings",
};

/** One entry of the activity bar: the active one is text plus a 2px violet rule. */
const ActivityButton = ({
  entry,
  active,
  onClick,
  className,
}: {
  readonly entry: ActivityEntry;
  readonly active: boolean;
  readonly onClick: () => void;
  readonly className?: string;
}) => (
  <button
    type="button"
    title={entry.label}
    aria-label={entry.label}
    aria-current={active ? "page" : undefined}
    onClick={onClick}
    className={cn(
      "ring-focus relative grid h-9 w-9 place-items-center rounded-[8px] transition-colors",
      active ? "text-fg" : "text-fg-4 hover:bg-white/5 hover:text-fg-2",
      className,
    )}
  >
    {active && (
      <span className="absolute -left-2 top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-full bg-violet-500" />
    )}
    {entry.icon}
  </button>
);

const TrafficLights = () => (
  <div className="flex items-center gap-[7px]" aria-hidden>
    <span className="h-3 w-3 rounded-full bg-[#ff5f57]" />
    <span className="h-3 w-3 rounded-full bg-[#febc2e]" />
    <span className="h-3 w-3 rounded-full bg-[#28c840]" />
  </div>
);

export interface Tab {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
}

export interface IdeShellProps {
  readonly breadcrumb: readonly string[];
  readonly activity: ActivityId;
  readonly sidebar: ReactNode;
  readonly tabs: readonly Tab[];
  readonly activeTab: string;
  readonly children: ReactNode;
  readonly statusLeft: ReactNode;
  readonly statusRight?: ReactNode;
  /** Background work, oldest first. The island reports it; the bar keeps its text. */
  readonly tasks?: readonly IslandTask[];
  readonly onNavigate?: (tabId: string) => void;
}

/**
 * The editor frame. Everything Cursor keeps is here — title bar, activity bar,
 * sidebar, tab strip, status bar — with the density relaxed and one accent.
 */
export const IdeShell = ({
  breadcrumb,
  activity,
  sidebar,
  tabs,
  activeTab,
  children,
  statusLeft,
  statusRight,
  tasks,
  onNavigate,
}: IdeShellProps) => {
  const [paletteOpen, setPaletteOpen] = useState(false);

  // ⌘K anywhere in the frame, including inside the editor's own inputs.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openActivity = (entry: ActivityEntry): void => {
    if (entry.id === "search") {
      setPaletteOpen(true);
      return;
    }
    if (entry.path !== undefined) navigate(entry.path);
  };

  return (
    <div className="min-h-full w-full bg-ink-950 p-3 sm:p-5">
      <div className="card-shadow mx-auto flex h-[calc(100vh-40px)] min-h-[600px] w-full max-w-[1440px] flex-col overflow-hidden rounded-[24px] border border-line bg-ink-900">
        {/* Title bar */}
        <header className="flex h-[38px] shrink-0 items-center gap-3 border-b border-line bg-ink-850 px-3">
          <TrafficLights />
          <nav aria-label="Breadcrumb" className="ml-2 flex min-w-0 items-center gap-1.5">
            {breadcrumb.map((crumb, index) => (
              <span key={`${crumb}-${index}`} className="flex items-center gap-1.5">
                {index > 0 && <span className="text-fg-4/60">/</span>}
                <span
                  className={cn(
                    "truncate text-[12px]",
                    index === breadcrumb.length - 1 ? "text-fg-2" : "text-fg-4",
                  )}
                >
                  {crumb}
                </span>
              </span>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Open the command palette"
              aria-keyshortcuts="Meta+K Control+K"
              onClick={() => setPaletteOpen(true)}
              className="ring-focus hidden items-center gap-1.5 rounded-[6px] border border-line bg-ink-800 px-2 py-1 text-[11px] text-fg-4 hover:border-line-2 hover:text-fg-2 sm:flex"
            >
              <Search size={11} />
              <kbd className="font-sans">⌘K</kbd>
            </button>
            <NotificationsPopover />
            <button
              type="button"
              aria-label="More actions"
              className="ring-focus grid h-7 w-7 place-items-center rounded-[6px] text-fg-4 hover:bg-white/5 hover:text-fg-2"
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* Activity bar */}
          <nav
            aria-label="Activity"
            className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-line bg-ink-850 py-2"
          >
            {ACTIVITY.map((entry) => (
              <ActivityButton
                key={entry.id}
                entry={entry}
                active={entry.id === activity}
                onClick={() => openActivity(entry)}
              />
            ))}
            <ActivityButton
              entry={SETTINGS}
              active={activity === "settings"}
              onClick={() => openActivity(SETTINGS)}
              className="mt-auto"
            />
          </nav>

          {/* Sidebar */}
          <aside className="hidden w-[260px] shrink-0 flex-col overflow-y-auto border-r border-line bg-ink-850 md:flex">
            {sidebar}
          </aside>

          {/* Editor */}
          <main className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-[36px] shrink-0 items-stretch overflow-x-auto border-b border-line bg-ink-850">
              {tabs.map((tab) => {
                const active = tab.id === activeTab;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onNavigate?.(tab.id)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "ring-focus relative flex shrink-0 items-center gap-2 border-r border-line px-3.5 text-[12px] transition-colors",
                      active
                        ? "bg-ink-900 text-fg"
                        : "bg-ink-850 text-fg-4 hover:bg-ink-870 hover:text-fg-2",
                    )}
                  >
                    {active && <span className="absolute inset-x-0 top-0 h-[1px] bg-violet-500" />}
                    {tab.icon}
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto bg-ink-900">{children}</div>
          </main>
        </div>

        {/* Status bar: the connection in words, and the island for background work. */}
        <footer className="relative flex h-[22px] shrink-0 items-center gap-4 border-t border-line bg-ink-850 px-3 text-[11px] text-fg-4">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-[6px] w-[6px] rounded-full bg-violet-500" />
            {statusLeft}
          </span>
          {statusRight !== undefined && (
            <span className="ml-auto flex items-center gap-3">{statusRight}</span>
          )}
          {tasks !== undefined && tasks.length > 0 && (
            <StatusIsland tasks={[...tasks]} className="absolute bottom-full right-3 z-20 mb-2" />
          )}
        </footer>
      </div>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
};

/** A sidebar section: a small uppercase header and its rows. */
export const SidebarSection = ({
  title,
  children,
  action,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) => (
  <section className="px-2 py-2">
    <div className="flex items-center justify-between px-1.5 py-1">
      <h3 className="text-[10.5px] font-medium uppercase tracking-[0.07em] text-fg-4">{title}</h3>
      {action}
    </div>
    <div className="mt-0.5 flex flex-col gap-px">{children}</div>
  </section>
);

/** One tree row. 28px, hover as a pill, the selected one lighter. */
export const SidebarRow = ({
  label,
  detail,
  icon,
  selected = false,
  tone,
}: {
  readonly label: string;
  readonly detail?: string;
  readonly icon?: ReactNode;
  readonly selected?: boolean;
  readonly tone?: "violet" | "success" | "warning";
}) => (
  <button
    type="button"
    aria-current={selected ? "true" : undefined}
    className={cn(
      "ring-focus flex h-7 w-full items-center gap-2 rounded-[6px] px-1.5 text-left text-[12px] transition-colors",
      selected ? "bg-white/8 text-fg" : "text-fg-3 hover:bg-white/5 hover:text-fg-2",
    )}
  >
    {icon !== undefined && <span className="shrink-0 text-fg-4">{icon}</span>}
    <span className="truncate">{label}</span>
    {detail !== undefined && (
      <span className="ml-auto shrink-0 text-[10.5px] text-fg-4">{detail}</span>
    )}
    {tone !== undefined && (
      <span
        aria-hidden
        className={cn(
          "ml-auto h-[5px] w-[5px] shrink-0 rounded-full",
          tone === "violet" && "bg-violet-500",
          tone === "success" && "bg-success",
          tone === "warning" && "bg-warning",
        )}
      />
    )}
  </button>
);

export { Layers };
