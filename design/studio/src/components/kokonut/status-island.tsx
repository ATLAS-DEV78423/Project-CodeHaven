/* Vendored from kokonutui components/kokonutui/status-island.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/status-island.tsx — trimmed: no demo playground, no rolling digits. */

import { AnimatePresence, MotionConfig, motion, type Transition } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn.ts";

export type IslandTaskStatus = "running" | "done" | "error";

export interface IslandTask {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly status: IslandTaskStatus;
  /** 0 to 1 while running. Leave it out for work without a known length. */
  readonly progress?: number;
  readonly action?: { readonly label: string; readonly onClick: () => void };
}

export interface StatusIslandProps {
  /** Oldest first; the newest task is the one the island shows. */
  readonly tasks: IslandTask[];
  /** Called when a finished task has been on screen for `dismissAfter`. */
  readonly onDismiss?: (id: string) => void;
  readonly dismissAfter?: number;
  readonly className?: string;
}

const MORPH: Transition = { type: "spring", duration: 0.45, bounce: 0.18 };
const SWAP: Transition = { duration: 0.22, ease: [0.23, 1, 0.32, 1] };
const MAX_PEEK = 2;

const TaskIcon = ({ task }: { readonly task: IslandTask }) => {
  if (task.status === "done") {
    return (
      <svg aria-hidden className="size-4 shrink-0 text-success" fill="none" viewBox="0 0 16 16">
        <circle cx="8" cy="8" r="8" fill="currentColor" opacity="0.18" />
        <motion.path d="M4.75 8.25 7 10.5l4.25-4.75" stroke="currentColor" strokeLinecap="round"
          strokeLinejoin="round" strokeWidth="1.75" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }}
          transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1], delay: 0.08 }} />
      </svg>
    );
  }
  if (task.status === "error") {
    return (
      <svg aria-hidden className="size-4 shrink-0 text-danger" fill="none" viewBox="0 0 16 16">
        <circle cx="8" cy="8" r="8" fill="currentColor" opacity="0.18" />
        <path d="M8 4.5v4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.75" />
        <circle cx="8" cy="11.25" r="1" fill="currentColor" />
      </svg>
    );
  }
  const known = task.progress !== undefined;
  const circumference = 2 * Math.PI * 6;
  const progress = known ? Math.min(1, Math.max(0, task.progress ?? 0)) : 0.25;
  return (
    <svg aria-hidden className={cn("size-4 shrink-0 -rotate-90", !known && "animate-spin motion-reduce:animate-none")} fill="none" viewBox="0 0 16 16">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2" />
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeDasharray={circumference} strokeWidth="2"
        strokeDashoffset={circumference * (1 - progress)} strokeLinecap="round"
        style={{ transition: "stroke-dashoffset 250ms cubic-bezier(0.23,1,0.32,1)" }} />
    </svg>
  );
};

const TaskTrailing = ({ task }: { readonly task: IslandTask }) => {
  if (task.action !== undefined) {
    return (
      <button type="button" onClick={(event) => { event.stopPropagation(); task.action?.onClick(); }}
        className="-my-1 shrink-0 rounded-full bg-white/12 px-2.5 py-1 text-xs font-medium text-white transition-colors duration-150 hover:bg-white/20">
        {task.action.label}
      </button>
    );
  }
  if (task.status === "running" && task.progress !== undefined) {
    return <span className="shrink-0 text-xs tabular-nums text-white/55">{Math.round(Math.min(1, Math.max(0, task.progress)) * 100)}%</span>;
  }
  return null;
};

const TaskRow = ({ task }: { readonly task: IslandTask }) => (
  <div className="flex min-w-0 items-center gap-2.5">
    <TaskIcon task={task} />
    <span className="min-w-0 flex-1 truncate text-[13px] leading-4">
      {task.label}
      {task.detail !== undefined && <span className="text-white/50"> · {task.detail}</span>}
    </span>
    <TaskTrailing task={task} />
  </div>
);

/** A pill that reports background work: it opens into a list on hover or focus. */
export function StatusIsland({ tasks, onDismiss, dismissAfter = 4000, className }: StatusIslandProps) {
  const [open, setOpen] = useState(false);
  const current = tasks.at(-1);
  const behind = Math.min(tasks.length - 1, MAX_PEEK);
  const expanded = open && tasks.length > 0;

  // Finished tasks leave on their own, but never while someone is reading.
  useEffect(() => {
    if (onDismiss === undefined || expanded) return;
    const timers = tasks
      .filter((task) => task.status === "done")
      .map((task) => setTimeout(() => onDismiss(task.id), dismissAfter));
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [tasks, expanded, onDismiss, dismissAfter]);

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-vendored
        className={cn("relative flex flex-col items-center", className)}
        onPointerEnter={(event) => event.pointerType === "mouse" && setOpen(true)}
        onPointerLeave={(event) => event.pointerType === "mouse" && setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      >
        <AnimatePresence>
          {current !== undefined && (
            <motion.div
              key="island"
              className="relative"
              initial={{ opacity: 0, y: 8, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: 8, filter: "blur(4px)" }}
              transition={SWAP}
            >
              {/* Tasks waiting behind the current one peek out above it. */}
              {Array.from({ length: behind }, (_, i) => (
                <motion.div key={i} aria-hidden initial={false} transition={MORPH} style={{ zIndex: -1 - i }}
                  className="absolute inset-0 rounded-[20px] bg-ink-800 ring-1 ring-white/5"
                  animate={{ opacity: expanded ? 0 : 1 - (i + 1) * 0.3, y: expanded ? 0 : -(i + 1) * 5, scale: 1 - (i + 1) * 0.06 }} />
              ))}
              <motion.div layout transition={MORPH} style={{ borderRadius: 20 }}
                className="relative overflow-hidden bg-ink-950 text-white shadow-lg shadow-black/20 ring-1 ring-white/10">
                {expanded ? (
                  <motion.ul aria-label="Tasks" initial={{ opacity: 0, filter: "blur(4px)" }} animate={{ opacity: 1, filter: "blur(0px)" }}
                    transition={{ ...SWAP, delay: 0.05 }} className="flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3.5 px-4 py-3.5 outline-none">
                    {tasks.map((task) => (
                      <li key={task.id}>
                        <TaskRow task={task} />
                      </li>
                    ))}
                  </motion.ul>
                ) : (
                  <button
                    type="button"
                    aria-expanded={false}
                    aria-label={`${current.label}, ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}, show all`}
                    className="flex h-10 max-w-[calc(100vw-2rem)] items-center px-4 text-left focus-visible:outline-none"
                    onClick={() => setOpen(true)}
                  >
                    <AnimatePresence initial={false} mode="popLayout">
                      <motion.div key={`${current.id}-${current.status}`} layout="position" className="min-w-0" transition={SWAP}
                        initial={{ opacity: 0, y: 6, filter: "blur(4px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                        exit={{ opacity: 0, y: -6, filter: "blur(4px)" }}>
                        <div className="flex min-w-48 items-center gap-2.5">
                          <TaskIcon task={current} />
                          <span className="min-w-0 flex-1 truncate text-[13px] leading-4">
                            {current.label}
                            {current.detail !== undefined && <span className="text-white/50"> · {current.detail}</span>}
                          </span>
                          <span className="pl-3">
                            <TaskTrailing task={current} />
                          </span>
                        </div>
                      </motion.div>
                    </AnimatePresence>
                  </button>
                )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

export default StatusIsland;
