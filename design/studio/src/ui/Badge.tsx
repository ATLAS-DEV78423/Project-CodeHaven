import { cn } from "../lib/cn.ts";

type Tone = "neutral" | "violet" | "success" | "warning" | "danger";

const TONE: Record<Tone, string> = {
  neutral: "bg-white/8 text-fg-3",
  violet: "bg-violet-500/15 text-violet-300",
  success: "bg-success/12 text-success",
  warning: "bg-warning/12 text-warning",
  danger: "bg-danger/12 text-danger",
};

export interface BadgeProps {
  readonly tone?: Tone;
  readonly children: string;
  readonly className?: string;
}

/** A word, not a colour: the tone is an extra cue and never the only one. */
export const Badge = ({ tone = "neutral", children, className }: BadgeProps) => (
  <span
    className={cn(
      "inline-flex items-center rounded-full px-2 py-[3px] text-[10.5px] font-medium uppercase tracking-[0.06em]",
      TONE[tone],
      className,
    )}
  >
    {children}
  </span>
);
