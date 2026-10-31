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
import { AnimatePresence, motion, type MotionProps } from "motion/react";
import { cn } from "../../lib/cn.ts";

const ITEM_ANIMATION: MotionProps = {
  initial: { scale: 0, opacity: 0 },
  animate: { scale: 1, opacity: 1, originY: 0 },
  exit: { scale: 0, opacity: 0 },
  transition: { type: "spring", stiffness: 350, damping: 40 },
};

/** One line of the list, springing in. */
export const AnimatedListItem = ({ children }: { readonly children: ReactNode }) => (
  <motion.div {...ITEM_ANIMATION} layout className="mx-auto w-full">
    {children}
  </motion.div>
);

export interface AnimatedListProps extends ComponentPropsWithoutRef<"div"> {
  readonly children: ReactNode;
  readonly delay?: number;
}

/** Reveals its children one at a time, newest first, then rests. */
export const AnimatedList = memo(
  ({ children, className, delay = 1000, ...props }: AnimatedListProps) => {
    const [index, setIndex] = useState(0);
    const childrenArray = useMemo(() => Children.toArray(children), [children]);

    useEffect(() => {
      if (index >= childrenArray.length - 1) return;
      const timeout = setTimeout(() => setIndex((prev) => (prev + 1) % childrenArray.length), delay);
      return () => clearTimeout(timeout);
    }, [index, delay, childrenArray.length]);

    const itemsToShow = useMemo(
      () => childrenArray.slice(0, index + 1).reverse(),
      [index, childrenArray],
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
