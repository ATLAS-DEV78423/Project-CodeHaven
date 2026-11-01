/* Vendored from kokonutui components/kokonutui/ai-agent-lanes.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/ai-agent-lanes.tsx — trimmed: no fork/join connectors, no tooltips. */

import { Check, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../../lib/cn.ts";

export type ToolKind = "think" | "search" | "read" | "write";

export interface AgentStep {
  readonly tool: ToolKind;
  readonly label: string;
  /** Seconds from the start of the run. */
  readonly start: number;
  readonly end: number;
  /** What came back, shown once the step is done. */
  readonly result?: string;
}

export interface AgentLane {
  readonly id: string;
  readonly name: string;
  readonly steps: AgentStep[];
  /** One line the sub-agent hands back to the lead. */
  readonly summary?: string;
}

export interface AIAgentLanesProps {
  readonly task?: string;
  /** The first lane is the lead; the others are sub-agents it starts. */
  readonly lanes?: AgentLane[];
  /** The lead's final answer, revealed as its last step runs. */
  readonly answer?: string;
  readonly className?: string;
}

const EASE = "cubic-bezier(0.23,1,0.32,1)";
const TOOL_STYLE: Record<ToolKind, string> = {
  think: "bg-fg-4",
  search: "bg-violet-300",
  read: "bg-fg-3",
  write: "bg-fg-2",
};
const TOOL_NAME: Record<ToolKind, string> = { think: "Think", search: "Search", read: "Read", write: "Write" };
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const formatTime = (seconds: number): string => `${seconds.toFixed(1)}s`;
const laneEnd = (lane: AgentLane): number => lane.steps.at(-1)?.end ?? 0;

const DEMO_LANES: AgentLane[] = [
  { id: "lead", name: "Lead", steps: [
    { tool: "think", label: "Split the question", start: 0, end: 1.4, result: "Three parts: getting there, where to meet, weather." },
    { tool: "write", label: "Write the answer", start: 10.4, end: 13.6 },
  ] },
  { id: "flights", name: "Flights", summary: "Lisbon and Valencia have the most direct routes", steps: [
    { tool: "search", label: "Direct flights from 11 offices", start: 1.6, end: 3.3 },
    { tool: "read", label: "Compare layovers", start: 3.6, end: 6.2, result: "Lisbon wins on total time" },
  ] },
  { id: "venue", name: "Venue", summary: "Two rooms hold the group", steps: [
    { tool: "search", label: "Rooms for 18", start: 2.2, end: 4.4 },
    { tool: "read", label: "Check availability", start: 4.8, end: 7.6, result: "Both free on the 14th" },
  ] },
];

const DEMO_ANSWER =
  "Fly into Lisbon on the 13th, meet at the Alfama studio at 10:00, and expect rain — bring a jacket.";

export default function AIAgentLanes({ task = "Plan the offsite", lanes = DEMO_LANES, answer = DEMO_ANSWER, className }: AIAgentLanesProps) {
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [selected, setSelected] = useState(0);
  const total = Math.max(...lanes.map(laneEnd), 1);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setNow((value) => {
        if (value >= total) {
          setPlaying(false);
          return total;
        }
        return Math.min(total, value + 0.1);
      });
    }, 100);
    return () => clearInterval(id);
  }, [playing, total]);

  const done = now >= total;
  const lane = lanes[selected] ?? lanes[0];
  const writing = lane === lanes[0] ? lane.steps.at(-1) : undefined;
  const written = writing !== undefined && now >= writing.start
    ? answer.slice(0, Math.round(answer.length * clamp01((now - writing.start) / (writing.end - writing.start))))
    : "";

  return (
    <div data-vendored className={cn("w-full max-w-xl overflow-hidden rounded-xl border border-line bg-ink-870 text-fg", className)}>
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">{task}</p>
          <p className="text-[11px] text-fg-4">
            {done ? `Done in ${formatTime(total)}` : now === 0 ? "Ready" : `Lead agent · ${formatTime(now)}`}
          </p>
        </div>
        <button type="button" aria-label={playing ? "Pause" : "Play"}
          onClick={() => { if (done) setNow(0); setPlaying((value) => !value); }}
          className="ring-focus grid size-8 place-items-center rounded-full border border-line text-fg-2 transition-colors hover:bg-ink-800 hover:text-fg">
          {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
        </button>
        <button type="button" aria-label="Restart" onClick={() => { setNow(0); setPlaying(false); }}
          className="ring-focus grid size-8 place-items-center rounded-full border border-line text-fg-3 transition-colors hover:bg-ink-800 hover:text-fg">
          <RotateCcw className="size-3.5" />
        </button>
      </div>

      <div className="px-4 py-3">
        {lanes.map((entry, laneIndex) => (
          <div key={entry.id} className="flex items-center gap-2 py-1">
            <button type="button" aria-pressed={laneIndex === selected} onClick={() => setSelected(laneIndex)}
              className={cn(
                // w-32, not w-20: at 80px the label cell left ~55px for the name, so every
                // lane rendered as "backe…" and the board's identity column was unreadable.
                "ring-focus -ml-1.5 flex h-7 w-32 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-left text-[12px] transition-colors",
                laneIndex === selected ? "bg-white/8 font-medium text-fg" : "text-fg-3 hover:text-fg",
                now < (entry.steps[0]?.start ?? 0) && "opacity-50",
              )}
            >
              <span className="flex size-3.5 shrink-0 items-center justify-center">
                {now >= laneEnd(entry) ? (
                  <span className="flex size-3.5 items-center justify-center rounded-full bg-success text-ink-950">
                    <Check className="size-2.5" strokeWidth={3} />
                  </span>
                ) : (
                  <span className={cn("size-2 rounded-full", laneIndex === 0 ? "bg-fg" : "ring-[1.5px] ring-inset ring-fg-4")} />
                )}
              </span>
              <span className="truncate">{entry.name}</span>
            </button>

            <div className="relative h-4 flex-1 rounded-[4px] bg-white/[0.03]">
              {entry.steps.map((step) => {
                const progress = clamp01((now - step.start) / (step.end - step.start));
                if (progress <= 0) return null;
                return (
                  <span key={`${step.label}-${step.start}`} title={`${TOOL_NAME[step.tool]}: ${step.label}`}
                    className="absolute top-0 h-4 rounded-[3px]"
                    style={{ left: `${(step.start / total) * 100}%`, width: `${((step.end - step.start) / total) * 100}%` }}>
                    <span
                      className={cn("block h-full rounded-[3px] transition-[clip-path] duration-100", TOOL_STYLE[step.tool])}
                      style={{ clipPath: `inset(0 ${(1 - progress) * 100}% 0 0 round 3px)`, transitionTimingFunction: EASE }}
                    />
                  </span>
                );
              })}
            </div>
          </div>
        ))}

        <div className="mt-2 flex items-center gap-2">
          <span className="w-20 shrink-0 text-[10px] text-fg-4">{formatTime(now)}</span>
          <input type="range" min={0} max={total} step={0.1} value={now} aria-label="Run time" aria-valuetext={formatTime(now)}
            onChange={(event) => { setPlaying(false); setNow(Number(event.target.value)); }}
            className="h-1 flex-1 cursor-ew-resize accent-fg" />
          <span className="w-10 text-right text-[10px] tabular-nums text-fg-4">{formatTime(total)}</span>
        </div>

        <ul className="mt-2 flex items-center gap-3 text-[10px] text-fg-4">
          {(Object.keys(TOOL_NAME) as ToolKind[]).map((tool) => (
            <li key={tool} className="flex items-center gap-1">
              <span className={cn("h-2 w-3 rounded-[2px]", TOOL_STYLE[tool])} />
              {TOOL_NAME[tool]}
            </li>
          ))}
        </ul>
      </div>

      <div className="min-h-[148px] border-t border-line px-4 py-3">
        <p className="mb-2 text-[11px] text-fg-3">
          {lane.name}
          {lane.summary !== undefined && now >= laneEnd(lane) && <span className="text-fg"> · {lane.summary}</span>}
        </p>
        {written !== "" ? (
          <p className="text-[13px] leading-relaxed text-fg-2">{written}</p>
        ) : (
          <ol className="space-y-1.5">
            {lane.steps.filter((step) => now >= step.start).length === 0 && <li className="text-[12px] text-fg-4">Not started yet</li>}
            {lane.steps
              .filter((step) => now >= step.start)
              .map((step) => {
                const finished = now >= step.end;
                return (
                  <li key={`${step.label}-${step.start}`} className="flex items-baseline gap-2 text-[12px]">
                    <span className={cn("size-1.5 shrink-0 rounded-full", finished ? "bg-line-2" : "animate-pulse bg-violet-300 motion-reduce:animate-none")} />
                    <span className="w-14 shrink-0 text-fg-4">{TOOL_NAME[step.tool]}</span>
                    <span className="min-w-0 text-fg-2">{step.label}{finished && step.result !== undefined && <span className="text-fg-4"> → {step.result}</span>}</span>
                  </li>
                );
              })}
          </ol>
        )}
      </div>
    </div>
  );
}
