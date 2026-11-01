/* Vendored from kokonutui components/kokonutui/ai-context-meter.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/ai-context-meter.tsx — trimmed: dark only, tokens only. */

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useId, useRef, useState } from "react";
import { cn } from "../../lib/cn.ts";

export interface ContextSegment {
  readonly id: string;
  readonly label: string;
  readonly tokens: number;
  readonly color?: string; // a background class, such as `bg-violet-500`
}

export interface AIContextMeterProps {
  readonly segments: ContextSegment[];
  readonly limit?: number; // the model's context window, in tokens
  readonly compactAt?: number; // share of the window that triggers compaction
  readonly onCompact?: () => void;
  readonly model?: string; // shown beside the meter, like a prompt footer
  readonly defaultOpen?: boolean;
  readonly className?: string;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const FALLBACK_COLORS = ["bg-fg-4", "bg-fg-3", "bg-fg-2", "bg-fg"];

const formatTokens = (t: number): string => (t >= 1000 ? `${(t / 1000).toFixed(t >= 10_000 ? 0 : 1)}k` : `${Math.round(t)}`);

const levelColor = (share: number, compactAt: number): string => {
  if (share >= compactAt + (1 - compactAt) / 2) return "text-danger";
  if (share >= compactAt - 0.1) return "text-warning";
  return "text-fg";
};

const Ring = ({ share }: { readonly share: number }) => {
  const circumference = 2 * Math.PI * 6;
  return (
    <svg aria-hidden className="size-4 shrink-0 -rotate-90" fill="none" viewBox="0 0 16 16">
      <circle className="stroke-line" cx="8" cy="8" r="6" strokeWidth="2" />
      <circle
        className="stroke-current"
        cx="8"
        cy="8"
        r="6"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - Math.min(1, share))}
        strokeLinecap="round"
        strokeWidth="2"
      />
    </svg>
  );
};

interface BreakdownProps {
  readonly segments: ContextSegment[];
  readonly colors: string[];
  readonly limit: number;
  readonly compactAt: number;
  readonly onCompact?: () => void;
}

const Breakdown = ({ segments, colors, limit, compactAt, onCompact }: BreakdownProps) => {
  const [active, setActive] = useState<string | null>(null);
  const used = segments.reduce((sum, segment) => sum + segment.tokens, 0);
  const free = Math.max(0, limit - used);

  return (
    <div className="w-72 p-3">
      <div className="mb-2.5 flex items-baseline justify-between">
        <p className="text-sm font-medium text-fg">Context</p>
        <p className="text-xs tabular-nums text-fg-3">
          {formatTokens(used)} of {formatTokens(limit)}
        </p>
      </div>

      {/* One bar for the window, a segment per source, a tick where it compacts. */}
      <div className="relative" onPointerLeave={() => setActive(null)}>
        <div className="flex h-2 overflow-hidden rounded-full bg-ink-800">
          {segments.map((segment, index) => (
            <span
              key={segment.id}
              className={cn(
                "h-full transition-[width,opacity] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                index > 0 && segment.tokens > 0 && "ml-px",
                colors[index],
                active !== null && active !== segment.id && "opacity-30",
              )}
              onPointerEnter={() => setActive(segment.id)}
              style={{ width: `${(segment.tokens / limit) * 100}%` }}
            />
          ))}
        </div>
        <span aria-hidden className="absolute -bottom-1 -top-1 w-px bg-fg-4" style={{ left: `${compactAt * 100}%` }} />
      </div>
      <p className="mt-1.5 text-right text-[11px] text-fg-4">Compacts at {Math.round(compactAt * 100)}%</p>

      <ul className="mt-2 space-y-0.5">
        {segments.map((segment, index) =>
          segment.tokens > 0 ? (
            <li
              key={segment.id}
              className={cn(
                "flex items-center gap-2 rounded-md px-1.5 py-1 text-xs transition-colors duration-150",
                active === segment.id && "bg-white/5",
              )}
              onPointerEnter={() => setActive(segment.id)}
              onPointerLeave={() => setActive(null)}
            >
              <span className={cn("size-2 rounded-[3px]", colors[index])} />
              <span className="text-fg-2">{segment.label}</span>
              <span className="ml-auto tabular-nums text-fg-3">{formatTokens(segment.tokens)}</span>
              <span className="w-9 text-right tabular-nums text-fg-4">
                {((segment.tokens / limit) * 100).toFixed(1)}%
              </span>
            </li>
          ) : null,
        )}
        <li className="flex items-center gap-2 px-1.5 py-1 text-xs">
          <span className="size-2 rounded-[3px] ring-1 ring-inset ring-line-2" />
          <span className="text-fg-3">Free</span>
          <span className="ml-auto tabular-nums text-fg-3">{formatTokens(free)}</span>
          <span className="w-9 text-right tabular-nums text-fg-4">{((free / limit) * 100).toFixed(1)}%</span>
        </li>
      </ul>

      {onCompact !== undefined && (
        <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
          <p className="text-xs text-fg-3">Summarize older turns</p>
          <button
            type="button"
            className="ring-focus h-7 rounded-md bg-fg px-2.5 text-xs font-medium text-ink-950 transition-colors duration-150 hover:bg-fg-2 disabled:bg-ink-800 disabled:text-fg-4"
            disabled={used / limit < 0.4}
            onClick={onCompact}
          >
            Compact now
          </button>
        </div>
      )}
    </div>
  );
};

export default function AIContextMeter({
  segments,
  limit = 200_000,
  compactAt = 0.8,
  onCompact,
  model = "Claude Opus",
  defaultOpen = false,
  className,
}: AIContextMeterProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const colors = segments.map(
    (segment, index) => segment.color ?? FALLBACK_COLORS[Math.max(0, FALLBACK_COLORS.length - segments.length + index)],
  );
  const used = segments.reduce((sum, segment) => sum + segment.tokens, 0);
  const share = used / limit;

  return (
    <MotionConfig reducedMotion="user">
      <div data-vendored className={cn("w-full max-w-sm", className)} ref={rootRef}>
        <div className="relative flex h-11 items-center justify-between rounded-xl bg-white/5 pl-3 pr-1.5">
          <span className="text-xs text-fg-2">{model}</span>
          <button
            type="button"
            aria-controls={panelId}
            aria-expanded={open}
            aria-label={`Context ${Math.round(share * 100)}% full. Show breakdown`}
            className={cn(
              "ring-focus flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs transition-colors duration-150 hover:bg-white/10",
              open && "bg-white/10",
              levelColor(share, compactAt),
            )}
            onClick={() => setOpen((value) => !value)}
          >
            <Ring share={share} />
            <span className="font-medium tabular-nums">{Math.round(share * 100)}%</span>
          </button>
          <AnimatePresence>
            {open && (
              <motion.div
                id={panelId}
                className="pop-shadow absolute bottom-full right-0 z-10 mb-2 origin-bottom-right rounded-xl border border-line bg-ink-850"
                initial={{ opacity: 0, scale: 0.97, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 4 }}
                transition={{ duration: 0.16, ease: EASE_OUT }}
              >
                <Breakdown colors={colors} compactAt={compactAt} limit={limit} onCompact={onCompact} segments={segments} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
