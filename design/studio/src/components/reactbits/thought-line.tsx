/* Vendored from react-bits. MIT.
 * source: DavidHDev/react-bits — public/r/ThoughtLine-JS-CSS.json
 * Trimmed to the studio's motion contract: the shimmer is gone and the blur
 * is gone, so a working line breathes in opacity and swaps its label with a
 * transform. The trace folds instantly and fades in, because the studio
 * never animates height. Icons are lucide-react, not @hugeicons/*. */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { animate, useReducedMotion, type Transition } from "motion/react";
import { Check, ChevronDown, Sparkles } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import "./thought-line.css";

export interface ThoughtLineProps {
  /** The verb while the agent is working. */
  readonly label?: string;
  /** The verb once it settles. */
  readonly doneLabel?: string;
  readonly renderLabel?: (text: string, working: boolean) => ReactNode;
  /** "sparkle", "dot", or any node. */
  readonly glyph?: ReactNode;
  /** The step trace under the line. */
  readonly steps?: readonly string[];
  readonly collapsible?: boolean;
  readonly collapseOnSettle?: boolean;
  readonly color?: string;
  readonly glyphColor?: string;
  readonly fontSize?: number;
  readonly breathPeriod?: number;
  readonly breathDepth?: number;
  readonly working?: boolean;
  /** Seconds after which the line settles on its own. Zero never settles. */
  readonly settleAfter?: number;
  /** Controlled seconds. When set, the internal clock never runs. */
  readonly elapsed?: number;
  readonly showTimer?: boolean;
  readonly onSettle?: (seconds: number) => void;
  readonly className?: string;
}

const EASE_IN_OUT: Transition["ease"] = [0.2, 0.6, 0.2, 1];
const GLYPH_DONE = 0.55;

const fmt = (ds: number): string =>
  ds < 600 ? `${(ds / 10).toFixed(1)}s` : `${Math.floor(ds / 600)}m ${((ds % 600) / 10).toFixed(1)}s`;
const spoken = (ds: number): string =>
  ds < 600
    ? `${(ds / 10).toFixed(1)} seconds`
    : `${Math.floor(ds / 600)} minutes ${((ds % 600) / 10).toFixed(1)} seconds`;

/**
 * The line that says what the agent is doing. While it works the glyph
 * breathes; when it settles the label swaps and the trace collapses.
 */
export const ThoughtLine = ({
  label = "Thinking…",
  doneLabel = "",
  renderLabel,
  glyph = "sparkle",
  steps = [],
  collapsible = true,
  collapseOnSettle = true,
  color = "currentColor",
  glyphColor = "",
  fontSize = 13,
  breathPeriod = 1.6,
  breathDepth = 0.45,
  working = true,
  settleAfter = 0,
  elapsed,
  showTimer = true,
  onSettle,
  className,
}: ThoughtLineProps) => {
  const reduce = useReducedMotion();
  const [autoSettled, setAutoSettled] = useState(false);
  const [open, setOpen] = useState(true);
  const isWorking = working && !autoSettled;
  const doneText = doneLabel || (showTimer ? "Thought for" : "Done thinking");
  const hasTrace = steps.length > 0;
  const depth = reduce ? Math.min(breathDepth, 0.2) : breathDepth;
  const period = reduce ? breathPeriod * 1.5 : breathPeriod;
  const trough = 1 - depth;

  const glyphRef = useRef<HTMLSpanElement | null>(null);
  const breathRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<HTMLSpanElement | null>(null);
  const dsRef = useRef(0);
  const latest = useRef({ onSettle });
  latest.current = { onSettle };
  const [announce, setAnnounce] = useState(label);

  useEffect(() => {
    if (working) setAutoSettled(false);
  }, [working]);
  useEffect(() => {
    if (isWorking) setOpen(true);
    else if (collapseOnSettle) setOpen(false);
  }, [isWorking, collapseOnSettle]);

  useEffect(() => {
    const glyphEl = glyphRef.current;
    const breathEl = breathRef.current;
    if (!breathEl) return undefined;
    const s = 0.18;
    const loop = (el: Element, delay: number): ReturnType<typeof animate> =>
      animate(el, { opacity: [trough, 1, trough] }, { duration: period, ease: EASE_IN_OUT, repeat: Infinity, delay });
    let cancelled = false;
    const running: ReturnType<typeof animate>[] = [];
    if (isWorking) {
      if (depth > 0) {
        running.push(animate(breathEl, { opacity: 1 }, { duration: 0.18, ease: EASE_IN_OUT }));
        if (glyphEl) {
          const lead = animate(glyphEl, { opacity: trough }, { duration: 0.18, ease: EASE_IN_OUT });
          running.push(lead);
          void lead.then(() => {
            if (cancelled) return;
            running.push(loop(glyphEl, 0));
          });
        }
      } else {
        if (glyphEl) running.push(animate(glyphEl, { opacity: 1 }, { duration: 0.18, ease: EASE_IN_OUT }));
        running.push(animate(breathEl, { opacity: 1 }, { duration: 0.18, ease: EASE_IN_OUT }));
      }
    } else {
      if (glyphEl) running.push(animate(glyphEl, { opacity: GLYPH_DONE }, { duration: s, ease: EASE_IN_OUT }));
      running.push(animate(breathEl, { opacity: 1 }, { duration: s, ease: EASE_IN_OUT }));
    }
    return () => {
      cancelled = true;
      running.forEach((a) => a.stop());
    };
  }, [isWorking, period, depth, trough, glyph]);

  const paint = (ds: number): void => {
    dsRef.current = ds;
    if (timerRef.current) timerRef.current.textContent = fmt(ds);
  };

  useEffect(() => {
    if (elapsed !== undefined) {
      paint(Math.round(elapsed * 10));
      return undefined;
    }
    if (!isWorking) return undefined;
    const startedAt = performance.now();
    paint(0);
    const id = setInterval(() => {
      const ds = Math.floor((performance.now() - startedAt) / 100);
      paint(ds);
      if (settleAfter > 0 && ds >= Math.round(settleAfter * 10)) setAutoSettled(true);
    }, 100);
    return () => clearInterval(id);
  }, [isWorking, elapsed, settleAfter]);

  useEffect(() => {
    if (isWorking) {
      setAnnounce(label);
      return;
    }
    setAnnounce(showTimer ? `${doneText} ${spoken(dsRef.current)}` : doneText);
    latest.current.onSettle?.(dsRef.current / 10);
  }, [isWorking, label, doneText, showTimer]);

  const toggle = hasTrace && collapsible;

  const head = (
    <>
      <span className="thought-line__glyph" aria-hidden="true" ref={glyphRef}>
        {glyph === "sparkle" ? <Sparkles size={13} strokeWidth={2} /> : glyph}
      </span>
      <span className="thought-line__label" aria-hidden="true">
        <span className="thought-line__text" data-active={isWorking ? "" : undefined}>
          <span className="thought-line__breath" ref={breathRef}>
            {renderLabel ? renderLabel(label, true) : label}
          </span>
        </span>
        <span className="thought-line__text" data-active={isWorking ? undefined : ""}>
          {renderLabel ? renderLabel(doneText, false) : doneText}
        </span>
      </span>
      {showTimer ? (
        <span className="thought-line__timer" ref={timerRef} aria-hidden="true">
          0.0s
        </span>
      ) : null}
      {collapsible ? (
        <span className="thought-line__chevron" data-on={hasTrace ? "" : undefined} aria-hidden="true">
          <ChevronDown size={12} strokeWidth={2.2} />
        </span>
      ) : null}
      <span className="thought-line__sr" role="status">
        {announce}
      </span>
    </>
  );

  return (
    <div
      data-vendored
      className={cn("thought-line", className)}
      data-working={isWorking ? "" : undefined}
      data-open={open && hasTrace ? "" : undefined}
      style={
        {
          "--tl-font": `${fontSize}px`,
          "--tl-color": color,
          "--tl-glyph": glyphColor || color,
        } as CSSProperties
      }
    >
      {collapsible ? (
        <button
          type="button"
          className="thought-line__head"
          data-toggle={toggle ? "" : undefined}
          aria-expanded={toggle ? open : undefined}
          tabIndex={toggle ? 0 : -1}
          onClick={() => {
            if (toggle) setOpen((v) => !v);
          }}
        >
          {head}
        </button>
      ) : (
        <div className="thought-line__head">{head}</div>
      )}
      {hasTrace ? (
        <div className="thought-line__trace" data-open={open ? "" : undefined} aria-hidden={!open}>
          <div className="thought-line__fold">
            <div className="thought-line__steps">
              {steps.map((text, i) => {
                const done = !isWorking || i < steps.length - 1;
                return (
                  <div key={`${i}-${text}`} className="thought-line__step" data-done={done ? "" : undefined}>
                    <span className="thought-line__mark" aria-hidden="true">
                      {done ? <Check size={10} strokeWidth={2.5} /> : <i className="thought-line__pulse" />}
                    </span>
                    <span className="thought-line__step-text">{text}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
