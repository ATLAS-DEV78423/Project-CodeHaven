import { NumberTicker } from "../../components/magicui/number-ticker.tsx";
import { useReducedMotion } from "motion/react";
import { Sparkline } from "../../ui/charts/Sparkline.tsx";
import { cn } from "../../lib/cn.ts";
import type { Metric } from "./data.ts";

/** One metric: the count ticks up once, the trend says which way it moved.
 * Hover is the app's card gesture — a lighter surface, no lift, no glow. */
const StatCard = ({ metric }: { readonly metric: Metric }) => {
  const reduced = useReducedMotion();

  return (
    <div
      className={cn(
        "min-w-0 rounded-[16px] border p-4 transition-colors duration-150 ease-[cubic-bezier(.2,.6,.2,1)]",
        "hover:border-line-2 hover:bg-ink-870",
        metric.accent === true
          ? "border-violet-500/25 bg-violet-500/[0.06]"
          : "border-line bg-ink-850",
      )}
    >
      <p className="text-[11px] font-medium uppercase tracking-[0.07em] text-fg-4">{metric.label}</p>
      <div className="mt-2 flex items-end justify-between gap-3">
        <p className="text-[26px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-fg">
          {reduced === true ? metric.value : <NumberTicker value={metric.value} />}
        </p>
        <Sparkline values={metric.trend} label={`${metric.label} over the last 14 days`} />
      </div>
      <p className="mt-2 text-[12px] text-fg-3">{metric.detail}</p>
    </div>
  );
};

/** Four is the shape the data supports. One column on a phone, two while the
 * sidebar is open at 1100, four once there is room for four. */
export const StatGrid = ({ metrics }: { readonly metrics: readonly Metric[] }) => (
  <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
    {metrics.map((metric) => (
      <StatCard key={metric.label} metric={metric} />
    ))}
  </div>
);
