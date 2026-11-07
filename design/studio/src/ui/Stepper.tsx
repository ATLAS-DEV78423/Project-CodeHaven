import { Check } from "lucide-react";
import { cn } from "../lib/cn.ts";

export const STEPS = [
  "Sign up your account",
  "Set up your workspace",
  "Set up your profile",
] as const;

export interface StepperProps {
  /** Zero-based index of the step the person is on. */
  readonly current: number;
  readonly className?: string;
}

/**
 * The three pills from the reference. State is carried by the label, the badge
 * and `aria-current` — never by colour alone.
 */
export const Stepper = ({ current, className }: StepperProps) => (
  <ol aria-label="Onboarding progress" className={cn("flex w-full flex-col gap-2", className)}>
    {STEPS.map((label, index) => {
      const state = index < current ? "done" : index === current ? "active" : "todo";
      return (
        <li
          key={label}
          aria-current={state === "active" ? "step" : undefined}
          className={cn(
            "flex h-11 items-center gap-2.5 rounded-[10px] px-3 text-[13px] transition-colors duration-200",
            state === "active" && "bg-fg font-medium text-ink-950",
            state === "done" && "border border-white/10 bg-white/10 text-white/85",
            state === "todo" && "border border-white/10 bg-white/8 text-white/70",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums",
              state === "active" && "bg-ink-950 text-fg",
              state === "done" && "bg-success/20 text-success",
              state === "todo" && "bg-white/10 text-white/50",
            )}
          >
            {state === "done" ? <Check size={11} strokeWidth={3} /> : index + 1}
          </span>
          <span className="truncate">{label}</span>
          <span className="sr-only">
            {state === "done" ? " — complete" : state === "active" ? " — current step" : " — not started"}
          </span>
        </li>
      );
    })}
  </ol>
);
