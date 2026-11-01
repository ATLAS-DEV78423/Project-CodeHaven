/* Vendored from kokonutui components/kokonutui/metric-card.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/metric-card.tsx
 * Trimmed: the day cursor, range selection, event pins and the shape morph are
 * dropped. Value, delta against the previous period, the period switch, the
 * area chart and the breakdown are kept. */

import { useMemo, useState } from "react";
import { cn } from "../../lib/cn.ts";

const W = 400;
const H = 120;
const DAY = 86_400_000;
const SWATCHES = ["bg-fg", "bg-fg-2", "bg-fg-3", "bg-line-2"];

export interface MetricPoint {
  /** YYYY-MM-DD */
  readonly date: string;
  /** One value per segment, in the order of `segments`. */
  readonly parts: number[];
}

export interface MetricCardProps {
  readonly label?: string;
  /** Names of the parts that add up to the metric. */
  readonly segments?: string[];
  /** Daily values, oldest first. Needs twice the longest period. */
  readonly data?: MetricPoint[];
  readonly periods?: readonly number[];
  readonly defaultPeriod?: number;
  readonly className?: string;
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/** Seeded, so server and browser draw the same chart. */
const demoData = (days: number, end: string): MetricPoint[] => {
  let seed = 42;
  const random = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  const last = Date.parse(`${end}T00:00:00Z`);
  const out: MetricPoint[] = [];
  let plans = 820;
  let usage = 380;
  for (let i = 0; i < days; i += 1) {
    const time = last - (days - 1 - i) * DAY;
    const weekday = new Date(time).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    plans += 1.6 + (random() - 0.5) * 9;
    usage += 0.9 + (random() - 0.5) * 14;
    out.push({
      date: new Date(time).toISOString().slice(0, 10),
      parts: [
        Math.round(plans * (0.97 + random() * 0.06)),
        Math.round(usage * (weekend ? 0.72 : 1) * (0.9 + random() * 0.2)),
        Math.round(150 * (0.7 + random() * 0.6) * (weekend ? 0.5 : 1)),
      ],
    });
  }
  return out;
};

const DEFAULT_DATA = demoData(180, "2026-10-14");
const DEFAULT_SEGMENTS = ["Plans", "Usage", "Services"];

const pathOf = (values: readonly number[]): string => {
  const max = Math.max(...values, 1);
  const step = W / Math.max(1, values.length - 1);
  return values
    .map((value, index) => `${index === 0 ? "M" : "L"}${(index * step).toFixed(1)} ${(H - 10 - (value / max) * (H - 20)).toFixed(1)}`)
    .join(" ");
};

const money = (value: number): string => `$${Math.round(value).toLocaleString("en-US")}`;

export default function MetricCard({
  label = "Monthly revenue",
  segments = DEFAULT_SEGMENTS,
  data = DEFAULT_DATA,
  periods = [7, 30, 90],
  defaultPeriod = 30,
  className,
}: MetricCardProps) {
  const [period, setPeriod] = useState(defaultPeriod);
  const info = useMemo(() => {
    const current = data.slice(-period);
    const previous = data.slice(-period * 2, -period);
    const totals = segments.map((_, index) => sum(current.map((point) => point.parts[index] ?? 0)));
    const before = segments.map((_, index) => sum(previous.map((point) => point.parts[index] ?? 0)));
    const total = sum(totals);
    const prior = sum(before);
    return {
      current,
      totals,
      total,
      prior,
      delta: prior === 0 ? 0 : ((total - prior) / prior) * 100,
      path: pathOf(current.map((point) => sum(point.parts))),
      previousPath: previous.length > 1 ? pathOf(previous.map((point) => sum(point.parts))) : "",
    };
  }, [data, period, segments]);

  return (
    <div data-vendored className={cn("w-full max-w-md rounded-xl border border-line bg-ink-870 p-4 text-fg", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[12px] text-fg-3">{label}</p>
          <p className="mt-1 text-[26px] font-semibold leading-none tracking-[-0.02em] tabular-nums">{money(info.total)}</p>
          <p className="mt-2 flex items-center gap-1.5 text-[12px]">
            <span className={cn("tabular-nums", info.delta >= 0 ? "text-success" : "text-danger")}>
              {info.delta >= 0 ? "+" : ""}
              {info.delta.toFixed(1)}%
            </span>
            <span className="text-fg-4">vs previous {period} days</span>
          </p>
        </div>
        <div className="flex shrink-0 gap-1 rounded-lg bg-white/5 p-0.5" role="group" aria-label="Period">
          {periods.map((days) => (
            <button
              key={days}
              type="button"
              aria-pressed={days === period}
              onClick={() => setPeriod(days)}
              className={cn(
                "ring-focus h-7 rounded-md px-2 text-[11.5px] tabular-nums transition-colors duration-150",
                days === period ? "bg-fg text-ink-950" : "text-fg-3 hover:text-fg",
              )}
            >
              {days}d
            </button>
          ))}
        </div>
      </div>

      <div className="relative mt-4 h-32" aria-hidden>
        <svg className="absolute inset-0 h-full w-full overflow-visible" preserveAspectRatio="none" viewBox={`0 0 ${W} ${H}`}>
          <line className="stroke-line" x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} vectorEffect="non-scaling-stroke" />
          {info.previousPath !== "" && (
            <path d={info.previousPath} className="fill-none stroke-line-2" strokeDasharray="3 4" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
          )}
          <path d={info.path} className="fill-none stroke-fg" strokeLinecap="round" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </svg>
      </div>

      <div className="mt-2 flex justify-between text-[11px] text-fg-4 tabular-nums">
        <span>{info.current[0]?.date.slice(5)}</span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 border-t border-dashed border-line-2" />
          Previous period
        </span>
        <span>{info.current.at(-1)?.date.slice(5)}</span>
      </div>

      <ul className="mt-4 space-y-1.5">
        {segments.map((segment, index) => {
          const value = info.totals[index];
          const share = info.total === 0 ? 0 : (value / info.total) * 100;
          return (
            <li key={segment} className="flex items-center gap-2 text-[12px]">
              <span className={cn("size-2 rounded-[3px]", SWATCHES[index % SWATCHES.length])} />
              <span className="text-fg-2">{segment}</span>
              <span className="ml-auto tabular-nums text-fg-3">{money(value)}</span>
              <span className="w-10 text-right tabular-nums text-fg-4">{share.toFixed(1)}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
