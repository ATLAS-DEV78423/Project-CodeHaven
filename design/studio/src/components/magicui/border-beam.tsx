/* Vendored from magicui apps/www/registry/magicui/border-beam.tsx. MIT.
 * source: magicuidesign/magicui/apps/www/registry/magicui/border-beam.tsx */

import { motion, type MotionStyle, type Transition } from "motion/react";
import { cn } from "../../lib/cn.ts";

export interface BorderBeamProps {
  /** The size of the border beam, in pixels. */
  readonly size?: number;
  /** The duration of the border beam, in seconds. */
  readonly duration?: number;
  /** The delay of the border beam, in seconds. */
  readonly delay?: number;
  /** The colour the beam leaves behind. Token only: no hex. */
  readonly colorFrom?: string;
  /** The colour the beam arrives at. Token only: no hex. */
  readonly colorTo?: string;
  /** The motion transition of the border beam. */
  readonly transition?: Transition;
  readonly className?: string;
  readonly style?: React.CSSProperties;
  /** Whether to reverse the animation direction. */
  readonly reverse?: boolean;
  /** The initial offset position (0-100). */
  readonly initialOffset?: number;
  /** The border width of the beam. */
  readonly borderWidth?: number;
}

/**
 * A beam that travels the border of its nearest positioned ancestor.
 * The default ramp is violet-300 into violet-500, the one accent we have.
 */
export const BorderBeam = ({
  className,
  size = 50,
  delay = 0,
  duration = 6,
  colorFrom = "var(--color-violet-300)",
  colorTo = "var(--color-violet-500)",
  transition,
  style,
  reverse = false,
  initialOffset = 0,
  borderWidth = 1,
}: BorderBeamProps) => (
  <div
    data-vendored
    aria-hidden
    className="pointer-events-none absolute inset-0 rounded-[inherit] border-(length:--border-beam-width) border-transparent mask-[linear-gradient(transparent,transparent),linear-gradient(black,black)] mask-intersect [mask-clip:padding-box,border-box]"
    style={{ "--border-beam-width": `${borderWidth}px` } as React.CSSProperties}
  >
    <motion.div
      className={cn(
        "absolute aspect-square",
        "bg-linear-to-l from-(--color-from) via-(--color-to) to-transparent",
        className,
      )}
      style={
        {
          width: size,
          offsetPath: `rect(0 auto auto 0 round ${size}px)`,
          "--color-from": colorFrom,
          "--color-to": colorTo,
          ...style,
        } as MotionStyle
      }
      initial={{ offsetDistance: `${initialOffset}%` }}
      animate={{
        offsetDistance: reverse
          ? [`${100 - initialOffset}%`, `${-initialOffset}%`]
          : [`${initialOffset}%`, `${100 + initialOffset}%`],
      }}
      transition={{ repeat: Infinity, ease: "linear", duration, delay: -delay, ...transition }}
    />
  </div>
);
