/* Adapted from the shadcn navigation menu (the ReUI variant), rebuilt on the
 * Base UI package this project installs and on the tokens in
 * docs/design/design-system.md.
 *
 * What changed from the source, and why:
 *   - `@base-ui-components/react` is installed here as `@base-ui/react`; every
 *     part the source uses (Root, List, Item, Trigger, Content, Link, Portal,
 *     Positioner, Popup, Viewport) exists in 1.9.0 with the same names.
 *   - The source paints itself with shadcn's colour utilities — `bg-popover`,
 *     `text-muted-foreground`, `bg-accent` — and this project has no such
 *     tokens. They are replaced by the project's own (`bg-ink-850`,
 *     `text-fg-3`, `border-line`).
 *   - The source links with `next/link`; this project has no Next.js, and
 *     `src/lib/router.ts` already routes a plain anchor.
 *   - The source uses an `xs:` breakpoint and a `cva` trigger style. There is
 *     no `xs` screen here, and the trigger style is a plain string to match
 *     `src/ui/Button.tsx`.
 */

import * as React from "react";
import { NavigationMenu as NavigationMenuPrimitive } from "@base-ui/react/navigation-menu";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import { durations, ease } from "../../system/motion.ts";

/** The timing the popup and its content share, so one open reads as one move. */
const MOTION = {
  "--duration": `${durations.panel}s`,
  "--easing": `cubic-bezier(${ease.join(", ")})`,
} as React.CSSProperties;

function NavigationMenu({
  className,
  children,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Root>) {
  return (
    <NavigationMenuPrimitive.Root
      data-slot="navigation-menu"
      className={cn(
        "group/navigation-menu relative flex max-w-max items-center justify-center",
        className,
      )}
      {...props}
    >
      {children}
    </NavigationMenuPrimitive.Root>
  );
}

function NavigationMenuList({ className, ...props }: React.ComponentProps<typeof NavigationMenuPrimitive.List>) {
  return (
    <NavigationMenuPrimitive.List
      data-slot="navigation-menu-list"
      className={cn("group flex list-none items-center justify-center gap-1", className)}
      {...props}
    />
  );
}

function NavigationMenuItem({ className, ...props }: React.ComponentProps<typeof NavigationMenuPrimitive.Item>) {
  return (
    <NavigationMenuPrimitive.Item
      data-slot="navigation-menu-item"
      className={cn("relative", className)}
      {...props}
    />
  );
}

/**
 * The trigger that opens a menu.
 *
 * The house style for chrome: 28px tall, `--r-xs`, `--text-3` until it is
 * hovered, and the same focus ring every other interactive element wears.
 */
const navigationMenuTriggerClass = cn(
  "ring-focus inline-flex h-7 w-max items-center gap-1 rounded-[6px] px-2 text-[12px] text-fg-3 transition-colors",
  "hover:bg-white/5 hover:text-fg-2",
  "data-[popup-open]:bg-white/8 data-[popup-open]:text-fg",
);

function NavigationMenuTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Trigger>) {
  return (
    <NavigationMenuPrimitive.Trigger
      data-slot="navigation-menu-trigger"
      className={cn(navigationMenuTriggerClass, "group", className)}
      {...props}
    >
      {children}
      <ChevronDownIcon
        className="relative top-[1px] size-3 transition duration-150 group-data-[popup-open]:rotate-180"
        aria-hidden="true"
      />
    </NavigationMenuPrimitive.Trigger>
  );
}

function NavigationMenuContent({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Content>) {
  return (
    <NavigationMenuPrimitive.Content
      data-slot="navigation-menu-content"
      className={cn(
        "w-[calc(100vw_-_40px)] h-full p-2 sm:w-max sm:min-w-[280px]",
        "transition-[opacity,transform,translate] duration-[var(--duration)] ease-[var(--easing)]",
        "data-[starting-style]:opacity-0 data-[ending-style]:opacity-0",
        "data-[starting-style]:data-[activation-direction=left]:translate-x-[-50%]",
        "data-[starting-style]:data-[activation-direction=right]:translate-x-[50%]",
        "data-[ending-style]:data-[activation-direction=left]:translate-x-[50%]",
        "data-[ending-style]:data-[activation-direction=right]:translate-x-[-50%]",
        className,
      )}
      {...props}
    />
  );
}

/**
 * The popup stays mounted while it is hidden.
 *
 * A menu that is unmounted the moment it closes has no exit animation: the
 * panel is gone before it can slide back to its trigger. Keeping it mounted
 * lets the same transition play in both directions.
 */
function NavigationMenuPortal({
  keepMounted = true,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Portal>) {
  return (
    <NavigationMenuPrimitive.Portal
      data-slot="navigation-menu-portal"
      keepMounted={keepMounted}
      {...props}
    />
  );
}

function NavigationMenuPositioner({
  className,
  children,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Positioner>) {
  return (
    <NavigationMenuPortal>
      <NavigationMenuPrimitive.Positioner
        data-slot="navigation-menu-positioner"
        sideOffset={8}
        align="start"
        collisionPadding={{ top: 5, bottom: 5, left: 20, right: 20 }}
        collisionAvoidance={{ side: "none" }}
        className={cn(
          "box-border h-[var(--positioner-height)] w-[var(--positioner-width)] max-w-[var(--available-width)] transition-[top,left,right,bottom] duration-[var(--duration)] ease-[var(--easing)] before:absolute before:content-[''] data-[instant]:transition-none",
          className,
        )}
        style={MOTION}
        {...props}
      >
        {children}
      </NavigationMenuPrimitive.Positioner>
    </NavigationMenuPortal>
  );
}

function NavigationMenuPopup({
  className,
  children,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Popup>) {
  return (
    <NavigationMenuPrimitive.Popup
      data-slot="navigation-menu-popup"
      className={cn(
        "pop-shadow relative h-[var(--popup-height)] origin-[var(--transform-origin)] rounded-[10px] border border-line bg-ink-850 outline-none",
        "transition-[opacity,transform,scale,translate] duration-[var(--duration)] ease-[var(--easing)]",
        "data-[starting-style]:scale-95 data-[starting-style]:opacity-0",
        "data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[ending-style]:duration-150",
        className,
      )}
      {...props}
    >
      {children}
      <NavigationMenuViewport />
    </NavigationMenuPrimitive.Popup>
  );
}

function NavigationMenuViewport({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Viewport>) {
  return (
    <NavigationMenuPrimitive.Viewport
      data-slot="navigation-menu-viewport"
      className={cn("relative h-full w-full overflow-hidden", className)}
      {...props}
    />
  );
}

function NavigationMenuLink({
  className,
  ...props
}: React.ComponentProps<typeof NavigationMenuPrimitive.Link>) {
  return (
    <NavigationMenuPrimitive.Link
      data-slot="navigation-menu-link"
      className={cn(
        "ring-focus flex flex-col gap-1 rounded-[6px] p-2 text-[12px] text-fg-2 transition-colors outline-none",
        "hover:bg-white/5 hover:text-fg focus:bg-white/5 focus:text-fg focus-visible:ring-[3px]",
        className,
      )}
      {...props}
    />
  );
}

export {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuPopup,
  NavigationMenuPositioner,
  NavigationMenuTrigger,
  NavigationMenuViewport,
  navigationMenuTriggerClass,
};
