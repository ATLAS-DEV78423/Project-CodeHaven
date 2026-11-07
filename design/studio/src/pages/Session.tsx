import { useEffect, useState } from "react";
import { CheckCircle2, CircleDashed, GitBranch, Globe2, ShieldCheck, Terminal } from "lucide-react";
import AiAgentLanes, { type AgentLane, type AgentStep, type ToolKind } from "../components/kokonut/ai-agent-lanes.tsx";
import AiModelSelector, { type ModelOption } from "../components/kokonut/ai-model-selector.tsx";
import AiToolApproval, { type ToolCall } from "../components/kokonut/ai-tool-approval.tsx";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { navigate } from "../lib/router.ts";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { readSessionPage, type LaneWithEvents, type SessionPageState } from "./session/session-data.ts";

const PROVIDERS = ["opencode", "codex", "claude-code", "generic"] as const;
const NO_EFFORT = { id: "default", label: "Default", hint: "The provider's own default. This surface passes no effort flag." };
const PROVIDER_MODELS: ModelOption[] = PROVIDERS.map((id) => ({
  id, name: id, efforts: [NO_EFFORT], defaultEffort: NO_EFFORT.id, disabled: id === "generic",
}));

const LAUNCH: ToolCall = {
  id: "editor-launch-command", tool: "launch", title: "Start the lane",
  input: ["executable  codex", "argv", "  exec", "  --full-auto", "  --cd <approved-worktree>", "cwd         <approved-worktree>"].join("\n"),
  reason: "This command is reviewed and approved in the editor before the bridge starts it.",
  state: "approval-requested",
};

const shortId = (id: string): string => id.slice(0, 8);
const statusLabel = (status: string): string => ({
  working: "Working", waiting: "Waiting", idle: "Idle", interrupted: "Interrupted",
}[status] ?? status);

const eventTool = (type: string): ToolKind => {
  if (type === "browser_activity") return "search";
  if (type === "files_changed") return "write";
  if (type === "approval_waiting") return "read";
  if (type === "progress_summary") return "think";
  return "think";
};

const agentLane = ({ lane, events }: LaneWithEvents): AgentLane => {
  const firstTime = events.length > 0 ? Date.parse(events[0].occurredAt) : 0;
  const steps: AgentStep[] = events.map((event, index) => {
    const start = Math.max(0, (Date.parse(event.occurredAt) - firstTime) / 1000);
    const next = events[index + 1];
    const nextTime = next === undefined ? start + 3 : Math.max(start, (Date.parse(next.occurredAt) - firstTime) / 1000);
    const label = event.detail ?? (event.type === "browser_activity"
      ? `Browser ${event.browserActivity ?? "activity"}`
      : event.type.replaceAll("_", " "));
    return { tool: eventTool(event.type), label, start, end: nextTime > start ? nextTime : start + 0.1, result: event.detail };
  });
  return {
    id: lane.laneId,
    name: shortId(lane.laneId),
    steps,
    summary: events.length === 0 ? "No lane events were returned." : undefined,
  };
};

const Sidebar = ({ state }: { readonly state: SessionPageState }) => {
  if (state.status !== "loaded") return null;
  const leadId = state.lanes[0]?.lane.laneId;
  return <>
    <SidebarSection title="Session">
      <SidebarRow label={state.session.goal} detail={state.session.state} icon={<GitBranch size={13} />} selected />
    </SidebarSection>
    <SidebarSection title="Lanes">
      {state.lanes.length === 0 ? <SidebarRow label="No lanes were returned" icon={<GitBranch size={13} />} /> : state.lanes.map(({ lane }) => (
        <SidebarRow key={lane.laneId} label={shortId(lane.laneId)} detail={lane.providerId} icon={<GitBranch size={13} />}
          selected={lane.laneId === leadId} tone={lane.agentStatus === "working" ? "success" : lane.agentStatus === "waiting" ? "warning" : undefined} />
      ))}
    </SidebarSection>
    <SidebarSection title="Plan">
      {state.planSteps.length === 0 ? <SidebarRow label="No plan steps were returned" icon={<CircleDashed size={13} />} /> : state.planSteps.map((step) => (
        <SidebarRow key={step.stepId} label={step.title} detail={step.state}
          icon={step.state === "done" ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />} />
      ))}
    </SidebarSection>
  </>;
};

export const SessionSurface = ({ state }: { readonly state: SessionPageState }) => {
  const loaded = state.status === "loaded" ? state : null;
  const lead = loaded?.lanes[0];
  const working = loaded?.lanes.filter(({ lane }) => lane.agentStatus === "working").length ?? 0;
  const waiting = loaded?.lanes.filter(({ lane }) => lane.agentStatus === "waiting").length ?? 0;
  const browserActive = loaded?.lanes.some(({ events }) =>
    events.filter((event) => event.type === "browser_activity").at(-1)?.browserActivity === "started") ?? false;
  const title = loaded?.session.goal ?? "Session";
  const leadProvider = lead?.lane.providerId ?? "opencode";

  return <IdeShell
    breadcrumb={["codehaven", loaded?.workspace.name ?? "workspace", "session", title]}
    activity="agents" sidebar={<Sidebar state={state} />}
    tabs={[{ id: "lane", label: lead ? shortId(lead.lane.laneId) : "Session" }, { id: "plan", label: "Plan" }, { id: "comments", label: "Comments" }]}
    activeTab="lane"
    statusLeft={loaded ? `Session ${loaded.session.state} · ${loaded.lanes.length} lanes` : "Session"}
    statusRight={loaded ? <><span>{working} working</span><span>{waiting} waiting</span></> : undefined}
  >
    <div className="mx-auto w-full max-w-[980px] px-5 py-6 sm:px-7">
      {loaded === null ? <section className="rounded-[16px] border border-line bg-ink-850 p-5" role="status">
        <h1 className="text-[20px] font-semibold text-fg">{state.status === "loading" ? "Loading session" : "Session unavailable"}</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-3">{
          state.status === "loading" ? "Reading the workspace, sessions, lanes and plan from the server." :
          state.status === "signed-out" ? "Sign in to read this session." :
          state.status === "no-workspace" ? "No workspace is available for this account." :
          state.status === "no-sessions" ? "No sessions were returned for this workspace." :
          state.status === "refused" ? state.message : "The session data is unavailable."
        }</p>
      </section> : <>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em] text-fg">{lead ? shortId(lead.lane.laneId) : title}</h1>
              <Badge tone="neutral">{loaded.session.state}</Badge>
              {browserActive && <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2 py-[3px] text-[11px] font-medium uppercase tracking-[0.06em] text-violet-300"><Globe2 aria-hidden size={12} />Browsing the web</span>}
            </div>
            <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[11.5px] text-fg-4">
              <Terminal aria-hidden size={12} />{lead?.lane.worktree?.label ?? "No worktree label"}
            </p>
          </div>
          <div className="shrink-0">
            <p className="mb-1 text-right text-[11px] uppercase tracking-[0.06em] text-fg-4">codehaven.provider</p>
            <AiModelSelector models={PROVIDER_MODELS} defaultValue={{ model: leadProvider, effort: NO_EFFORT.id }} />
            <p className="mt-1 text-right font-mono text-[11px] text-fg-4">{PROVIDERS.join(" · ")}</p>
          </div>
        </header>

        <div className="mt-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_330px]">
          <section className="rounded-[16px] border border-line bg-ink-850">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="text-[13px] font-semibold text-fg">Lanes</h2>
              <span className="text-[11px] text-fg-4">{working} working, {waiting} waiting</span>
            </div>
            <div className="p-4">
              {loaded.lanes.length === 0 ? <p className="text-[12px] text-fg-4">No lanes were returned for this session.</p> : <>
                <AiAgentLanes task={title} lanes={loaded.lanes.map(agentLane)} />
                {loaded.lanes.some(({ events }) => events.length === 0) && <p className="mt-2 text-[11px] text-fg-4">No lane events were returned for one or more lanes.</p>}
                {loaded.lanes.flatMap(({ lane, events }) => events.map((event) => <p key={`${lane.laneId}-${event.eventId}`} className="mt-1 text-[11px] text-fg-4">
                  {shortId(lane.laneId)} · {event.detail ?? event.type.replaceAll("_", " ")} · {event.agentState} · {event.occurredAt}
                </p>))}
              </>}
            </div>
            <ul className="divide-y divide-line/60 border-t border-line">
              {loaded.lanes.map(({ lane, events }) => {
                const latest = events.at(-1);
                const activeBrowse = events.filter((event) => event.type === "browser_activity").at(-1)?.browserActivity === "started";
                return <li key={lane.laneId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
                  <span className="min-w-0 truncate text-[12.5px] font-medium text-fg">{shortId(lane.laneId)}</span>
                  <span className="font-mono text-[11px] text-fg-3">{lane.providerId}</span>
                  <span className="text-[11px] text-fg-3">{statusLabel(lane.agentStatus)}</span>
                  {activeBrowse && <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2 py-[3px] text-[10px] font-medium uppercase tracking-[0.06em] text-violet-300"><Globe2 aria-hidden size={11} />Browsing the web</span>}
                  <span className="ml-auto truncate font-mono text-[11px] text-fg-4">
                    {lane.worktree?.label ?? "No worktree label"}{latest ? ` · ${latest.type} · ${latest.agentState} · ${latest.occurredAt}` : " · No events"}
                  </span>
                </li>;
              })}
            </ul>
          </section>

          <div className="flex flex-col gap-3">
            <section className="rounded-[16px] border border-line bg-ink-850 p-4">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold text-fg"><ShieldCheck aria-hidden size={14} className="text-fg-4" />Approve the launch in the editor</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-fg-3">This editor command is reviewed in the editor. The browser cannot launch a lane.</p>
              <fieldset disabled className="mt-3 opacity-70"><AiToolApproval calls={[LAUNCH]} showAlwaysAllow={false} /></fieldset>
            </section>
            <section className="rounded-[16px] border border-violet-500/25 bg-violet-500/[0.06] p-4">
              <h2 className="text-[13px] font-semibold text-fg">Incoming change</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-fg-3">Open incoming changes to see the snapshots currently available for review.</p>
              <div className="mt-3"><Button size="md" variant="secondary" onClick={() => navigate("/incoming-changes")}>Review diff</Button></div>
            </section>
            <section className="rounded-[16px] border border-line bg-ink-850 p-4">
              <h2 className="text-[13px] font-semibold text-fg">Plan</h2>
              {loaded.planSteps.length === 0 ? <p className="mt-2 text-[12px] text-fg-4">No plan steps were returned.</p> : <ol className="mt-2 space-y-2">
                {loaded.planSteps.map((step) => <li key={step.stepId} className="flex items-start gap-2 text-[12px] text-fg-3">
                  {step.state === "done" ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />}{step.title}<span className="ml-auto text-fg-4">{step.state}</span>
                </li>)}
              </ol>}
            </section>
          </div>
        </div>
      </>}
    </div>
  </IdeShell>;
};

export const Session = () => {
  const [state, setState] = useState<SessionPageState>({ status: "loading" });
  useEffect(() => {
    let current = true;
    void readSessionPage().then((result) => { if (current) setState(result); });
    return () => { current = false; };
  }, []);
  return <SessionSurface state={state} />;
};
