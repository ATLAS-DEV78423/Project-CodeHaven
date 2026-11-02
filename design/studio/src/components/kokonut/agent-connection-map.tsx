import { Activity, Brain, Radio, Workflow } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import type { AgentId, ToolId } from "./agent-workspace-card.tsx";

export type LinkId = "alex-memory" | "sarah-memory" | "peer" | "alex-tools" | "sarah-tools" | "alex-browser" | "sarah-browser";

interface LinkDefinition {
  readonly id: LinkId;
  readonly label: string;
  readonly detail: string;
  readonly path: string;
  readonly tone: "violet" | "success" | "warning";
}

const LINKS: readonly LinkDefinition[] = [
  { id: "alex-memory", label: "Alex ↔ memory", detail: "shared state", path: "M 402 188 C 520 86, 650 72, 758 104", tone: "violet" },
  { id: "sarah-memory", label: "Sarah ↔ memory", detail: "history + metadata", path: "M 790 348 C 816 268, 822 184, 852 146", tone: "success" },
  { id: "peer", label: "Alex ↔ Sarah", detail: "lane sync", path: "M 432 404 C 520 358, 586 370, 670 434", tone: "warning" },
  { id: "alex-tools", label: "Alex ↔ tools", detail: "files / terminal", path: "M 398 465 C 446 536, 406 602, 328 654", tone: "violet" },
  { id: "sarah-tools", label: "Sarah ↔ tools", detail: "files / terminal", path: "M 892 522 C 898 602, 820 636, 742 672", tone: "success" },
  { id: "alex-browser", label: "Alex ↔ browser", detail: "preview active", path: "M 406 448 C 470 526, 490 594, 450 678", tone: "violet" },
  { id: "sarah-browser", label: "Sarah ↔ browser", detail: "preview ready", path: "M 908 500 C 966 554, 972 638, 878 688", tone: "success" },
];

export interface AgentConnectionMapProps {
  readonly activeLink: LinkId;
  readonly activeTool: Readonly<Record<AgentId, ToolId>>;
  readonly onLinkSelect: (link: LinkId) => void;
}

const linkForTool = (agent: AgentId, tool: ToolId): LinkId => {
  if (tool === "browser") return agent === "alex" ? "alex-browser" : "sarah-browser";
  return agent === "alex" ? "alex-tools" : "sarah-tools";
};

export const AgentConnectionMap = ({ activeLink, activeTool, onLinkSelect }: AgentConnectionMapProps) => {
  const active = LINKS.find((link) => link.id === activeLink);
  return (
    <div className="agent-connection-map pointer-events-none absolute inset-0 z-0" aria-label="Agent communication map">
      <svg className="agent-graph-svg" viewBox="0 0 1000 760" preserveAspectRatio="none" role="img" aria-label="Connection lines between agents, tools, and central memory">
        <defs>
          <filter id="connection-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        {LINKS.map((link) => (
          <g key={link.id} className={cn(`connection-group--${link.tone}`, activeLink === link.id && "is-active")}>
            <path className="connection-line" d={link.path} />
            <path className="connection-line connection-line--active" d={link.path} filter="url(#connection-glow)" />
            {activeLink === link.id && <circle className="connection-pulse" cx={link.id.includes("memory") ? "746" : link.id === "peer" ? "555" : link.id.includes("browser") ? "470" : "735"} cy={link.id.includes("memory") ? "97" : link.id === "peer" ? "381" : link.id.includes("browser") ? "650" : "642"} r="4" />}
          </g>
        ))}
      </svg>

      <div className="agent-link-legend pointer-events-auto absolute inset-x-3 bottom-3 flex flex-col gap-2 sm:inset-x-5 sm:bottom-4">
        <div className="flex items-center gap-2 text-[10px] text-fg-4">
          <Workflow aria-hidden size={13} className="text-violet-300" />
          <span>Active channel</span>
          <span className="truncate font-mono text-fg-3">{active?.label} · {active?.detail}</span>
          <Radio aria-hidden size={12} className="ml-auto animate-pulse text-success" />
          <span className="text-success">streaming</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {LINKS.map((link) => (
            <button
              key={link.id}
              type="button"
              aria-label={`Select ${link.label} connection`}
              aria-pressed={activeLink === link.id}
              onClick={() => onLinkSelect(link.id)}
              className={cn(
                "ring-focus inline-flex items-center gap-1.5 rounded-[7px] border bg-ink-900/90 px-2 py-1.5 text-[10px] text-fg-4 backdrop-blur transition-colors hover:text-fg-2",
                activeLink === link.id ? "border-violet-500/60 text-violet-300" : "border-line",
              )}
            >
              <span className={cn("size-1.5 rounded-full bg-fg-4", activeLink === link.id && "animate-pulse bg-violet-500")} />
              {link.label}
            </button>
          ))}
        </div>
        <div className="sr-only" aria-live="polite">
          {active?.label} is active. {activeTool.alex} and {activeTool.sarah} tools selected.
        </div>
      </div>
      <div className="absolute left-[45%] top-[24%] hidden items-center gap-1.5 rounded-full border border-line bg-ink-900/80 px-2 py-1 text-[9px] text-fg-4 backdrop-blur lg:flex">
        <Brain aria-hidden size={11} className="text-violet-300" /> shared context
      </div>
      <div className="absolute left-[48%] top-[48%] hidden items-center gap-1.5 rounded-full border border-line bg-ink-900/80 px-2 py-1 text-[9px] text-fg-4 backdrop-blur lg:flex">
        <Activity aria-hidden size={11} className="text-warning" /> peer handoff
      </div>
      <div className="absolute left-[7%] top-[86%] hidden text-[9px] text-fg-4 sm:block">tool activity</div>
    </div>
  );
};

export const activeLinkForTool = linkForTool;
