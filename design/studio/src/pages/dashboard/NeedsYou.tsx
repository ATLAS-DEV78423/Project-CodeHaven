import { FileDiff, MessageSquare } from "lucide-react";
import { Badge } from "../../ui/Badge.tsx";
import { Button } from "../../ui/Button.tsx";
import { cn } from "../../lib/cn.ts";
import type { NeedEntry } from "./data.ts";

export interface NeedsYouProps {
  readonly entries: readonly NeedEntry[];
  readonly onOpen?: (route: string) => void;
  readonly className?: string;
}

/** The panel the page exists for. It holds only what a person has to answer,
 * and when there is nothing it says that in a sentence, not in a card. */
export const NeedsYou = ({ entries, onOpen, className }: NeedsYouProps) => (
  <section className={cn("rounded-[16px] border border-line bg-ink-850 p-4", className)}>
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-[13px] font-semibold text-fg">Needs you</h2>
      {entries.length > 0 ? (
        <Badge tone="warning">{String(entries.length)}</Badge>
      ) : (
        <Badge>Clear</Badge>
      )}
    </div>

    {entries.length === 0 ? (
      <p className="mt-2 max-w-[52ch] text-[12px] leading-relaxed text-fg-3">
        Nothing needs you. Every review is answered and no lane is waiting on a decision.
      </p>
    ) : (
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {entries.map((entry) => {
          const action = entry.action;
          const Icon = entry.kind === "diff" ? FileDiff : MessageSquare;
          return (
            <li
              key={entry.id}
              className={cn(
                "rounded-[10px] border p-3",
                entry.kind === "diff"
                  ? "border-violet-500/25 bg-violet-500/[0.06]"
                  : "border-line bg-ink-800",
              )}
            >
              <p className="flex items-center gap-2 text-[12.5px] font-medium text-fg">
                <Icon
                  aria-hidden
                  size={13}
                  className={entry.kind === "diff" ? "text-violet-300" : "text-fg-4"}
                />
                {entry.title}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-fg-3">
                {entry.detail}
                {entry.code !== undefined && (
                  <>
                    {" "}
                    <code className="font-mono text-[11px] text-fg-2">{entry.code}</code>.
                  </>
                )}
              </p>
              {action !== undefined && (
                <Button
                  size="md"
                  variant="secondary"
                  className="mt-2.5"
                  onClick={() => onOpen?.(action.route)}
                >
                  {action.label}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    )}
  </section>
);
