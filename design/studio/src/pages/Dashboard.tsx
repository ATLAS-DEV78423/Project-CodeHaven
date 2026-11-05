import { CircleDot, GitBranch, Play, Plus, Users } from "lucide-react";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { cn } from "../lib/cn.ts";
import { navigate } from "../lib/router.ts";
import { ActivityFeed } from "./dashboard/ActivityFeed.tsx";
import { LiveLineChart } from "./dashboard/LiveLineChart.tsx";
import { NeedsYou } from "./dashboard/NeedsYou.tsx";
import { StatCardLine } from "./dashboard/StatCardLine.tsx";
import { StatGrid } from "./dashboard/StatGrid.tsx";
import { WorkspaceHealth } from "./dashboard/WorkspaceHealth.tsx";
import { DEFAULT_DASHBOARD, type DashboardData } from "./dashboard/data.ts";

/**
 * The sentence a design-surface panel carries, in the same words the review
 * queue already uses: a section that paints content no route has answered says
 * so, and says it where a reader sees it — before or on the metric, not only in
 * the source. It is keyed on where a region's content actually comes from, not
 * on a flag: a region drawing the caller's `data` never wears it, because there
 * its content *is* a read; a region drawing the mock, or hardcoded in the
 * component and never fed by `data` at all, wears it in every render.
 */
const ShapeNote = ({
  reason,
  className,
}: {
  readonly reason: string;
  readonly className?: string;
}) => (
  <p className={cn("text-[11px] leading-relaxed text-fg-4", className)}>
    This section is a shape, not a read: {reason}
  </p>
);

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "changes", label: "Incoming changes" },
  { id: "members", label: "Members" },
];

const STATUS_RIGHT = (
  <>
    <span>UTF-8</span>
    <span>LF</span>
    <span>TypeScript</span>
  </>
);

/**
 * The sidebar's rows are hardcoded in this component: no field of
 * `DashboardData` feeds them, so they are invention in the wired render as
 * much as in the mock one, and the sentence naming that rides the region
 * unconditionally — in both renders. The row labels and their detail values
 * (a time, a status, a role) are chrome that cannot carry a sentence, so the
 * whole region says it is a shape once, above the rows, rather than badge on
 * each.
 */
const SIDEBAR = (
  <>
    <div className="px-1.5 pb-1 pt-2">
      <ShapeNote reason="no route reports these sessions, lanes or members, so the rows below are the shape those reads will fill." />
    </div>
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
  /**
   * The wired seam: a caller that has read the workspace hands its data in, and
   * every panel this data feeds is a read and wears no "not a read" label. It
   * wins over `shape`: handing in a real read alongside the flag cannot make the
   * read wear the mock's disclaimer. The hardcoded sidebar is fed by neither
   * prop, so it says it is a shape in every render.
   */
  readonly data?: DashboardData;
  /**
   * The design surface's mock, reachable ONLY through this named, labelled prop.
   * There is deliberately no `DEFAULT_DASHBOARD` default any more: a bare
   * `<Dashboard />` can no longer silently render invented numbers. With `shape`
   * set and no `data`, the page draws `DEFAULT_DASHBOARD` and says of every
   * panel it fills that it is a shape, not a read; with `data` present the read
   * wins and the fed panels wear no sentence, flag or not; with neither, it
   * shows an explicit "not read" state.
   */
  readonly shape?: boolean;
}

export const Dashboard = ({ data, shape = false }: DashboardProps = {}) => {
  const source = data ?? (shape ? DEFAULT_DASHBOARD : null);

  if (source === null) {
    // The page cannot invent. With neither a wired read nor the labelled mock it
    // says it has read nothing, rather than defaulting to a fabricated dashboard
    // — the silent shadowing the review found on this page.
    return (
      <IdeShell
        breadcrumb={["codehaven", "overview"]}
        activity="files"
        sidebar={null}
        tabs={TABS}
        activeTab="overview"
        statusLeft="Not read · overview"
        statusRight={STATUS_RIGHT}
      >
        <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
          <header>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Dashboard</h1>
          </header>
          <p className="mt-4 max-w-[60ch] text-[13px] leading-relaxed text-fg-3">
            Not read yet. This page paints nothing until a caller hands in a workspace read: no
            session, lane, member or chart appears here on its own, because a dashboard that invented
            them would read as an answer.
          </p>
        </div>
      </IdeShell>
    );
  }

  const { workspace } = source;
  // Provenance, not the flag, decides the labelling: `data` wins the source,
  // so a caller that hands in a real read gets a read on the panels it feeds —
  // those wear no sentence even if `shape` is also set, because a disclaimer
  // over a real read would be a false one. `shape` alone draws the mock, and
  // every panel it fills says so. The sidebar is never fed by either: its rows
  // are hardcoded in the component, so `SIDEBAR` wears its sentence always.
  const mock = data === undefined;

  return (
    <IdeShell
      breadcrumb={["codehaven", workspace.slug]}
      activity="files"
      sidebar={SIDEBAR}
      tabs={TABS}
      activeTab="overview"
      statusLeft={`Connected · ${workspace.branch}`}
      statusRight={STATUS_RIGHT}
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
            {mock && (
              <ShapeNote
                className="mt-1.5"
                reason="no route answers what this workspace is or how many members it has, so the identity above is design content, not a server answer."
              />
            )}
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

        {mock && (
          <ShapeNote
            className="mt-6"
            reason="no route reports a workspace's open sessions, active lanes, incoming changes or members, so each count and its sparkline below is the shape those metrics will take."
          />
        )}
        <StatGrid metrics={source.metrics} />

        {mock && (
          <ShapeNote
            className="mt-3"
            reason="no route answers what needs a person here, so the items below are examples of what that list will hold."
          />
        )}
        <NeedsYou className="mt-3" entries={source.needs} onOpen={navigate} />

        {mock && (
          <ShapeNote
            className="mt-3"
            reason="no route reports a lane's history or the workspace's event counts, so the two series below are the shape those charts will take, not a measurement."
          />
        )}
        <div className="mt-3 grid gap-3 lg:grid-cols-[1.6fr_1fr]">
          <LiveLineChart
            title="Lanes over the session"
            detail="Every lane, sampled at each checkpoint since the session started."
            label="lanes over the session"
            series={source.lanes}
          />
          <StatCardLine
            title="Events per hour"
            detail="Every event across the workspace, last 24 hours."
            label="events per hour"
            values={source.events}
          />
        </div>

        {mock && (
          <ShapeNote
            className="mt-3"
            reason="no route reports what happened in this workspace, and no route fills the health rows beside it, so both below are the shape those reads will take."
          />
        )}
        <div className="mt-3 grid gap-3 lg:grid-cols-[1.6fr_1fr]">
          <ActivityFeed entries={source.activity} shape={mock} />
          <WorkspaceHealth rows={source.health} shape={mock} />
        </div>
      </div>
    </IdeShell>
  );
};
