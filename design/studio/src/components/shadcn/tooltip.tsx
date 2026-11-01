/* Vendored from shadcn/ui. MIT.
 * source: shadcn-ui/ui — apps/v4/registry/new-york-v4/ui/tooltip.tsx
 * Ported rather than copied: the unified `radix-ui` import becomes
 * @radix-ui/react-tooltip, which this app already depends on, and the
 * tw-animate-css classes become the studio's own fade and scale. The
 * provider is inside the tooltip, so a page cannot forget it, and the
 * surface is the studio's inverse — fg on ink. */

import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "../../lib/cn.ts";
import "./tooltip.css";

/** The delay before a tooltip opens. Long enough not to flicker on a hover. */
const DELAY = 200;

export interface TooltipProps extends ComponentPropsWithoutRef<typeof TooltipPrimitive.Root> {
  readonly children: ReactNode;
}

/**
 * A label for something whose label is not otherwise visible. The trigger
 * still needs its own `aria-label`; the tooltip describes, it does not name.
 */
export const Tooltip = ({ children, delayDuration = DELAY, ...props }: TooltipProps) => (
  <TooltipPrimitive.Provider delayDuration={delayDuration}>
    <TooltipPrimitive.Root data-slot="tooltip" {...props}>
      {children}
    </TooltipPrimitive.Root>
  </TooltipPrimitive.Provider>
);

export const TooltipTrigger = ({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof TooltipPrimitive.Trigger>) => (
  <TooltipPrimitive.Trigger data-slot="tooltip-trigger" className={cn(className)} {...props} />
);

export const TooltipContent = ({
  className,
  sideOffset = 6,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      data-slot="tooltip-content"
      sideOffset={sideOffset}
      className={cn("tooltip-content", className)}
      {...props}
    >
      {children}
      <TooltipPrimitive.Arrow className="tooltip-arrow" />
    </TooltipPrimitive.Content>
  </TooltipPrimitive.Portal>
);
