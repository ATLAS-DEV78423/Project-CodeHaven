/* Vendored from kokonutui components/kokonutui/slide-to-confirm.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/slide-to-confirm.tsx
 * Trimmed: flick-to-commit, over-drag stretch, the tap nudge and the timed
 * rewind are dropped. Drag, the commit threshold, the ink fill, the spinner
 * and the done state are kept. */

import { ArrowRight, Check } from "lucide-react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useRef, useState, type PointerEvent } from "react";
import { cn } from "../../lib/cn.ts";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const HEIGHT = 56;
const INSET = 4;
const THUMB = HEIGHT - INSET * 2;
/** Share of the track the thumb must cross before letting go commits. */
const COMMIT_AT = 0.9;

type Phase = "idle" | "dragging" | "confirming" | "done";

export interface SlideToConfirmProps {
  /** What sliding does, e.g. "Slide to pay $48.00". */
  readonly label?: string;
  /** Read out while `onConfirm` runs. */
  readonly confirmingLabel?: string;
  /** Shown once it is done, e.g. "Paid". */
  readonly doneLabel?: string;
  /** The real work. A rejected promise sends the thumb back to the start. */
  readonly onConfirm?: () => Promise<unknown> | unknown;
  readonly disabled?: boolean;
  readonly className?: string;
}

export default function SlideToConfirm({
  label = "Slide to confirm",
  confirmingLabel = "Confirming",
  doneLabel = "Done",
  onConfirm,
  disabled = false,
  className,
}: SlideToConfirmProps) {
  const reduceMotion = useReducedMotion();
  const trackRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const cover = useMotionValue(0);
  const fillWidth = useTransform([x, cover], ([thumb, ink]) =>
    `${Math.max(Number(thumb) + THUMB / 2, Number(ink) * 100)}%`,
  );
  const labelOpacity = useTransform(x, [0, 24], [1, 0]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [armed, setArmed] = useState(false);
  const dragRef = useRef({ pointer: 0, from: 0, moved: false });

  const max = (): number => (trackRef.current?.clientWidth ?? 320) - THUMB - INSET * 2;
  const spring = { type: "spring", stiffness: 420, damping: 38 } as const;
  const settleBack = () => {
    setArmed(false);
    setPhase("idle");
    animate(cover, 0, { duration: reduceMotion === true ? 0 : 0.3, ease: EASE_OUT });
    animate(x, 0, spring);
  };

  const commit = async () => {
    setPhase("confirming");
    setArmed(true);
    animate(x, max(), spring);
    animate(cover, 1, { duration: reduceMotion === true ? 0 : 0.36, ease: EASE_OUT });
    try {
      await Promise.all([Promise.resolve(onConfirm?.()), new Promise((resolve) => setTimeout(resolve, 800))]);
    } catch {
      settleBack();
      return;
    }
    setPhase("done");
  };

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (disabled || phase !== "idle" || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    x.stop();
    dragRef.current = { pointer: event.clientX, from: x.get(), moved: false };
    setPhase("dragging");
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (phase !== "dragging") return;
    const drag = dragRef.current;
    const delta = event.clientX - drag.pointer;
    if (Math.abs(delta) > 4) drag.moved = true;
    const raw = drag.from + delta;
    x.set(Math.min(max(), Math.max(0, raw)));
    const isArmed = raw >= max() * COMMIT_AT;
    if (isArmed !== armed) setArmed(isArmed);
  };

  const onPointerUp = () => {
    if (phase !== "dragging") return;
    if (!dragRef.current.moved) {
      setPhase("idle");
      return;
    }
    if (x.get() >= max() * COMMIT_AT) void commit();
    else settleBack();
  };

  const done = phase === "done";
  const busy = phase === "confirming";
  const stageLabel = busy ? `${confirmingLabel}…` : done ? doneLabel : label;

  return (
    <div data-vendored data-phase={phase} className={cn("relative w-full max-w-sm select-none", className)}>
      <div
        ref={trackRef}
        className={cn("relative overflow-hidden rounded-full border border-line bg-ink-900", disabled && "opacity-50")}
        style={{ height: HEIGHT }}
      >
        {/* The label as it reads on the empty track. */}
        <motion.span
          aria-hidden
          className="absolute inset-0 flex items-center justify-center whitespace-nowrap pl-6 text-sm font-medium text-fg-3"
          style={{ opacity: labelOpacity }}
        >
          {label}
        </motion.span>

        {/* The ink the thumb leaves behind, with the label in ink-950 on it. */}
        <motion.div
          aria-hidden
          className={cn("absolute inset-0 overflow-hidden transition-colors duration-300 ease-out motion-reduce:transition-none", done ? "bg-success" : "bg-fg")}
          style={{ width: fillWidth }}
        >
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={busy ? "busy" : done ? "done" : "slide"}
              className={cn("absolute inset-0 flex items-center justify-center gap-2 whitespace-nowrap text-sm font-medium text-ink-950", busy || done ? "pr-6" : "pl-6")}
              initial={{ opacity: 0, y: 8, filter: "blur(2px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -8, filter: "blur(2px)" }}
              transition={reduceMotion === true ? { duration: 0 } : { duration: 0.26, ease: EASE_OUT }}
            >
              {/*
                Nothing until the thumb moves. At rest the band is only
                THUMB / 2 wide (fillWidth's floor), which is narrower than this
                label — so a centred, non-wrapping label spilled out of it and
                the visible fragment read "every…" over the track, beside a
                control that had not been touched. `armed` is the pointer being
                down, which is exactly when the band starts to mean something;
                busy and done keep the label because by then the band is full.
              */}
              {armed || busy || done ? stageLabel : null}
            </motion.span>
          </AnimatePresence>
        </motion.div>

        <motion.button
          type="button"
          aria-disabled={disabled || phase !== "idle"}
          aria-label={`${label}. Press Enter to confirm.`}
          className={cn(
            "ring-focus absolute flex touch-none items-center justify-center rounded-full bg-ink-800 text-fg shadow-[0_1px_2px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.08)]",
            phase === "idle" && !disabled && "cursor-grab",
            phase === "dragging" && "cursor-grabbing",
          )}
          style={{ x, left: INSET, top: INSET, width: THUMB, height: THUMB }}
          onClick={(event) => {
            if (event.detail === 0 && !disabled && phase === "idle") void commit();
          }}
          onPointerCancel={onPointerUp}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          <span className="relative size-5">
            <ArrowRight
              aria-hidden
              className={cn("absolute inset-0 size-5 transition-[opacity,translate,filter] duration-200 ease-out motion-reduce:transition-none", armed && !busy && !done && "translate-x-0.5", (busy || done) && "translate-x-1.5 opacity-0 blur-[2px]")}
            />
            <Check
              aria-hidden
              strokeWidth={2.5}
              className={cn("absolute inset-0 size-5 text-success transition-[opacity,scale,filter] duration-200 ease-out motion-reduce:transition-none", done ? "scale-100 opacity-100" : "scale-50 opacity-0 blur-[2px]")}
            />
            <svg aria-hidden viewBox="0 0 24 24" className={cn("absolute -inset-0.5 size-6 animate-spin [animation-duration:700ms] transition-opacity duration-200", busy ? "opacity-100 delay-100" : "opacity-0 [animation-play-state:paused]")}>
              <circle className="stroke-line" cx="12" cy="12" r="9" fill="none" strokeWidth="2.5" />
              <circle className="stroke-current" cx="12" cy="12" r="9" fill="none" strokeDasharray="14 43" strokeLinecap="round" strokeWidth="2.5" />
            </svg>
          </span>
        </motion.button>
      </div>

      <span aria-live="polite" className="sr-only">
        {busy && `${confirmingLabel}…`}
        {done && doneLabel}
      </span>
    </div>
  );
}
