import { useEffect, useMemo, useState } from "react";
import { Brain, GitBranch, Network, Play, Sparkles } from "lucide-react";
import { AgentConnectionMap, linkForResource, type LinkId } from "../components/kokonut/agent-connection-map.tsx";
import { AgentWorkspaceCard, type AgentFile, type AgentId, type AgentTask } from "../components/kokonut/agent-workspace-card.tsx";
import { SharedResourceCard, type ResourceId } from "../components/kokonut/shared-resource-card.tsx";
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

const PLAYBACK: readonly LinkId[] = ["alex-skills", "alex-browser", "alex-memory", "peer", "sarah-memory", "sarah-browser", "sarah-skills"];

const currentActivity = (link: LinkId): { readonly title: string; readonly detail: string } => {
  if (link === "peer") return { title: "Alex and Sarah are syncing the lane handoff", detail: "coordination/replay · 2 messages in flight" };
  if (link.includes("memory")) return { title: `${link.startsWith("alex") ? "Alex" : "Sarah"} is reading shared memory`, detail: "shared-state · history · project metadata" };
  if (link.includes("browser")) return { title: `${link.startsWith("alex") ? "Alex" : "Sarah"} is using the browser`, detail: "preview tab · localhost:4173/session" };
  return { title: `${link.startsWith("alex") ? "Alex" : "Sarah"} is using installed skills`, detail: "project-feature · project-test · opencode" };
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
      <SidebarRow label="Shared browser" detail="ready" icon={<Network size={13} />} tone="success" />
      <SidebarRow label="Installed skills" detail="6 available" icon={<Sparkles size={13} />} tone="violet" />
      <SidebarRow label="Lane handoff" detail="needs review" icon={<GitBranch size={13} />} tone="warning" />
    </SidebarSection>
  </>
);

export const CollaborativeWorkspace = () => {
  const [tasks, setTasks] = useState(INITIAL_TASKS);
  const [activeLink, setActiveLink] = useState<LinkId>("alex-browser");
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

  const selectResource = (agent: AgentId, resource: ResourceId): void => {
    setActiveLink(linkForResource(agent, resource));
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
    >
      <div className="mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-fg">Collaborative workspace</h1>
              <Badge tone="success">2 agents live</Badge>
            </div>
            <p className="mt-1.5 max-w-[700px] text-[12px] leading-relaxed text-fg-3">
              See who is working, what each agent is touching, and which shared resource carries the activity.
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

            <AgentConnectionMap activeLink={activeLink} />

            <div className="agent-resource-card agent-resource-card--skills pointer-events-auto absolute left-[3%] top-[4%] z-10 w-[270px]">
              <SharedResourceCard kind="skills" activeAgent={activeLink.includes("skills") ? selectedAgent : undefined} onActivate={(agent) => selectResource(agent, "skills")} />
            </div>
            <div className="agent-resource-card agent-resource-card--browser pointer-events-auto absolute left-[37%] top-[4%] z-10 w-[270px]">
              <SharedResourceCard kind="browser" activeAgent={activeLink.includes("browser") ? selectedAgent : undefined} onActivate={(agent) => selectResource(agent, "browser")} />
            </div>
            <div className="agent-resource-card agent-resource-card--memory pointer-events-auto absolute right-[3%] top-[4%] z-10 w-[270px]">
              <SharedResourceCard kind="memory" activeAgent={activeLink.includes("memory") ? selectedAgent : undefined} onActivate={(agent) => selectResource(agent, "memory")} />
            </div>

            <div className="agent-node agent-node--alex pointer-events-auto absolute left-[3%] top-[30%] z-10 w-[43%] max-w-[520px]">
              <AgentWorkspaceCard
                id="alex"
                name="Alex"
                agent="Claude · coding agent"
                initials="AL"
                tasks={tasks.alex}
                files={AGENT_FILES.alex}
                activity={selectedAgent === "alex" ? activity.title : "Waiting for Sarah's handoff"}
                activityDetail={selectedAgent === "alex" ? activity.detail : "peer sync · awaiting review"}
                diff={{ additions: 28, deletions: 7 }}
                onTaskToggle={(taskId) => toggleTask("alex", taskId)}
              />
            </div>

            <div className="agent-node agent-node--sarah pointer-events-auto absolute left-[49%] top-[34%] z-10 w-[43%] max-w-[520px]">
              <AgentWorkspaceCard
                id="sarah"
                name="Sarah"
                agent="Codex · coding agent"
                initials="SA"
                tasks={tasks.sarah}
                files={AGENT_FILES.sarah}
                activity={selectedAgent === "sarah" ? activity.title : "Watching Alex's shared state"}
                activityDetail={selectedAgent === "sarah" ? activity.detail : "memory stream · read only"}
                diff={{ additions: 16, deletions: 11 }}
                onTaskToggle={(taskId) => toggleTask("sarah", taskId)}
              />
            </div>
          </section>
        </div>
      </div>
    </IdeShell>
  );
};
