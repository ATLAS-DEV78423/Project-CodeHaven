/* Vendored from react-bits. MIT.
 * source: DavidHDev/react-bits — public/r/CallChip-JS-CSS.json
 * Trimmed to the studio's motion contract: the done wash is a background
 * colour over a scaleX fill rather than a clip-path wipe, and the glyph swap
 * is opacity and transform with no blur. Icons are lucide-react, not
 * @hugeicons/*. */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, FileText, Pencil, RefreshCw, Search, Terminal } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import "./call-chip.css";

export type CallChipStatus = "idle" | "running" | "done" | "error";

export interface CallChipProps {
  /** A node, or one of the tool names the studio ships an icon for. */
  readonly icon?: ReactNode;
  readonly name?: string;
  readonly argument?: string;
  readonly status?: CallChipStatus;
  readonly expectedMs?: number;
  readonly size?: number;
  readonly radius?: number;
  readonly color?: string;
  readonly surfaceColor?: string;
  readonly progressColor?: string;
  readonly progressOpacity?: number;
  readonly doneColor?: string;
  readonly errorColor?: string;
  readonly washOpacity?: number;
  readonly shake?: number;
  readonly showTimer?: boolean;
  readonly onRetry?: () => void;
  readonly className?: string;
}

const SHAKE = [0, -1, 1, -0.66, 0.66, -0.33, 0];
const ICONS: Record<string, ReactNode> = {
  terminal: <Terminal size={15} strokeWidth={1.8} />,
  file: <FileText size={15} strokeWidth={1.8} />,
  search: <Search size={15} strokeWidth={1.8} />,
  edit: <Pencil size={15} strokeWidth={1.8} />,
};
const WORDS: Record<CallChipStatus, string> = {
  idle: "queued",
  running: "running",
  done: "done",
  error: "failed",
};

const fmt = (ms: number): string => (ms < 10000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const reduceMotion = (): boolean =>
  typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
const glyphOf = (s: CallChipStatus): string => (s === "done" ? "check" : s === "error" ? "retry" : "tool");

/**
 * One tool call: what it was, what it was given, and how it ended. The state
 * is carried by the glyph and the word, never by the colour alone.
 */
export const CallChip = ({
  icon = "terminal",
  name = "bash",
  argument = "npm test",
  status = "running",
  expectedMs = 2500,
  size = 30,
  radius = 10,
  color = "currentColor",
  surfaceColor = "var(--color-ink-800)",
  progressColor = "currentColor",
  progressOpacity = 0.08,
  doneColor = "var(--color-success)",
  errorColor = "var(--color-danger)",
  washOpacity = 0.14,
  shake = 6,
  showTimer = true,
  onRetry,
  className,
}: CallChipProps) => {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<HTMLSpanElement | null>(null);
  const mountedRef = useRef(false);
  const fraction = useRef(0);
  const clock = useRef({ ms: 0 });
  const shakeAnim = useRef<Animation | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const [mounted, setMounted] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [announce, setAnnounce] = useState(`${name} ${argument}, ${WORDS[status]}`);
  const roll = useRef({ cur: glyphOf(status), prev: null as string | null });
  if (glyphOf(status) !== roll.current.cur) roll.current = { cur: glyphOf(status), prev: roll.current.cur };

  const setFraction = (f: number, instant: boolean): void => {
    const fill = fillRef.current;
    if (!fill) return;
    fraction.current = f;
    if (instant) fill.style.transition = "none";
    fill.style.transform = `scaleX(${f})`;
    if (instant) {
      void fill.getBoundingClientRect();
      fill.style.transition = "";
    }
  };

  const apply = (s: CallChipStatus, animate: boolean): void => {
    if (s === "running") {
      shakeAnim.current?.cancel();
      setFraction(0, true);
      if (animate) setFraction(0.9, false);
    } else if (s === "done") {
      setFraction(1, !animate);
    } else if (s === "error") {
      setFraction(Math.min(1, Math.max(0, fraction.current)), true);
      if (animate && shake > 0 && !reduceMotion() && rootRef.current) {
        shakeAnim.current = rootRef.current.animate(
          SHAKE.map((k) => ({
            transform: `translateX(${k * shake}px)`,
            easing: "cubic-bezier(0.2, 0.6, 0.2, 1)",
          })),
          { duration: 450, composite: "add" },
        );
      }
    } else setFraction(0, true);
  };

  useEffect(() => {
    mountedRef.current = true;
    setMounted(true);
    apply(statusRef.current, statusRef.current === "running");
    return () => {
      mountedRef.current = false;
      shakeAnim.current?.cancel();
    };
  }, []);

  useEffect(() => {
    if (mountedRef.current) apply(status, true);
  }, [status]);

  useEffect(() => {
    const write = (ms: number): void => {
      clock.current.ms = ms;
      if (timerRef.current) timerRef.current.textContent = fmt(ms);
    };
    if (status !== "running") {
      if ((status === "idle" || !clock.current.ms) && timerRef.current) timerRef.current.textContent = "—";
      return undefined;
    }
    const startedAt = performance.now();
    write(0);
    let raf = 0;
    const tick = (): void => {
      write(performance.now() - startedAt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      write(performance.now() - startedAt);
    };
  }, [status]);

  useEffect(() => {
    const ms = showTimer && clock.current.ms ? Math.round(clock.current.ms) : 0;
    const when = status === "done" && ms ? ` in ${ms} ms` : status === "error" && ms ? ` after ${ms} ms` : "";
    setAnnounce(`${name} ${argument}, ${WORDS[status]}${when}`);
  }, [status, name, argument, showTimer]);

  const font = Math.max(11, Math.round(size * 0.38));
  const glyphState = (g: string): "in" | "out" | undefined =>
    g === roll.current.cur ? "in" : g === roll.current.prev ? "out" : undefined;
  const toolIcon = typeof icon === "string" ? (ICONS[icon] ?? ICONS.terminal) : icon;
  const iconSize = font + 2;

  return (
    <span
      ref={rootRef}
      role="status"
      aria-busy={status === "running" || undefined}
      data-vendored
      data-status={status}
      data-mounted={mounted ? "" : undefined}
      data-pressed={pressed ? "" : undefined}
      className={cn("call-chip", className)}
      style={
        {
          "--cc-size": `${size}px`,
          "--cc-font": `${font}px`,
          "--cc-pad": `${Math.round(size * 0.35)}px`,
          "--cc-gap": `${Math.round(font * 0.55)}px`,
          "--cc-radius": `${radius}px`,
          "--cc-color": color,
          "--cc-surface": surfaceColor,
          "--cc-progress": progressColor,
          "--cc-progress-pct": `${progressOpacity * 100}%`,
          "--cc-done": doneColor,
          "--cc-error": errorColor,
          "--cc-wash-pct": `${washOpacity * 100}%`,
          "--cc-expected": `${expectedMs}ms`,
        } as CSSProperties
      }
    >
      <span ref={fillRef} className="call-chip__fill" aria-hidden="true" />
      <span className="call-chip__slot" aria-hidden="true">
        <span className="call-chip__glyph" data-state={glyphState("tool")}>
          {toolIcon}
        </span>
        <span className="call-chip__glyph" data-state={glyphState("check")}>
          <Check size={iconSize} strokeWidth={2.2} />
        </span>
        <span className="call-chip__glyph" data-state={glyphState("retry")}>
          <RefreshCw size={iconSize} strokeWidth={2} />
        </span>
      </span>
      <span className="call-chip__name" aria-hidden="true">
        {name}
      </span>
      <span className="call-chip__arg" aria-hidden="true">
        {argument}
      </span>
      {showTimer ? (
        <span ref={timerRef} className="call-chip__timer" aria-hidden="true">
          0 ms
        </span>
      ) : null}
      {status === "error" && onRetry ? (
        <button
          type="button"
          className="call-chip__retry"
          aria-label={`Retry ${name} ${argument}`}
          onClick={() => onRetry()}
          onPointerDown={() => setPressed(true)}
          onPointerUp={() => setPressed(false)}
          onPointerCancel={() => setPressed(false)}
        />
      ) : null}
      <span className="call-chip__sr">{announce}</span>
    </span>
  );
};
