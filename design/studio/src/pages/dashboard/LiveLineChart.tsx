import { cn } from "../../lib/cn.ts";
import type { LaneSeries, LaneTone } from "./data.ts";

const W = 600;
const H = 150;
const PAD = 6;

const STROKE: Record<LaneTone, string> = {
  violet: "stroke-violet-500",
  success: "stroke-success",
  warning: "stroke-warning",
};

const SWATCH: Record<LaneTone, string> = {
  violet: "bg-violet-500",
  success: "bg-success",
  warning: "bg-warning",
};

export interface LiveLineChartProps {
  /** One entry per series. The caller owns the series; this file owns the axes. */
  readonly series: readonly LaneSeries[];
  readonly label: string;
  readonly title: string;
  readonly detail: string;
  readonly className?: string;
}

const pathOf = (values: readonly number[], max: number): string => {
  const step = (W - PAD * 2) / Math.max(1, values.length - 1);
  return values
    .map((value, index) => {
      const x = PAD + index * step;
      const y = H - PAD - (value / max) * (H - PAD * 2);
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
};

/** Lanes over the session. One line per series, a legend that names each, and
 * the count as a word so the state never rides on colour alone. */
export const LiveLineChart = ({ series, label, title, detail, className }: LiveLineChartProps) => {
  const max = Math.max(...series.flatMap((line) => line.values), 1);

  return (
    <figure className={cn("min-w-0 rounded-[16px] border border-line bg-ink-850 p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold text-fg">{title}</h2>
          <p className="mt-1 text-[11.5px] text-fg-3">{detail}</p>
        </div>
        <p className="shrink-0 text-[11px] tabular-nums text-fg-4">peak {max}</p>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${label}: ${series.map((line) => `${line.name} ${line.values.join(", ")}`).join("; ")}`}
        className="mt-3 h-32 w-full"
      >
        {[0, 1, 2, 3].map((tick) => {
          const y = PAD + (tick / 3) * (H - PAD * 2);
          return (
            <line
              key={tick}
              x1={0}
              x2={W}
              y1={y}
              y2={y}
              vectorEffect="non-scaling-stroke"
              className="stroke-line"
            />
          );
        })}
        {series.map((line) => (
          <path
            key={line.name}
            d={pathOf(line.values, max)}
            fill="none"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            className={STROKE[line.tone]}
          />
        ))}
      </svg>

      <div className="mt-1 flex justify-between text-[11px] text-fg-4">
        <span>session start</span>
        <span>now</span>
      </div>

      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
        {series.map((line) => (
          <li key={line.name} className="flex items-center gap-1.5 text-[11.5px] text-fg-3">
            <span aria-hidden className={cn("h-[2px] w-3 rounded-full", SWATCH[line.tone])} />
            {line.name}
            <span className="tabular-nums text-fg">{line.values.at(-1) ?? 0}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
};
