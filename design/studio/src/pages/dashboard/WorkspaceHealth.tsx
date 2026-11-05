import { cn } from "../../lib/cn.ts";
import type { HealthRow } from "./data.ts";

export interface WorkspaceHealthProps {
  readonly rows: readonly HealthRow[];
  readonly className?: string;
  /**
   * `true` on the studio's labelled mock. The footer used to assert "every
   * number here is a field the API already returns" while `DEFAULT_DASHBOARD`
   * invented them — the rotting claim the review named. When the rows are a
   * shape the footer says so; a wired page (a real read) keeps the original
   * claim, which is then true.
   */
  readonly shape?: boolean;
}

/** The facts the workspace knows, in the rows its caller hands in — the count
 * is the caller's, not this component's. An empty one is left out by the caller
 * rather than shown as a zero. */
export const WorkspaceHealth = ({ rows, className, shape = false }: WorkspaceHealthProps) => (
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
      {shape
        ? "This section is a shape, not a read: no route reports the workspace's presence or last snapshot, so the values above are examples of what that list will hold."
        : "Every number here is a field the API already returns; an empty workspace shows its own state instead of a zero."}
    </p>
  </section>
);
