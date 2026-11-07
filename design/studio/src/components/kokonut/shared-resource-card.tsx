import { Brain, Check, Globe2, Sparkles } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import { Badge } from "../../ui/Badge.tsx";
import type { AgentId } from "./agent-workspace-card.tsx";

export type ResourceId = "memory" | "browser" | "skills";

interface SharedResourceCardProps {
  readonly kind: ResourceId;
  readonly activeAgent?: AgentId;
  readonly onActivate: (agent: AgentId) => void;
}

const RESOURCE_META: Record<ResourceId, { readonly title: string; readonly subtitle: string; readonly icon: typeof Brain }> = {
  memory: { title: "Central memory", subtitle: "Shared state for both lanes", icon: Brain },
  browser: { title: "Shared browser", subtitle: "One preview surface for the session", icon: Globe2 },
  skills: { title: "Installed skills", subtitle: "Capabilities available to every agent", icon: Sparkles },
};

const INSTALLED_SKILLS = ["project-feature", "project-test", "project-debug", "memorix-memory", "opencode", "ui-ux-review"] as const;

export const SharedResourceCard = ({ kind, activeAgent, onActivate }: SharedResourceCardProps) => {
  const meta = RESOURCE_META[kind];
  const Icon = meta.icon;
  return (
    <section className={cn("shared-resource-card rounded-[16px] border border-line-2 bg-ink-850/95 p-3.5 shadow-[0_18px_55px_rgba(0,0,0,0.34)] backdrop-blur", activeAgent !== undefined && "shared-resource-card--active")} aria-labelledby={`${kind}-resource-title`}>
      <header className="flex items-start gap-2.5">
        <div className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-violet-500/15 text-violet-300"><Icon aria-hidden size={15} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 id={`${kind}-resource-title`} className="truncate text-[12px] font-semibold text-fg">{meta.title}</h2>
            <span className="size-1.5 rounded-full bg-success" />
            <span className="text-[10px] text-success">Ready</span>
          </div>
          <p className="mt-0.5 text-[10px] text-fg-4">{meta.subtitle}</p>
        </div>
        <Badge tone={activeAgent === undefined ? "neutral" : "violet"}>{activeAgent === undefined ? "Idle" : `${activeAgent === "alex" ? "Alex" : "Sarah"} active`}</Badge>
      </header>

      {kind === "memory" && (
        <div className="mt-3 space-y-2 rounded-[10px] border border-line bg-ink-900/75 p-2.5 text-[10px]">
          <div className="flex items-center justify-between"><span className="text-fg-3">Shared state</span><span className="font-mono text-fg-4">v2.1 · current</span></div>
          <div className="flex items-center justify-between"><span className="text-fg-3">Conversation history</span><span className="font-mono text-fg-4">24 entries</span></div>
          <div className="flex items-center justify-between"><span className="text-fg-3">Project metadata</span><span className="font-mono text-fg-4">142 files</span></div>
        </div>
      )}

      {kind === "browser" && (
        <div className="mt-3 overflow-hidden rounded-[10px] border border-line bg-ink-950">
          <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
            <span className="size-1.5 rounded-full bg-danger/70" /><span className="size-1.5 rounded-full bg-warning/70" /><span className="size-1.5 rounded-full bg-success/70" />
            <span className="ml-1 truncate font-mono text-[9px] text-fg-4">localhost:4173/session</span>
          </div>
          <div className="grid h-[70px] place-items-center bg-gradient-to-br from-ink-800 to-ink-950">
            <div className="flex items-center gap-2 text-[10px] text-fg-3"><Globe2 aria-hidden size={14} /> Shared preview ready</div>
          </div>
        </div>
      )}

      {kind === "skills" && (
        <ul className="mt-3 grid grid-cols-2 gap-1.5 rounded-[10px] border border-line bg-ink-900/75 p-2.5">
          {INSTALLED_SKILLS.map((skill) => <li key={skill} className="flex min-w-0 items-center gap-1.5 font-mono text-[10px] text-fg-3"><Check aria-hidden size={12} className="shrink-0 text-success" /><span className="truncate">{skill}</span></li>)}
        </ul>
      )}

      <div className="mt-3 flex items-center gap-1.5 border-t border-line pt-2.5" role="group" aria-label={`Activate ${meta.title} for an agent`}>
        <span className="mr-auto text-[10px] text-fg-4">Interact as</span>
        {(["alex", "sarah"] as const).map((agent) => (
          <button key={agent} type="button" aria-label={`Activate ${meta.title} for ${agent === "alex" ? "Alex" : "Sarah"}`} aria-pressed={activeAgent === agent} onClick={() => onActivate(agent)} className={cn("ring-focus rounded-[7px] border px-2 py-1 text-[10px] text-fg-4 transition-colors hover:border-line-2 hover:text-fg-2", activeAgent === agent && "border-violet-500/60 bg-violet-500/15 text-violet-300")}>
            {agent === "alex" ? "Alex" : "Sarah"}
          </button>
        ))}
      </div>
    </section>
  );
};
