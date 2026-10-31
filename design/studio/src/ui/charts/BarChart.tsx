/** Bars for a short series, drawn by hand for the same reason as Sparkline:
 * bklit's bar-chart.tsx is 746 lines. The values keep their order; the tallest
 * fills the row, the rest are relative to it. */

import { cn } from "../../lib/cn.ts";

export interface BarChartProps {
  readonly values: readonly number[];
  readonly label: string;
  readonly className?: string;
}

export function BarChart({ values, label, className }: BarChartProps) {
  const max = Math.max(...values, 1);

  return (
    <figure className={cn("w-full", className)}>
      <figcaption className="sr-only">{label}</figcaption>
      <ul className="flex h-16 items-end gap-1" aria-hidden>
        {values.map((value, index) => (
          <li key={index} className="flex-1 rounded-t-sm bg-violet-500/60"
            style={{ height: `${Math.max(4, (value / max) * 100)}%` }} />
        ))}
      </ul>
      <p className="mt-1 flex justify-between text-[10px] tabular-nums text-fg-4">
        <span>{label}</span>
        <span>{values.at(-1)}</span>
      </p>
    </figure>
  );
}
