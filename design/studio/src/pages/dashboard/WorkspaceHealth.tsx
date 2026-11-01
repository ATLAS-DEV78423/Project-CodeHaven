import { cn } from "../../lib/cn.ts";
import type { HealthRow } from "./data.ts";

/** Four facts the workspace already knows. An empty one is left out by the
 * caller rather than shown as a zero. */
export const WorkspaceHealth = ({
  rows,
  className,
}: {
  readonly rows: readonly HealthRow[];
  readonly className?: string;
}) => (
  <section className={cn("min-w-0 rounded-[16px] border border-line bg-ink-850 p-4", className)}>
    <h2 className="text-[13px] font-semibold text-fg">Workspace health</h2>
    <dl className="mt-3 flex flex-col gap-3 text-[12px]">
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-3">
          <dt className="text-fg-3">{row.label}</dt>
          <dd className="text-right text-fg">{row.value}</dd>
        </div>
      ))}
    </dl>
    <p className="mt-4 border-t border-line pt-3 text-[11.5px] leading-relaxed text-fg-4">
      Every number here is a field the API already returns; an empty workspace shows its own state
      instead of a zero.
    </p>
  </section>
);
