/* Vendored from magicui apps/www/registry/magicui/shimmer-button.tsx. MIT.
 * source: magicuidesign/magicui/apps/www/registry/magicui/shimmer-button.tsx */

import { forwardRef, type ComponentPropsWithoutRef, type CSSProperties, type ReactNode } from "react";
import { cn } from "../../lib/cn.ts";
import "./shimmer-button.css";

export interface ShimmerButtonProps extends ComponentPropsWithoutRef<"button"> {
  /** The colour of the travelling spark. Token only. */
  readonly shimmerColor?: string;
  readonly shimmerSize?: string;
  readonly borderRadius?: string;
  readonly shimmerDuration?: string;
  readonly background?: string;
  readonly children?: ReactNode;
}

/** A button with a single spark sweeping behind its label. */
export const ShimmerButton = forwardRef<HTMLButtonElement, ShimmerButtonProps>(
  (
    {
      shimmerColor = "var(--color-fg)",
      shimmerSize = "0.05em",
      shimmerDuration = "3s",
      borderRadius = "10px",
      background = "var(--color-ink-800)",
      className,
      children,
      ...props
    },
    ref,
  ) => (
    <button
      data-vendored
      ref={ref}
      style={
        {
          "--spread": "90deg",
          "--shimmer-color": shimmerColor,
          "--radius": borderRadius,
          "--speed": shimmerDuration,
          "--cut": shimmerSize,
          "--bg": background,
        } as CSSProperties
      }
      className={cn(
        "group relative z-0 flex cursor-pointer items-center justify-center overflow-hidden [border-radius:var(--radius)] border border-line px-6 py-3 whitespace-nowrap text-fg [background:var(--bg)]",
        "transform-gpu transition-transform duration-300 ease-in-out active:translate-y-px",
        className,
      )}
      {...props}
    >
      {/* spark container */}
      <div className="-z-30 absolute inset-0 overflow-visible blur-[2px]">
        <div className="animate-shimmer-slide absolute inset-0 aspect-square h-full">
          <div className="animate-spin-around absolute -inset-full w-auto rotate-0 [background:conic-gradient(from_calc(270deg-(var(--spread)*0.5)),transparent_0,var(--shimmer-color)_var(--spread),transparent_var(--spread))]" />
        </div>
      </div>

      {children}

      {/* highlight */}
      <div className="absolute inset-0 size-full px-4 py-1.5 shadow-[inset_0_-8px_10px_rgba(255,255,255,0.12)] transition-all duration-300 ease-in-out group-hover:shadow-[inset_0_-6px_10px_rgba(255,255,255,0.2)] group-active:shadow-[inset_0_-10px_10px_rgba(255,255,255,0.2)]" />

      {/* backdrop */}
      <div className="absolute inset-(--cut) -z-20 [border-radius:var(--radius)] [background:var(--bg)]" />
    </button>
  ),
);

ShimmerButton.displayName = "ShimmerButton";
