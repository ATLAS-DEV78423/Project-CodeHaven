/* Vendored from magicui apps/www/registry/magicui/number-ticker.tsx. MIT.
 * source: magicuidesign/magicui/apps/www/registry/magicui/number-ticker.tsx */

import { useEffect, useRef, type ComponentPropsWithoutRef } from "react";
import { useInView, useMotionValue, useSpring } from "motion/react";
import { cn } from "../../lib/cn.ts";

export interface NumberTickerProps extends ComponentPropsWithoutRef<"span"> {
  readonly value: number;
  readonly startValue?: number;
  readonly direction?: "up" | "down";
  readonly delay?: number;
  readonly decimalPlaces?: number;
}

/** Counts from `startValue` to `value` the first time it is seen. */
export const NumberTicker = ({
  value,
  startValue = 0,
  direction = "up",
  delay = 0,
  className,
  decimalPlaces = 0,
  ...props
}: NumberTickerProps) => {
  const ref = useRef<HTMLSpanElement>(null);
  const motionValue = useMotionValue(direction === "down" ? value : startValue);
  const springValue = useSpring(motionValue, { damping: 60, stiffness: 100 });
  const isInView = useInView(ref, { once: true, margin: "0px" });

  useEffect(() => {
    if (!isInView) return;
    const timer = setTimeout(() => {
      motionValue.set(direction === "down" ? startValue : value);
    }, delay * 1000);
    return () => clearTimeout(timer);
  }, [motionValue, isInView, delay, value, direction, startValue]);

  useEffect(
    () =>
      springValue.on("change", (latest) => {
        if (ref.current === null) return;
        ref.current.textContent = Intl.NumberFormat("en-US", {
          minimumFractionDigits: decimalPlaces,
          maximumFractionDigits: decimalPlaces,
        }).format(Number(latest.toFixed(decimalPlaces)));
      }),
    [springValue, decimalPlaces],
  );

  return (
    <span
      data-vendored
      ref={ref}
      className={cn("inline-block tracking-wider text-fg tabular-nums", className)}
      {...props}
    >
      {startValue}
    </span>
  );
};
