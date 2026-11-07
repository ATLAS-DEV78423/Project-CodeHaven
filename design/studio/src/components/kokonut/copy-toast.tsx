/* Vendored from kokonutui components/copy-toast.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/copy-toast.tsx
 * Trimmed: the visibility-change clock and the cross-faded detail are kept
 * simple. The module-level announce bus, the pending state, the drawn check
 * and the reduced-motion contract are unchanged. */

import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn.ts";

const VISIBLE_MS = 2000;
/** A copy slower than this shows Copying first, so the click is answered. */
const PENDING_AFTER_MS = 100;
const EASE_OUT = [0.23, 1, 0.32, 1] as const;

interface Copied {
  readonly id: number;
  readonly detail?: string;
  readonly pending?: boolean;
  readonly failed?: boolean;
}

const WORDY = /[\p{L}\p{N}]/u;
const listeners = new Set<(copied: Copied) => void>();
let lastId = 0;

const emit = (copied: Copied): void => {
  for (const listener of listeners) listener(copied);
};

/** The first line that says something, skipping lone braces and brackets. */
const firstLine = (text?: string): string | undefined => {
  const lines = text?.split("\n").map((line) => line.trim()) ?? [];
  return lines.find((line) => WORDY.test(line)) ?? lines.find(Boolean);
};

/**
 * Confirm a copy with the toast at the foot of the page. `detail` names what
 * was copied; pass the write as `pending` when it has to wait on the network.
 */
export const announceCopy = (detail?: string, pending?: Promise<unknown>): void => {
  lastId += 1;
  const copied = { id: lastId, detail: firstLine(detail) };
  if (pending === undefined) {
    emit(copied);
    return;
  }
  const slow = window.setTimeout(() => emit({ ...copied, pending: true }), PENDING_AFTER_MS);
  pending.then(
    () => {
      window.clearTimeout(slow);
      emit(copied);
    },
    () => {
      window.clearTimeout(slow);
      emit({ ...copied, failed: true });
    },
  );
};

const useLatestCopy = (): Copied | null => {
  const [copied, setCopied] = useState<Copied | null>(null);
  const timer = useRef<number | null>(null);
  const shown = useRef<Copied | null>(null);

  useEffect(() => {
    const stop = () => {
      if (timer.current === null) return;
      window.clearTimeout(timer.current);
      timer.current = null;
    };
    const hide = () => {
      stop();
      shown.current = null;
      setCopied(null);
    };
    const start = () => {
      stop();
      if (shown.current?.pending === true) return;
      timer.current = window.setTimeout(hide, VISIBLE_MS);
    };
    const show = (next: Copied) => {
      const current = shown.current;
      if (next.failed === true) {
        if (current?.id === next.id) hide();
        return;
      }
      // A slow copy that lands after a newer one leaves the newer one up.
      if (current !== null && next.id < current.id) return;
      shown.current = next;
      setCopied(next);
      start();
    };
    listeners.add(show);
    return () => {
      listeners.delete(show);
      stop();
    };
  }, []);

  return copied;
};

const Spinner = () => (
  <svg aria-hidden className="size-4 shrink-0 animate-spin motion-reduce:animate-none" fill="none" viewBox="0 0 16 16">
    <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeOpacity="0.3" strokeWidth="2" />
    <path d="M13.5 8A5.5 5.5 0 0 0 8 2.5" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
  </svg>
);

const Check = ({ id }: { readonly id: number }) => {
  const reduce = useReducedMotion();
  return (
    <svg aria-hidden className="size-4 shrink-0" fill="none" viewBox="0 0 16 16">
      <motion.path
        key={id}
        d="M3.5 8.5L6.75 11.5L12.5 4.75"
        initial={{ pathLength: reduce === true ? 1 : 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.22, ease: EASE_OUT }}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
};

/** One toast for the whole app, mounted once. It never takes the pointer. */
export const CopyToast = () => {
  const copied = useLatestCopy();

  return (
    <MotionConfig reducedMotion="user">
      <output
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex justify-center px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <AnimatePresence>
          {copied !== null && (
            <motion.div
              key="pill"
              data-vendored
              className="flex h-11 min-w-0 max-w-full items-center gap-2.5 rounded-full bg-ink-950 pl-2 pr-5 text-fg ring-1 ring-line"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4, transition: { duration: 0.14 } }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
            >
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full transition-colors duration-150",
                  copied.pending === true ? "bg-white/15 text-fg" : "bg-success text-ink-950",
                )}
              >
                {copied.pending === true ? <Spinner /> : <Check id={copied.id} />}
              </span>
              <span className="text-[13px] font-medium">{copied.pending === true ? "Copying" : "Copied"}</span>
              {copied.detail !== undefined && (
                <span className="grid min-w-0 max-w-[230px]">
                  <AnimatePresence initial={false}>
                    <motion.span
                      key={copied.id}
                      className="col-start-1 row-start-1 truncate font-mono text-[11.5px] leading-4 text-fg-3"
                      initial={{ opacity: 0, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -3 }}
                      transition={{ duration: 0.14, ease: EASE_OUT }}
                    >
                      {copied.detail}
                    </motion.span>
                  </AnimatePresence>
                </span>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </output>
    </MotionConfig>
  );
};
