/** A trend line, drawn by hand: bklit's sparkline is 1,209 lines and cannot
 * meet the 200-line ceiling, so this keeps only the shape it needs. */

import { cn } from "../../lib/cn.ts";

export interface SparklineProps {
  readonly values: readonly number[];
  readonly label: string;
  readonly className?: string;
}

export function Sparkline({ values, label, className }: SparklineProps) {
  const width = 96;
  const height = 24;
  const pad = 2;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const point = (value: number, index: number) => {
    const x = pad + (index / Math.max(1, values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((value - min) / span) * (height - pad * 2);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  };
  const rising = (values.at(-1) ?? 0) >= (values[0] ?? 0);

  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: ${values.join(", ")}`}
      className={cn("h-6 w-24 overflow-visible", className)}>
      <polyline points={values.map(point).join(" ")} fill="none" stroke="currentColor" strokeWidth={1.5}
        strokeLinecap="round" strokeLinejoin="round" className={rising ? "text-success" : "text-danger"} />
    </svg>
  );
}
