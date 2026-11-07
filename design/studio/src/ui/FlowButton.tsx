import { ArrowRight } from "lucide-react";
import type { ComponentPropsWithoutRef, CSSProperties } from "react";
import { cn } from "../lib/cn.ts";
import { durations, ease } from "../system/motion.ts";

export interface FlowButtonProps extends ComponentPropsWithoutRef<"button"> {
  /** The button spans its container, and the arrow pair sits at the two ends. */
  readonly block?: boolean;
}

/**
 * The one forward action on a page, dressed as a gesture.
 *
 * The fill blooms from the centre and the arrows pass through the label. The
 * reference this was drawn from grows a circle from 4px to 220px, which is a
 * layout animation on every frame; here the fill is a layer that scales, and
 * the arrows move by transform, so the picture is the same and nothing
 * reflows. The design system lets `opacity`, `transform` and `background-color`
 * animate, and the radius morph is a paint-only property on top of that.
 *
 * At rest it is an outline. On hover it fills with `--color-fg` and the label
 * turns to `--color-ink-950` — the same inverse the primary button wears,
 * reached one gesture later.
 */
export const FlowButton = ({
  block = false,
  className,
  children,
  type = "button",
  style,
  ...rest
}: FlowButtonProps) => (
  <button
    type={type}
    data-flow-button
    style={
      {
        "--flow-duration": `${durations.panel}s`,
        "--flow-ease": `cubic-bezier(${ease.join(", ")})`,
        ...style,
      } as CSSProperties
    }
    className={cn(
      "group ring-focus relative inline-flex h-12 select-none items-center justify-center overflow-hidden rounded-full border border-line px-8 text-sm font-semibold text-fg-2",
      "transition-[color,border-color,border-radius] duration-[var(--flow-duration)] ease-[var(--flow-ease)]",
      "hover:rounded-[10px] hover:border-transparent hover:text-ink-950 active:translate-y-px",
      "disabled:pointer-events-none disabled:opacity-45",
      block && "w-full",
      className,
    )}
    {...rest}
  >
    {/* The fill: the whole button scaled up from its middle, clipped by the
        button's own radius, so it ends as the shape the button has become. */}
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 z-0 scale-0 rounded-full bg-fg transition-[transform,border-radius] duration-[var(--flow-duration)] ease-[var(--flow-ease)] group-hover:scale-100 group-hover:rounded-[10px]"
    />

    {/* The arrow that comes in from the left and the one that leaves to the
        right: the label slides between them. */}
    <ArrowRight
      aria-hidden
      className="pointer-events-none absolute left-4 z-20 size-4 -translate-x-[200%] text-fg-3 transition-transform duration-[var(--flow-duration)] ease-[var(--flow-ease)] group-hover:translate-x-0 group-hover:text-ink-950"
    />
    <span className="relative z-10 -translate-x-3 transition-transform duration-[var(--flow-duration)] ease-[var(--flow-ease)] group-hover:translate-x-3">
      {children}
    </span>
    <ArrowRight
      aria-hidden
      className="pointer-events-none absolute right-4 z-20 size-4 text-fg-3 transition-transform duration-[var(--flow-duration)] ease-[var(--flow-ease)] group-hover:translate-x-[200%] group-hover:text-ink-950"
    />
  </button>
);
