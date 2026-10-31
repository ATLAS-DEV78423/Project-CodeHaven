import { CircleDot, GitBranch, Play, Plus, Users } from "lucide-react";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { navigate } from "../lib/router.ts";
import { ActivityFeed } from "./dashboard/ActivityFeed.tsx";
import { LiveLineChart } from "./dashboard/LiveLineChart.tsx";
import { NeedsYou } from "./dashboard/NeedsYou.tsx";
import { StatCardLine } from "./dashboard/StatCardLine.tsx";
import { StatGrid } from "./dashboard/StatGrid.tsx";
import { WorkspaceHealth } from "./dashboard/WorkspaceHealth.tsx";
import { DEFAULT_DASHBOARD, type DashboardData } from "./dashboard/data.ts";

const sidebar = (
  <>
    <SidebarSection
      title="Sessions"
      action={
        <button
          type="button"
          aria-label="New session"
          className="ring-focus grid h-5 w-5 place-items-center rounded-[4px] text-fg-4 hover:bg-white/8 hover:text-fg-2"
        >
          <Plus size={12} />
        </button>
      }
    >
      <SidebarRow label="Ship the snapshot route" detail="14m" icon={<CircleDot size={13} />} selected tone="violet" />
      <SidebarRow label="Review lane manifest" detail="2h" icon={<CircleDot size={13} />} />
      <SidebarRow label="Spike: bare remote" detail="1d" icon={<CircleDot size={13} />} />
    </SidebarSection>

    <SidebarSection title="Lanes">
      <SidebarRow label="backend-api" detail="running" icon={<GitBranch size={13} />} tone="success" />
      <SidebarRow label="ui-surface" detail="running" icon={<GitBranch size={13} />} tone="success" />
      <SidebarRow label="docs-pass" detail="waiting" icon={<GitBranch size={13} />} tone="warning" />
    </SidebarSection>

    <SidebarSection title="Team">
      <SidebarRow label="John Doe" detail="owner" icon={<Users size={13} />} />
      <SidebarRow label="Ada Lovelace" detail="editor" icon={<Users size={13} />} />
      <SidebarRow label="Grace Hopper" detail="editor" icon={<Users size={13} />} />
    </SidebarSection>
  </>
);

export interface DashboardProps {
  /** The wiring seam: the API fills this, the page draws it. */
  readonly data?: DashboardData;
}

export const Dashboard = ({ data = DEFAULT_DASHBOARD }: DashboardProps) => {
  const { workspace } = data;

  return (
    <IdeShell
      breadcrumb={["codehaven", workspace.slug]}
      activity="files"
      sidebar={sidebar}
      tabs={[
        { id: "overview", label: "Overview" },
        { id: "changes", label: "Incoming changes" },
        { id: "members", label: "Members" },
      ]}
      activeTab="overview"
      statusLeft="Connected · 3 lanes · main"
      statusRight={
        <>
          <span>UTF-8</span>
          <span>LF</span>
          <span>TypeScript</span>
        </>
      }
    >
      <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[22px] font-semibold tracking-[-0.02em] text-fg">
                {workspace.name}
              </h1>
              <Badge tone="violet">{workspace.role}</Badge>
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-fg-3">
              <span className="inline-flex items-center gap-1.5">
                <GitBranch aria-hidden size={12} />
                {workspace.repository}
              </span>
              <span aria-hidden className="text-fg-4">·</span>
              <span>{workspace.members} members</span>
              <span aria-hidden className="text-fg-4">·</span>
              <span>{workspace.branch}</span>
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="md" variant="secondary" onClick={() => navigate("/settings/invitations")}>
              Invite
            </Button>
            <Button size="md" icon={<Play size={13} />} onClick={() => navigate("/session")}>
              Start a session
            </Button>
          </div>
        </header>

        <StatGrid metrics={data.metrics} />

        <NeedsYou className="mt-3" entries={data.needs} onOpen={navigate} />

        <div className="mt-3 grid gap-3 lg:grid-cols-[1.6fr_1fr]">
          <LiveLineChart
            title="Lanes over the session"
            detail="Every lane, sampled at each checkpoint since the session started."
            label="lanes over the session"
            series={data.lanes}
          />
          <StatCardLine
            title="Events per hour"
            detail="Every event across the workspace, last 24 hours."
            label="events per hour"
            values={data.events}
          />
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-[1.6fr_1fr]">
          <ActivityFeed entries={data.activity} />
          <WorkspaceHealth rows={data.health} />
        </div>
      </div>
    </IdeShell>
  );
};
