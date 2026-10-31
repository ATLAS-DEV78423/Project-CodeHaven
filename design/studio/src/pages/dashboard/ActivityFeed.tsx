import { Fragment, type ReactNode } from "react";
import { CircleDot, Clock, GitBranch, MessageSquare, Sparkles } from "lucide-react";
import { AnimatedList } from "../../components/magicui/animated-list.tsx";
import { MotionConfig } from "motion/react";
import { cn } from "../../lib/cn.ts";
import type { ActivityEntry, ActivityKind } from "./data.ts";

const ICON: Record<ActivityKind, ReactNode> = {
  snapshot: <Sparkles size={12} />,
  lane: <GitBranch size={12} />,
  comment: <MessageSquare size={12} />,
  session: <CircleDot size={12} />,
};

const Line = ({ entry }: { readonly entry: ActivityEntry }) => (
  <div className="flex w-full gap-3 py-2.5">
    <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/5 text-fg-4">
      {ICON[entry.kind]}
    </span>
    <p className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-fg-2">
      {entry.parts.map((part, index) => (
        <Fragment key={index}>
          {part.strong === true ? (
            <strong className="font-medium text-fg">{part.text}</strong>
          ) : part.code === true ? (
            <code className="font-mono text-[11px]">{part.text}</code>
          ) : (
            part.text
          )}
        </Fragment>
      ))}
    </p>
    <span className="shrink-0 text-[11px] text-fg-4">{entry.time}</span>
  </div>
);

export interface ActivityFeedProps {
  /** Oldest first: the list reveals itself in order and rests newest on top. */
  readonly entries: readonly ActivityEntry[];
  readonly className?: string;
}

export const ActivityFeed = ({ entries, className }: ActivityFeedProps) => (
  <section className={cn("min-w-0 rounded-[16px] border border-line bg-ink-850 p-3", className)}>
    <div className="flex items-center justify-between px-2 py-1.5">
      <h2 className="text-[13px] font-semibold text-fg">Activity</h2>
      <span className="inline-flex items-center gap-1 text-[11px] text-fg-4">
        <Clock aria-hidden size={10} />
        live
      </span>
    </div>
    <MotionConfig reducedMotion="user">
      <AnimatedList delay={320} className="mt-1 gap-0 px-2">
        {entries.map((entry) => (
          <Line key={entry.id} entry={entry} />
        ))}
      </AnimatedList>
    </MotionConfig>
  </section>
);
