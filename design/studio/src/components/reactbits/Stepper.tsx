/* Vendored from react-bits src/content/Components/Stepper/Stepper.jsx. MIT.
 * source: DavidHDev/react-bits/src/content/Components/Stepper/Stepper.jsx
 * Trimmed to the progress rail: the wizard panes, footer buttons and theme
 * table are dropped because the auth shell only asks "where am I?".
 * Icons are lucide-react, not @hugeicons/*. */

import { Check } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import "./Stepper.css";

export const STEPS = [
  "Sign up your account",
  "Set up your workspace",
  "Set up your profile",
] as const;

type Status = "complete" | "active" | "upcoming";

export interface StepperProps {
  /** Zero-based index of the step the person is on. */
  readonly current: number;
  readonly className?: string;
}

const statusOf = (index: number, current: number): Status =>
  index < current ? "complete" : index === current ? "active" : "upcoming";

/**
 * The three pills from the reference, in the React Bits frame. State is carried
 * by the label, the badge and `aria-current` — never by colour alone.
 */
export const Stepper = ({ current, className }: StepperProps) => (
  <div data-vendored className={cn("stepper stepper--framed flex", className)}>
    <ol className="stepper__track" data-layout="rail" aria-label="Onboarding progress">
      {STEPS.map((label, index) => {
        const status = statusOf(index, current);
        return (
          <li
            key={label}
            className="stepper__segment"
            data-status={status}
            aria-current={status === "active" ? "step" : undefined}
          >
            <span className="stepper__badge" data-status={status} data-round aria-hidden>
              {status === "complete" ? <Check size={11} strokeWidth={3} /> : index + 1}
            </span>
            <span className="stepper__text">
              <span className="stepper__title" data-status={status}>
                {label}
              </span>
            </span>
            <span className="sr-only">
              {status === "complete" ? " — complete" : status === "active" ? " — current step" : " — not started"}
            </span>
          </li>
        );
      })}
    </ol>
    <span className="stepper__rim" aria-hidden />
  </div>
);
