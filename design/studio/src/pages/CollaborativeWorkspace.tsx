import { useEffect, useState } from "react";
import { Brain, Globe2, Network, Sparkles } from "lucide-react";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Badge } from "../ui/Badge.tsx";
import { readCollaborativeWorkspace, type CollaborativeWorkspaceState } from "./collaborative-workspace/read.ts";

export type { CollaborativeWorkspaceState } from "./collaborative-workspace/read.ts";

const sidebar = <SidebarSection title="Session"><SidebarRow label="Collaborative workspace" detail="Session data" icon={<Network size={13} />} selected tone="violet" /></SidebarSection>;

const Status = ({ state }: { readonly state: CollaborativeWorkspaceState }) => {
  const message = state.status === "loading" ? "Loading collaborative workspace…"
    : state.status === "signed-out" ? "Sign in to view the collaborative workspace."
      : state.status === "no-workspace" ? "No workspace is selected. Select a workspace to continue."
        : state.status === "no-sessions" ? "No session is available in this workspace."
          : state.status === "refused" ? `Workspace data could not be loaded: ${state.message}` : null;
  return message === null ? null : <p role="status" className="rounded-[14px] border border-line bg-ink-850 p-5 text-[13px] text-fg-3">{message}</p>;
};

export const CollaborativeWorkspaceView = ({ state, now = Date.now() }: { readonly state: CollaborativeWorkspaceState; readonly now?: number }) => {
  const loaded = state.status === "loaded" ? state : null;
  const session = loaded?.sessionPage;
  const lanes = session?.lanes ?? [];
  const members = new Map(loaded?.members.map((member) => [member.userId, member.displayName ?? member.userId]) ?? []);
  const slots = lanes.slice(0, 2);
  const additional = lanes.length > 2 ? lanes.length - 2 : 0;
  return <IdeShell breadcrumb={["codehaven", session?.workspace.name ?? "workspace", "session", "collaborative-workspace"]} activity="agents" sidebar={sidebar} tabs={[{ id: "graph", label: "Agent graph" }, { id: "timeline", label: "Live timeline" }, { id: "memory", label: "Shared memory" }]} activeTab="graph" statusLeft={session ? `Session · ${session.session.goal}` : "Collaborative workspace"} statusRight={<><span>{lanes.length} lanes</span><span>{loaded?.presence.filter((entry) => Date.parse(entry.expiresAt) > now).length ?? 0} live leases</span></>}>
    <main className="mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8">
      <header className="mb-4">
        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-fg">Collaborative workspace</h1>
        {session && <p className="mt-1.5 text-[12px] text-fg-3">{session.session.goal} · {session.workspace.name}</p>}
      </header>
      <Status state={state} />
      {loaded && <>
        <section className="overflow-hidden rounded-[20px] border border-line bg-ink-950 p-5" aria-labelledby="graph-heading">
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.1em] text-fg-4"><Network size={13} className="text-violet-300" /><h2 id="graph-heading">Agent communication map</h2></div>
          <p className="mt-1 text-[10px] text-fg-4">Design-only diagram; lane connections are illustrative.</p>
          <svg className="mt-4 h-28 w-full" viewBox="0 0 1000 120" role="img" aria-label="Design-only connection diagram">
            <path d="M 120 95 C 280 10, 720 10, 880 95" fill="none" stroke="currentColor" strokeWidth="2" className="text-violet-400/60" />
            <path d="M 120 95 L 500 25 L 880 95" fill="none" stroke="currentColor" strokeWidth="1" className="text-violet-400/30" />
            <circle cx="120" cy="95" r="8" className="fill-violet-400" /><circle cx="500" cy="25" r="8" className="fill-fg-3" /><circle cx="880" cy="95" r="8" className="fill-success" />
          </svg>
        </section>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {slots.map(({ lane, events }, index) => {
            const lease = loaded.presence.find((entry) => entry.userId === lane.actorId && entry.sessionId === session?.session.sessionId && Date.parse(entry.expiresAt) > now);
            const tasks = session?.planSteps.filter((step) => step.laneId === lane.laneId) ?? [];
            const lastEvent = [...events].sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt))[0];
            return <article key={lane.laneId} className="rounded-[16px] border border-line-2 bg-ink-850 p-4">
              <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
                <div><h2 className="text-[13px] font-semibold text-fg">{members.get(lane.actorId) ?? `Lane ${index + 1}`}</h2><p className="mt-1 font-mono text-[10px] text-fg-4">{lane.laneId} · {lane.providerId}</p></div>
                <div className="flex gap-2"><Badge tone={lease ? "success" : "neutral"}>{lease ? "Online" : "Offline"}</Badge><Badge tone="violet">{lane.agentStatus}</Badge></div>
              </header>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-[11px]"><div><dt className="text-fg-4">Coordination</dt><dd className="text-fg-2">{lane.coordinationState}</dd></div><div><dt className="text-fg-4">Worktree</dt><dd className="text-fg-2">{lane.worktree ? `${lane.worktree.label} · ${lane.worktree.state}` : "Not reported"}</dd></div></dl>
              <section className="mt-3 rounded-[10px] border border-line bg-ink-900/80 p-3"><h3 className="text-[11px] font-semibold text-fg-2">Assigned plan steps</h3>{tasks.length ? <ul className="mt-2 space-y-1">{tasks.map((task) => <li key={task.stepId} className="flex justify-between gap-2 text-[11px] text-fg-3"><span>{task.title}</span><span className="text-fg-4">{task.state}</span></li>)}</ul> : <p className="mt-2 text-[11px] text-fg-4">No plan steps are assigned to this lane.</p>}</section>
              <p className="mt-3 text-[11px] text-fg-3"><span className="text-fg-4">Last lane event: </span>{lastEvent ? `${lastEvent.type}${lastEvent.detail ? ` · ${lastEvent.detail}` : ""}` : "No lane event was returned."}</p>
            </article>;
          })}
          {slots.length === 0 && <p className="rounded-[14px] border border-line bg-ink-850 p-4 text-[12px] text-fg-4">No lanes were returned for this session.</p>}
        </div>
        {lanes.length < 2 && <p className="mt-3 text-[11px] text-fg-4">{lanes.length === 0 ? "No lanes are available." : "Only one lane is present; the second visual slot is empty."}</p>}
        {additional > 0 && <p className="mt-3 text-[11px] text-fg-4">{additional} additional lane{additional === 1 ? "" : "s"} returned; the two-card view shows the first two.</p>}
        <section className="mt-4 grid gap-3 md:grid-cols-3" aria-label="Local design surfaces">
          {[{ title: "Shared browser", detail: "Local/design-only surface; no browser route or live state is connected.", icon: <Globe2 size={14} /> }, { title: "Shared memory", detail: "Local/design-only surface; no memory route or count is available here.", icon: <Brain size={14} /> }, { title: "Installed skills", detail: "Local/design-only surface; installed skills are not read by this page.", icon: <Sparkles size={14} /> }].map((resource) => <article key={resource.title} className="rounded-[14px] border border-line bg-ink-850 p-3"><h2 className="flex items-center gap-2 text-[12px] font-semibold text-fg">{resource.icon}{resource.title}</h2><p className="mt-2 text-[10px] leading-relaxed text-fg-4">{resource.detail}</p></article>)}
        </section>
        <section className="mt-4 rounded-[14px] border border-line bg-ink-850 p-4"><h2 className="text-[12px] font-semibold text-fg">Recent workspace activity</h2>{loaded.activity.length ? <ul className="mt-2 space-y-1">{loaded.activity.slice(-5).reverse().map((entry) => <li key={entry.eventId} className="text-[11px] text-fg-3">{entry.type} · {members.get(entry.actorId) ?? entry.actorId}</li>)}</ul> : <p className="mt-2 text-[11px] text-fg-4">No workspace activity was returned.</p>}</section>
      </>}
    </main>
  </IdeShell>;
};

export const CollaborativeWorkspace = () => {
  const [state, setState] = useState<CollaborativeWorkspaceState>({ status: "loading" });
  useEffect(() => {
    let current = true;
    void readCollaborativeWorkspace().then((result) => { if (current) setState(result); });
    return () => { current = false; };
  }, []);
  return <CollaborativeWorkspaceView state={state} />;
};
