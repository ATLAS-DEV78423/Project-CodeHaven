import { cn } from "../../lib/cn.ts";

const W = 1000;
const H = 64;
const PAD = 2;

export interface StatCardLineProps {
  /** Hourly buckets, oldest first. The caller owns the series. */
  readonly values: readonly number[];
  /** The accessible name of the line. */
  readonly label: string;
  readonly title: string;
  readonly detail: string;
  readonly className?: string;
}

const pointsOf = (values: readonly number[]): ReadonlyArray<readonly [number, number]> => {
  const max = Math.max(...values, 1);
  const step = (W - PAD * 2) / Math.max(1, values.length - 1);
  return values.map((value, index) => [
    PAD + index * step,
    H - PAD - (value / max) * (H - PAD * 2),
  ] as const);
};

/** A single line over the last day: the shape first, the number second. */
export const StatCardLine = ({ values, label, title, detail, className }: StatCardLineProps) => {
  const points = pointsOf(values);
  const line = points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const area = `${line} L${W - PAD} ${H} L${PAD} ${H} Z`;
  // No history means no path. An empty series produced `d=" L998 64 L2 64 Z"`,
  // which is not a path at all — the browser rejects it with "Expected moveto
  // path command" and logs an error on every render. A series is never invented
  // to fill the gap; the baseline and the axis labels are the whole chart.
  const hasSeries = points.length > 0;
  const peak = Math.max(...values, 0);
  const latest = values.at(-1) ?? 0;

  return (
    <figure className={cn("min-w-0 rounded-[16px] border border-line bg-ink-850 p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold text-fg">{title}</h2>
          <p className="mt-1 text-[11.5px] text-fg-3">{detail}</p>
        </div>
        <p className="shrink-0 text-right text-[11px] tabular-nums text-fg-4">
          peak {peak}/hr
          <span className="mt-0.5 block text-fg-2">{latest} now</span>
        </p>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${label}: ${values.join(", ")}`}
        className="mt-3 h-16 w-full"
      >
        <line
          x1={0}
          x2={W}
          y1={H - 0.5}
          y2={H - 0.5}
          vectorEffect="non-scaling-stroke"
          className="stroke-line"
        />
        {hasSeries && <path d={area} className="fill-violet-500/10" />}
        {hasSeries && <path
          d={line}
          fill="none"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          className="stroke-violet-500"
        />}
      </svg>

      <div className="mt-1 flex justify-between text-[11px] tabular-nums text-fg-4">
        <span>24h ago</span>
        <span>now</span>
      </div>
    </figure>
  );
};
