import { cn } from "../lib/cn.ts";

/** The mark from the reference: a ring with a dot, reading as a node on a graph. */
export const Mark = ({ className }: { readonly className?: string }) => (
  <span
    aria-hidden
    className={cn(
      "relative grid h-[22px] w-[22px] place-items-center rounded-full border-[1.5px] border-current",
      className,
    )}
  >
    <span className="h-[7px] w-[7px] rounded-full bg-current" />
  </span>
);

export const Wordmark = ({ className }: { readonly className?: string }) => (
  <span className={cn("inline-flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em]", className)}>
    <Mark />
    CodeHaven
  </span>
);
