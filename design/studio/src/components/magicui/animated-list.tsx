/* Vendored from magicui apps/www/registry/magicui/animated-list.tsx. MIT.
 * source: magicuidesign/magicui/apps/www/registry/magicui/animated-list.tsx */

import {
  Children,
  memo,
  useEffect,
  useMemo,
  useState,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { AnimatePresence, motion, useReducedMotion, type MotionProps } from "motion/react";
import { cn } from "../../lib/cn.ts";

const ITEM_ANIMATION: MotionProps = {
  initial: { scale: 0, opacity: 0 },
  animate: { scale: 1, opacity: 1, originY: 0 },
  exit: { scale: 0, opacity: 0 },
  transition: { type: "spring", stiffness: 350, damping: 40 },
};

/** One line of the list, springing in. */
export const AnimatedListItem = ({ children }: { readonly children: ReactNode }) => {
  // No spring and no layout animation under reduced motion: the row is simply
  // there. A spring that is still settling is what made two screenshots of the
  // same page disagree.
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      {...(reduceMotion === true ? { initial: false } : ITEM_ANIMATION)}
      layout={reduceMotion !== true}
      className="mx-auto w-full"
    >
      {children}
    </motion.div>
  );
};

export interface AnimatedListProps extends ComponentPropsWithoutRef<"div"> {
  readonly children: ReactNode;
  readonly delay?: number;
}

/** Reveals its children one at a time, newest first, then rests. */
export const AnimatedList = memo(
  ({ children, className, delay = 1000, ...props }: AnimatedListProps) => {
    const [index, setIndex] = useState(0);
    const childrenArray = useMemo(() => Children.toArray(children), [children]);
    /*
     * Reduced motion shows the whole list at once.
     *
     * Two reasons, and the second is why this is not decoration. A person who
     * asked their system not to animate should not be made to wait through a
     * staggered reveal to read a list of invitations. And the reveal is a
     * `setTimeout` chain driving spring transitions, so a screenshot taken at a
     * fixed virtual-time budget catches it at an arbitrary point — the same
     * page photographed twice at the same budget showed three rows once and one
     * ghost row the next time. A gate cannot use an image that disagrees with
     * itself, and `--force-prefers-reduced-motion` makes it deterministic.
     */
    const reduceMotion = useReducedMotion();
    const last = Math.max(childrenArray.length - 1, 0);

    useEffect(() => {
      if (reduceMotion === true) return;
      if (index >= childrenArray.length - 1) return;
      const timeout = setTimeout(() => setIndex((prev) => (prev + 1) % childrenArray.length), delay);
      return () => clearTimeout(timeout);
    }, [index, delay, childrenArray.length, reduceMotion]);

    const itemsToShow = useMemo(
      () => childrenArray.slice(0, (reduceMotion === true ? last : index) + 1).reverse(),
      [index, childrenArray, reduceMotion, last],
    );

    return (
      <div data-vendored className={cn("flex flex-col items-center gap-4", className)} {...props}>
        <AnimatePresence>
          {itemsToShow.map((item) => (
            <AnimatedListItem key={(item as ReactElement).key}>{item}</AnimatedListItem>
          ))}
        </AnimatePresence>
      </div>
    );
  },
);

AnimatedList.displayName = "AnimatedList";
