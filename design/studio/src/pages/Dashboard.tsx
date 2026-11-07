import { GitBranch, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { IdeShell } from "../layouts/IdeShell.tsx";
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
import { readDashboard, type DashboardReadState } from "./dashboard/read.ts";

const TABS = [{ id: "overview", label: "Overview" }, { id: "changes", label: "Incoming changes" }, { id: "members", label: "Members" }];
const STATUS_RIGHT = <><span>UTF-8</span><span>LF</span><span>TypeScript</span></>;
const ShapeNote = ({ reason, className }: { readonly reason: string; readonly className?: string }) =>
  <p className={`text-[11px] leading-relaxed text-fg-4 ${className ?? ""}`}>This section is a shape, not a read: {reason}</p>;

export interface DashboardProps {
  readonly data?: DashboardData;
  readonly shape?: boolean;
  readonly state?: DashboardReadState;
}

export const Dashboard = ({ data, shape = false, state: providedState }: DashboardProps = {}) => {
  const [readState, setReadState] = useState<DashboardReadState>({ status: "loading" });
  useEffect(() => {
    if (providedState === undefined && data === undefined && !shape) void readDashboard().then(setReadState);
  }, [providedState, data, shape]);
  const state = providedState ?? readState;
  if (data === undefined && !shape && state.status !== "loaded") {
    const message = state.status === "loading" ? "Loading workspace dashboard…"
      : state.status === "refused" ? state.message
      : state.status === "signed-out" ? "Sign in to read this workspace."
      : state.status === "no-workspace" ? "No workspace is selected."
      : state.status === "no-sessions" ? "No session is available for this workspace."
      : "The dashboard could not be loaded.";
    return <IdeShell breadcrumb={["codehaven", "overview"]} activity="files" sidebar={null} tabs={TABS} activeTab="overview" statusLeft="Dashboard" statusRight={STATUS_RIGHT}>
      <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7"><h1 className="text-[22px] font-semibold text-fg">Dashboard</h1><p role="status" className="mt-4 text-[13px] text-fg-3">{message}</p></div>
    </IdeShell>;
  }
  const source = data ?? (state.status === "loaded" ? state.data : shape ? DEFAULT_DASHBOARD : null);
  if (source === null) return null;
  const chartShape = shape || (state.status === "loaded" && state.shape);
  const mock = shape && data === undefined;
  return <IdeShell breadcrumb={["codehaven", source.workspace.slug]} activity="files" sidebar={<div className="p-3 text-xs text-fg-3">{source.metrics[0]?.value ?? 0} open sessions · {source.metrics[1]?.value ?? 0} active lanes · {source.workspace.members} members{mock && <ShapeNote className="mt-2" reason="these sidebar counts are design content." />}</div>} tabs={TABS} activeTab="overview" statusLeft={`Connected · ${source.workspace.branch}`} statusRight={STATUS_RIGHT}>
    <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
      <header className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><div className="flex items-center gap-2"><h1 className="truncate text-[22px] font-semibold tracking-[-0.02em] text-fg">{source.workspace.name}</h1><Badge tone="violet">{source.workspace.role}</Badge></div><p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-fg-3"><span className="inline-flex items-center gap-1.5"><GitBranch aria-hidden size={12} />{source.workspace.repository}</span><span aria-hidden>·</span><span>{source.workspace.members} members</span><span aria-hidden>·</span><span>{source.workspace.branch}</span></p>{mock && <ShapeNote className="mt-1.5" reason="workspace identity is design content." />}</div><div className="flex shrink-0 gap-2"><Button size="md" variant="secondary" onClick={() => navigate("/settings/invitations")}>Invite</Button><Button size="md" icon={<Play size={13} />} onClick={() => navigate("/session")}>Start a session</Button></div></header>
      {mock && <ShapeNote className="mt-6" reason="counts and trends are design content." />}{!mock && chartShape && <ShapeNote className="mt-6" reason="the metric counts are read; sparkline history has no route behind it." />}<StatGrid metrics={source.metrics} />
      {mock && <ShapeNote className="mt-3" reason="the needs-you entries are design content." />}<NeedsYou className="mt-3" entries={source.needs} onOpen={navigate} />
      {chartShape && <ShapeNote className="mt-3" reason="no route reports lane history or per-hour event buckets." />}
      <div className="mt-3 grid gap-3 lg:grid-cols-[1.6fr_1fr]"><LiveLineChart title="Lanes over the session" detail="Historical lane counts are unavailable." label="lanes over the session" series={source.lanes} /><StatCardLine title="Events per hour" detail="Per-hour event buckets are unavailable." label="events per hour" values={source.events} /></div>
      {mock && <ShapeNote className="mt-3" reason="activity and health values are design content." />}
      <div className="mt-3 grid gap-3 lg:grid-cols-[1.6fr_1fr]"><ActivityFeed entries={source.activity} shape={mock} /><WorkspaceHealth rows={source.health} shape={mock} /></div>
    </div>
  </IdeShell>;
};
