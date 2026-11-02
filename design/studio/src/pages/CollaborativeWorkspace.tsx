import { useEffect, useMemo, useState } from "react";
import { Brain, GitBranch, MemoryStick, Network, Play, Sparkles } from "lucide-react";
import { AgentConnectionMap, activeLinkForTool, type LinkId } from "../components/kokonut/agent-connection-map.tsx";
import { AgentWorkspaceCard, type AgentFile, type AgentId, type AgentTask, type ToolId } from "../components/kokonut/agent-workspace-card.tsx";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { cn } from "../lib/cn.ts";

const INITIAL_TASKS: Readonly<Record<AgentId, readonly AgentTask[]>> = {
  alex: [
    { id: "map", label: "Map the shared session state", done: true },
    { id: "auth", label: "Implement shared authentication", done: true },
    { id: "handoff", label: "Publish the lane handoff", done: false },
    { id: "test", label: "Run the collaboration checks", done: false },
  ],
  sarah: [
    { id: "review", label: "Review the session handoff", done: true },
    { id: "memory", label: "Read the approved memory", done: true },
    { id: "conflict", label: "Resolve the route conflict", done: false },
    { id: "browser", label: "Verify the browser preview", done: false },
  ],
};

const AGENT_FILES: Readonly<Record<AgentId, readonly AgentFile[]>> = {
  alex: [
    { path: "src/session/shared-state.ts", change: "modified" },
    { path: "src/auth/identity.ts", change: "added" },
    { path: "tests/session-sync.test.ts", change: "review" },
  ],
  sarah: [
    { path: "src/routes/session.ts", change: "modified" },
    { path: "src/ui/Workspace.tsx", change: "added" },
    { path: "docs/handoff.md", change: "review" },
  ],
};

const PLAYBACK: readonly LinkId[] = ["alex-browser", "alex-memory", "peer", "sarah-memory", "sarah-browser", "sarah-tools", "alex-tools"];

const currentActivity = (link: LinkId): { readonly title: string; readonly detail: string } => {
  if (link === "peer") return { title: "Alex and Sarah are syncing the lane handoff", detail: "coordination/replay · 2 messages in flight" };
  if (link.includes("memory")) return { title: `${link.startsWith("alex") ? "Alex" : "Sarah"} is reading shared memory`, detail: "shared-state · history · project metadata" };
  if (link.includes("browser")) return { title: `${link.startsWith("alex") ? "Alex" : "Sarah"} is using the browser`, detail: "preview tab · localhost:4173/session" };
  return { title: `${link.startsWith("alex") ? "Alex" : "Sarah"} is working with local tools`, detail: "files · terminal · approved workspace" };
};

const sidebar = (
  <>
    <SidebarSection title="Session">
      <SidebarRow label="Shared agent graph" detail="5 live channels" icon={<Network size={13} />} selected tone="violet" />
    </SidebarSection>
    <SidebarSection title="Agents">
      <SidebarRow label="Alex · Claude" detail="using browser" icon={<Sparkles size={13} />} tone="success" />
      <SidebarRow label="Sarah · Codex" detail="reviewing handoff" icon={<Sparkles size={13} />} tone="success" />
    </SidebarSection>
    <SidebarSection title="Shared state">
      <SidebarRow label="Central memory" detail="24 memories" icon={<Brain size={13} />} tone="violet" />
      <SidebarRow label="Lane handoff" detail="needs review" icon={<GitBranch size={13} />} tone="warning" />
    </SidebarSection>
  </>
);

export const CollaborativeWorkspace = () => {
  const [tasks, setTasks] = useState(INITIAL_TASKS);
  const [activeLink, setActiveLink] = useState<LinkId>("alex-browser");
  const [activeTool, setActiveTool] = useState<Readonly<Record<AgentId, ToolId>>>({ alex: "browser", sarah: "files" });
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    if (!isPlaying) return undefined;
    let index = PLAYBACK.indexOf(activeLink);
    const timer = window.setInterval(() => {
      index = (index + 1) % PLAYBACK.length;
      setActiveLink(PLAYBACK[index]);
    }, 2200);
    return () => window.clearInterval(timer);
  }, [activeLink, isPlaying]);

  const activity = useMemo(() => currentActivity(activeLink), [activeLink]);
  const selectedAgent: AgentId = activeLink.startsWith("sarah") ? "sarah" : "alex";

  const toggleTask = (agent: AgentId, taskId: string): void => {
    setTasks((current) => ({
      ...current,
      [agent]: current[agent].map((task) => task.id === taskId ? { ...task, done: !task.done } : task),
    }));
  };

  const selectTool = (agent: AgentId, tool: ToolId): void => {
    setActiveTool((current) => ({ ...current, [agent]: tool }));
    setActiveLink(activeLinkForTool(agent, tool));
    setIsPlaying(false);
  };

  return (
    <IdeShell
      breadcrumb={["codehaven", "acme-api", "session", "collaborative-workspace"]}
      activity="agents"
      sidebar={sidebar}
      tabs={[{ id: "graph", label: "Agent graph" }, { id: "timeline", label: "Live timeline" }, { id: "memory", label: "Shared memory" }]}
      activeTab="graph"
      statusLeft={`Live channel · ${activity.title}`}
      statusRight={<><span>2 agents</span><span>5 channels</span><span className="text-success">connected</span></>}
      tasks={[
        { id: "agent-trace", label: "Agent trace", detail: `${selectedAgent === "alex" ? "Alex" : "Sarah"} active now`, status: "running" },
        { id: "memory-sync", label: "Memory sync", detail: "Shared state is current", status: "done" },
      ]}
    >
      <div className="mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-fg">Collaborative workspace</h1>
              <Badge tone="success">2 agents live</Badge>
            </div>
            <p className="mt-1.5 max-w-[700px] text-[12px] leading-relaxed text-fg-3">
              See who is working, what each agent is touching, and which shared tool or memory channel carries the activity.
            </p>
          </div>
          <Button
            size="md"
            variant={isPlaying ? "primary" : "secondary"}
            aria-pressed={isPlaying}
            onClick={() => setIsPlaying((playing) => !playing)}
            icon={<Play aria-hidden size={13} className={cn(isPlaying && "fill-current")} />}
          >
            {isPlaying ? "Pause live trace" : "Live trace"}
          </Button>
        </header>

        <div className="mt-4 overflow-x-auto rounded-[20px] border border-line bg-ink-950">
          <section className="agent-graph-grid relative overflow-hidden" aria-labelledby="graph-heading">
            <div className="absolute left-5 top-4 z-10 flex items-center gap-2 text-[10px] uppercase tracking-[0.1em] text-fg-4">
              <Network aria-hidden size={13} className="text-violet-300" />
              <h2 id="graph-heading">Agent communication map</h2>
              <span className="text-fg-4/60">/</span>
              <span>live session</span>
            </div>

            <AgentConnectionMap activeLink={activeLink} activeTool={activeTool} onLinkSelect={(link) => { setActiveLink(link); setIsPlaying(false); }} />

            <div className="agent-memory-card pointer-events-auto absolute right-[3%] top-[4%] z-10 w-[270px] rounded-[16px] border border-line-2 bg-ink-850/95 p-3.5 shadow-[0_18px_55px_rgba(0,0,0,0.34)] backdrop-blur">
              <div className="flex items-start gap-2.5">
                <div className="grid size-8 place-items-center rounded-[9px] bg-violet-500/15 text-violet-300"><MemoryStick aria-hidden size={15} /></div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><h2 className="text-[12px] font-semibold text-fg">Central memory</h2><span className="size-1.5 rounded-full bg-success" /><span className="text-[10px] text-success">Synced</span></div>
                  <p className="mt-0.5 text-[10px] text-fg-4">Shared context available to both lanes</p>
                </div>
              </div>
              <div className="mt-3 space-y-2 rounded-[10px] border border-line bg-ink-900/75 p-2.5 text-[10px]">
                <div className="flex items-center justify-between"><span className="text-fg-3">Shared state</span><span className="font-mono text-fg-4">v2.1 · current</span></div>
                <div className="flex items-center justify-between"><span className="text-fg-3">Conversation history</span><span className="font-mono text-fg-4">24 entries</span></div>
                <div className="flex items-center justify-between"><span className="text-fg-3">Project metadata</span><span className="font-mono text-fg-4">142 files</span></div>
              </div>
              <button type="button" onClick={() => { setActiveLink(selectedAgent === "alex" ? "alex-memory" : "sarah-memory"); setIsPlaying(false); }} className="ring-focus mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-line px-2 py-1.5 text-[10px] text-fg-3 hover:border-violet-500/50 hover:text-violet-300">
                <Brain aria-hidden size={12} /> Focus shared memory
              </button>
            </div>

            <div className="agent-node agent-node--alex pointer-events-auto absolute left-[3%] top-[13%] z-10 w-[43%] max-w-[520px]">
              <AgentWorkspaceCard
                id="alex"
                name="Alex"
                agent="Claude · coding agent"
                initials="AL"
                tasks={tasks.alex}
                files={AGENT_FILES.alex}
                activity={selectedAgent === "alex" ? activity.title : "Waiting for Sarah's handoff"}
                activityDetail={selectedAgent === "alex" ? activity.detail : "peer sync · awaiting review"}
                browserUrl="localhost:4173/session"
                diff={{ additions: 28, deletions: 7 }}
                activeTool={activeTool.alex}
                onTaskToggle={(taskId) => toggleTask("alex", taskId)}
                onToolSelect={(tool) => selectTool("alex", tool)}
              />
            </div>

            <div className="agent-node agent-node--sarah pointer-events-auto absolute left-[49%] top-[29%] z-10 w-[43%] max-w-[520px]">
              <AgentWorkspaceCard
                id="sarah"
                name="Sarah"
                agent="Codex · coding agent"
                initials="SA"
                tasks={tasks.sarah}
                files={AGENT_FILES.sarah}
                activity={selectedAgent === "sarah" ? activity.title : "Watching Alex's shared state"}
                activityDetail={selectedAgent === "sarah" ? activity.detail : "memory stream · read only"}
                browserUrl="localhost:4173/incoming-changes"
                diff={{ additions: 16, deletions: 11 }}
                activeTool={activeTool.sarah}
                onTaskToggle={(taskId) => toggleTask("sarah", taskId)}
                onToolSelect={(tool) => selectTool("sarah", tool)}
              />
            </div>
          </section>
        </div>
      </div>
    </IdeShell>
  );
};
