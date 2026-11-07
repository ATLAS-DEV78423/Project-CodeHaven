import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { cn } from "../lib/cn.ts";

type Tone = "error" | "success" | "info";

const TONE: Record<Tone, { wrap: string; icon: ReactNode }> = {
  error: {
    wrap: "border-danger/30 bg-danger/8 text-danger",
    icon: <CircleAlert aria-hidden size={15} />,
  },
  success: {
    wrap: "border-success/30 bg-success/8 text-success",
    icon: <CircleCheck aria-hidden size={15} />,
  },
  info: {
    wrap: "border-line bg-ink-800 text-fg-3",
    icon: <Info aria-hidden size={15} />,
  },
};

export interface AlertProps {
  readonly tone?: Tone;
  readonly children: ReactNode;
  readonly className?: string;
}

/** A message is a container, not a coloured line of text. */
export const Alert = ({ tone = "info", children, className }: AlertProps) => (
  <div
    role={tone === "error" ? "alert" : "status"}
    className={cn(
      "flex items-start gap-2.5 rounded-[8px] border px-3.5 py-3 text-[12.5px] leading-relaxed",
      TONE[tone].wrap,
      className,
    )}
  >
    <span className="mt-px shrink-0">{TONE[tone].icon}</span>
    <span>{children}</span>
  </div>
);
