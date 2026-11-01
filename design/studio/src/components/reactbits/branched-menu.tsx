/* Vendored from react-bits. MIT.
 * source: DavidHDev/react-bits — public/r/BranchedMenu-JS-CSS.json
 * Trimmed to the studio's motion contract: the marker moves with a
 * transform rather than a `top`, and the branch folds instantly and fades
 * in, because height never animates here. The icons are nodes the caller
 * supplies, so the studio keeps one icon family. */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../../lib/cn.ts";
import "./branched-menu.css";

export interface BranchedMenuLeaf {
  readonly value: string;
  readonly label: string;
  readonly icon?: ReactNode;
}

export interface BranchedMenuSection {
  readonly label: string;
  readonly value?: string;
  readonly children?: readonly BranchedMenuLeaf[];
}

export interface BranchedMenuProps {
  readonly items?: readonly (BranchedMenuSection | BranchedMenuLeaf)[];
  /** Indices of the sections that start open, or one index. */
  readonly defaultOpen?: number | readonly number[];
  readonly defaultActive?: string;
  readonly onSelect?: (value: string, item: BranchedMenuLeaf | BranchedMenuSection) => void;
  readonly onToggle?: (index: number, open: boolean) => void;
  readonly color?: string;
  readonly accentColor?: string;
  readonly lineColor?: string;
  readonly width?: number;
  readonly rowHeight?: number;
  readonly indent?: number;
  readonly trunk?: number;
  readonly radius?: number;
  readonly lineWidth?: number;
  readonly fontSize?: number;
  readonly drawDuration?: number;
  readonly foldDuration?: number;
  readonly className?: string;
}

const PAD = 6;
const MARK = 16;

const toSet = (open: number | readonly number[] | undefined): Set<number> => {
  if (open === undefined) return new Set();
  return new Set(Array.isArray(open) ? open : typeof open === "number" ? [open] : []);
};

const childrenOf = (item: BranchedMenuSection | BranchedMenuLeaf): readonly BranchedMenuLeaf[] =>
  "children" in item && item.children ? item.children : [];

/**
 * A menu drawn as a tree: a trunk, a branch per entry, and the branch that
 * leads to the current selection drawn in the accent.
 */
export const BranchedMenu = ({
  items = [],
  defaultOpen = 0,
  defaultActive = "",
  onSelect,
  onToggle,
  color = "var(--color-fg)",
  accentColor = "var(--color-violet-500)",
  lineColor = "var(--color-line)",
  width = 240,
  rowHeight = 34,
  indent = 40,
  trunk = 14,
  radius = 10,
  lineWidth = 1.5,
  fontSize = 13,
  drawDuration = 400,
  foldDuration = 300,
  className,
}: BranchedMenuProps) => {
  const [open, setOpen] = useState<Set<number>>(() => toSet(defaultOpen));
  const [active, setActive] = useState(() => {
    if (defaultActive) return defaultActive;
    const first = items.find((it, i) => childrenOf(it).length > 0 && toSet(defaultOpen).has(i));
    return first ? childrenOf(first)[0]?.value ?? "" : "";
  });
  const navRef = useRef<HTMLElement | null>(null);
  const heads = useRef<(HTMLButtonElement | null)[]>([]);
  const markerRef = useRef<HTMLSpanElement | null>(null);
  const latest = useRef({ onSelect, onToggle });
  latest.current = { onSelect, onToggle };

  const activeSection = items.findIndex((it) => childrenOf(it).some((kid) => kid.value === active));
  const markerShown = activeSection >= 0 && open.has(activeSection);

  useEffect(() => {
    const place = (): void => {
      const marker = markerRef.current;
      const el = heads.current[activeSection];
      if (!marker) return;
      const on = markerShown && el;
      if (on && el) {
        marker.style.transform = `translateY(${el.offsetTop + (el.offsetHeight - MARK) / 2}px)`;
      }
      marker.toggleAttribute("data-on", Boolean(on));
    };
    place();
    const ro = new ResizeObserver(() => place());
    if (navRef.current) ro.observe(navRef.current);
    return () => ro.disconnect();
  }, [activeSection, markerShown, items, fontSize, rowHeight]);

  const select = (value: string, item: BranchedMenuLeaf | BranchedMenuSection): void => {
    setActive(value);
    latest.current.onSelect?.(value, item);
  };

  const toggle = (i: number): void => {
    setOpen((prev) => {
      const next = new Set(prev);
      const isOpen = !next.has(i);
      if (isOpen) next.add(i);
      else next.delete(i);
      latest.current.onToggle?.(i, isOpen);
      return next;
    });
  };

  const r = Math.min(radius, rowHeight / 2 - 2);
  const endX = indent - 8;
  const rowY = (k: number): number => PAD + k * rowHeight + rowHeight / 2;
  const branch = (k: number): string =>
    `M ${trunk} ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`;
  const reach = (k: number): string =>
    `M ${trunk} 0 V ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`;
  const length = (k: number): number => rowY(k) - r + (Math.PI * r) / 2 + (endX - trunk - r);

  return (
    <nav
      ref={navRef}
      data-vendored
      className={cn("branched-menu", className)}
      style={
        {
          "--bm-w": `${width}px`,
          "--bm-ink": color,
          "--bm-accent": accentColor,
          "--bm-line": lineColor,
          "--bm-font": `${fontSize}px`,
          "--bm-row": `${rowHeight}px`,
          "--bm-indent": `${indent}px`,
          "--bm-line-w": lineWidth,
          "--bm-draw": `${drawDuration}ms`,
          "--bm-fold": `${foldDuration}ms`,
        } as CSSProperties
      }
    >
      <span ref={markerRef} className="branched-menu__marker" aria-hidden="true" />
      {items.map((item, i) => {
        const kids = childrenOf(item);
        const isOpen = kids.length > 0 && open.has(i);
        const leafValue = "value" in item && item.value ? item.value : item.label;
        const leafActive = kids.length === 0 && leafValue === active;
        const bodyH = kids.length > 0 ? PAD * 2 + kids.length * rowHeight : 0;
        return (
          <div key={leafValue} className="branched-menu__section" data-open={isOpen ? "" : undefined}>
            <button
              ref={(el) => {
                heads.current[i] = el;
              }}
              type="button"
              className="branched-menu__head"
              aria-expanded={kids.length > 0 ? isOpen : undefined}
              aria-current={leafActive ? "true" : undefined}
              data-active={leafActive ? "" : undefined}
              onClick={() => (kids.length > 0 ? toggle(i) : select(leafValue, item))}
            >
              {item.label}
            </button>
            {kids.length > 0 ? (
              <div className="branched-menu__body">
                <div className="branched-menu__fold">
                  <div className="branched-menu__tree" style={{ height: bodyH }}>
                    <svg className="branched-menu__lines" width={indent} height={bodyH} aria-hidden="true">
                      <path className="branched-menu__base" d={`M ${trunk} 0 V ${rowY(kids.length - 1) - r}`} />
                      {kids.map((kid, k) => (
                        <path key={kid.value} className="branched-menu__base" d={branch(k)} />
                      ))}
                      {kids.map((kid, k) => (
                        <path
                          key={kid.value}
                          className="branched-menu__reach"
                          d={reach(k)}
                          style={{
                            strokeDasharray: length(k),
                            strokeDashoffset: kid.value === active ? 0 : length(k),
                          }}
                        />
                      ))}
                    </svg>
                    {kids.map((kid) => (
                      <button
                        key={kid.value}
                        type="button"
                        className="branched-menu__item"
                        aria-current={kid.value === active ? "true" : undefined}
                        data-active={kid.value === active ? "" : undefined}
                        tabIndex={isOpen ? 0 : -1}
                        onClick={() => select(kid.value, kid)}
                      >
                        {kid.icon !== undefined ? (
                          <span className="branched-menu__icon" aria-hidden="true">
                            {kid.icon}
                          </span>
                        ) : null}
                        <span className="branched-menu__label">{kid.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </nav>
  );
};
