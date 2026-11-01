/* Vendored from shadcn/ui. MIT.
 * source: shadcn-ui/ui — apps/v4/registry/new-york-v4/ui/skeleton.tsx
 * `bg-accent` is a shadcn token this app does not have; the surface is the
 * studio's own ink-800. */

import type { ComponentPropsWithoutRef } from "react";
import { cn } from "../../lib/cn.ts";

export type SkeletonProps = ComponentPropsWithoutRef<"div">;

/** The shape of the thing that is loading, without its content. */
export const Skeleton = ({ className, ...props }: SkeletonProps) => (
  <div
    data-vendored
    data-slot="skeleton"
    className={cn("animate-pulse rounded-md bg-ink-800", className)}
    {...props}
  />
);
