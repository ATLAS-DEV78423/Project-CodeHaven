import { cn } from "../../lib/cn.ts";
import type { AgentId } from "./agent-workspace-card.tsx";
import type { ResourceId } from "./shared-resource-card.tsx";

export type LinkId = "alex-memory" | "sarah-memory" | "alex-browser" | "sarah-browser" | "alex-skills" | "sarah-skills" | "peer";

interface LinkDefinition {
  readonly id: LinkId;
  readonly label: string;
  readonly path: string;
}

const LINKS: readonly LinkDefinition[] = [
  { id: "alex-skills", label: "Alex ↔ installed skills", path: "M 286 318 C 230 240, 186 190, 190 142" },
  { id: "sarah-skills", label: "Sarah ↔ installed skills", path: "M 620 330 C 520 240, 370 180, 270 142" },
  { id: "alex-browser", label: "Alex ↔ browser", path: "M 424 315 C 430 240, 460 190, 490 142" },
  { id: "sarah-browser", label: "Sarah ↔ browser", path: "M 676 340 C 640 245, 570 180, 530 142" },
  { id: "alex-memory", label: "Alex ↔ memory", path: "M 454 300 C 600 190, 730 155, 820 142" },
  { id: "sarah-memory", label: "Sarah ↔ memory", path: "M 850 352 C 920 260, 900 180, 870 142" },
  { id: "peer", label: "Alex ↔ Sarah", path: "M 438 520 C 520 470, 590 470, 670 520" },
];

export interface AgentConnectionMapProps {
  readonly activeLink: LinkId;
}

export const linkForResource = (agent: AgentId, resource: ResourceId): LinkId => `${agent}-${resource}` as LinkId;

export const AgentConnectionMap = ({ activeLink }: AgentConnectionMapProps) => {
  const active = LINKS.find((link) => link.id === activeLink);
  return (
    <div className="agent-connection-map pointer-events-none absolute inset-0 z-0" aria-label="Agent communication map">
      <svg className="agent-graph-svg" viewBox="0 0 1000 920" preserveAspectRatio="none" role="img" aria-label="Animated pathways between agents and shared resources">
        <defs>
          <filter id="connection-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        {LINKS.map((link) => (
          <g key={link.id} role="img" aria-label={link.label} className={cn("connection-group--violet", activeLink === link.id && "is-active")}>
            <path className="connection-line" d={link.path} />
            <path className="connection-line connection-line--active" d={link.path} filter="url(#connection-glow)" />
          </g>
        ))}
      </svg>
      <div className="sr-only" aria-live="polite">
        {active?.label} is active and its pathway is glowing.
      </div>
    </div>
  );
};
