/* Vendored from react-bits. MIT.
 * source: DavidHDev/react-bits — public/r/StatusMark-JS-CSS.json
 * Trimmed to the studio's motion contract: every CSS transition animates
 * opacity or transform, the check and the cross pop in rather than drawing
 * themselves along the path, and every colour is a studio token. The arc is
 * written straight to the attribute, so no layout is animated. */

import { useEffect, useRef, type CSSProperties } from "react";
import { animate, useMotionValue, useReducedMotion, type Transition } from "motion/react";
import { cn } from "../../lib/cn.ts";
import "./status-mark.css";

export type StatusMarkStatus = "pending" | "running" | "done" | "failed" | "cancelled";

export interface StatusMarkProps {
  readonly status?: StatusMarkStatus;
  /** 0 to 1. Leave it out and a running mark is indeterminate. */
  readonly progress?: number;
  /** The word beside the glyph. Without one the glyph carries the meaning. */
  readonly label?: string;
  readonly color?: string;
  readonly doneColor?: string;
  readonly errorColor?: string;
  readonly size?: number;
  readonly strokeWidth?: number;
  readonly dashes?: number;
  readonly fontSize?: number;
  readonly spinDuration?: number;
  readonly arcLength?: number;
  readonly drawDuration?: number;
  readonly fillOpacity?: number;
  readonly strike?: boolean;
  readonly strikeDelay?: number;
  readonly className?: string;
}

const UI: Transition = { type: "spring", duration: 0.24, bounce: 0 };
const MORPH: Transition = { duration: 0.18, ease: [0.2, 0.6, 0.2, 1] };
const CHECK = "M7.5 12.25 10.5 15.25 16.75 8.75";
const CROSS = "M8.5 8.5 15.5 15.5M15.5 8.5 8.5 15.5";
const TEXT: Record<StatusMarkStatus, string> = {
  pending: "Pending",
  running: "In progress",
  done: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};
const IDLE_DASH = 0.3;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * The task state glyph: an idle ring, a progress arc, then a check or a cross.
 * The state is carried by the glyph, the word and `data-status` — never by
 * colour alone.
 */
export const StatusMark = ({
  status = "pending",
  progress,
  label,
  color = "currentColor",
  doneColor = "var(--color-success)",
  errorColor = "var(--color-danger)",
  size = 20,
  strokeWidth = 2,
  dashes = 8,
  fontSize = 14,
  spinDuration = 1100,
  arcLength = 0.68,
  drawDuration = 240,
  fillOpacity = 0.06,
  strike = true,
  strikeDelay = 60,
  className,
}: StatusMarkProps) => {
  const reduce = useReducedMotion();
  const r = 10 - strokeWidth / 2;
  const circumference = 2 * Math.PI * r;
  const perDash = circumference / Math.max(1, dashes);
  const determinate = status === "running" && Number.isFinite(progress);
  const indeterminate = status === "running" && !determinate;
  const solid = status === "running" || status === "done" || status === "failed";
  const targetArc = indeterminate ? arcLength : determinate ? clamp01(progress as number) : 1;

  const mode = useMotionValue(solid ? 1 : 0);
  const arc = useMotionValue(targetArc);
  const travel = useMotionValue(0);
  const ringRef = useRef<SVGCircleElement | null>(null);
  const geo = useRef({ circumference, perDash });
  geo.current = { circumference, perDash };
  const generation = useRef(0);

  const writeDash = (): void => {
    const g = geo.current;
    const m = mode.get();
    const a = arc.get();
    const dash = IDLE_DASH * g.perDash + (a * g.circumference - IDLE_DASH * g.perDash) * m;
    const gap =
      (1 - IDLE_DASH) * g.perDash + ((1 - a) * g.circumference - (1 - IDLE_DASH) * g.perDash) * m;
    ringRef.current?.setAttribute("stroke-dasharray", `${Math.max(0, dash)} ${Math.max(0, gap)}`);
  };

  useEffect(() => {
    writeDash();
    ringRef.current?.setAttribute("stroke-dashoffset", String(travel.get()));
    const offs = [
      mode.on("change", writeDash),
      arc.on("change", writeDash),
      travel.on("change", (v) => ringRef.current?.setAttribute("stroke-dashoffset", String(v))),
    ];
    return () => {
      offs.forEach((off) => off());
      mode.stop();
      arc.stop();
      travel.stop();
    };
  }, [mode, arc, travel]);

  useEffect(() => {
    const g = ++generation.current;
    if (reduce) {
      mode.jump(solid ? 1 : 0);
      arc.jump(targetArc);
      travel.jump(0);
      return;
    }
    if (mode.get() === 0) arc.jump(targetArc);
    animate(mode, solid ? 1 : 0, MORPH);
    animate(arc, targetArc, UI);
    if (indeterminate) {
      const from = travel.get();
      animate(travel, [from, from - circumference], {
        duration: spinDuration / 1000,
        ease: "linear",
        repeat: Infinity,
      });
      return;
    }
    const unit = determinate ? circumference : perDash;
    const to = Math.floor(travel.get() / unit) * unit;
    animate(travel, to, UI).then(() => {
      if (generation.current === g) travel.jump(0);
    });
  }, [status, determinate, targetArc, reduce, circumference, perDash, spinDuration, mode, arc, travel]);

  const spoken =
    TEXT[status] + (determinate ? `, ${Math.round(clamp01(progress as number) * 100)}%` : "");
  const hasLabel = label !== undefined && label !== null;

  return (
    <span
      data-vendored
      className={cn("status-mark", className)}
      data-status={status}
      data-indeterminate={indeterminate ? "" : undefined}
      data-strike={strike ? "" : undefined}
      style={
        {
          "--sm-size": `${size}px`,
          "--sm-stroke": strokeWidth,
          "--sm-color": color,
          "--sm-done": doneColor,
          "--sm-error": errorColor,
          "--sm-fill": fillOpacity,
          "--sm-font": `${fontSize}px`,
          "--sm-draw": `${drawDuration}ms`,
          "--sm-strike-delay": `${120 + strikeDelay}ms`,
        } as CSSProperties
      }
    >
      <svg
        className="status-mark__glyph"
        viewBox="0 0 24 24"
        width={size}
        height={size}
        role={hasLabel ? undefined : "img"}
        aria-label={hasLabel ? undefined : spoken}
        aria-hidden={hasLabel || undefined}
      >
        <circle className="status-mark__track" cx="12" cy="12" r={r} transform="rotate(-90 12 12)" />
        <circle
          ref={ringRef}
          className="status-mark__ring"
          cx="12"
          cy="12"
          r={r}
          transform="rotate(-90 12 12)"
        />
        <path className="status-mark__check" d={CHECK} />
        <path className="status-mark__cross" d={CROSS} />
      </svg>
      {hasLabel ? <span className="status-mark__sr">{spoken}: </span> : null}
      {hasLabel ? (
        <span className="status-mark__label">
          {label}
          <span className="status-mark__strike" aria-hidden="true" />
        </span>
      ) : null}
    </span>
  );
};
