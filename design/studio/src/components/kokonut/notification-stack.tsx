/* Vendored from kokonutui components/kokonutui/notification-stack.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/notification-stack.tsx
 * Trimmed: swipe-to-dismiss and the measured card heights are dropped. The
 * peek, the scale, expand on hover or focus, the dismiss button, the Delete
 * key and the empty state are kept. */

import { CalendarDays, CreditCard, Mail, MessageCircle, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../lib/cn.ts";

export interface StackNotification {
  readonly id: string;
  readonly app: string;
  readonly title: string;
  readonly body: string;
  readonly time: string;
  readonly icon?: ReactNode;
}

export interface NotificationStackProps {
  readonly notifications?: StackNotification[];
  readonly className?: string;
}

/** How much of each card behind the front one peeks out. */
const PEEK = 10;
const VISIBLE_BEHIND = 2;
const CARD_HEIGHT = 76;

const Glyph = ({ tone, children }: { readonly tone: string; readonly children: ReactNode }) => (
  <span className={cn("flex size-8 items-center justify-center rounded-lg", tone)}>{children}</span>
);

const DEFAULT_NOTIFICATIONS: StackNotification[] = [
  {
    id: "n-1",
    app: "Messages",
    title: "Maya Chen",
    body: "Pushed the fix. Can you take a look before standup?",
    time: "now",
    icon: <Glyph tone="bg-success text-ink-950"><MessageCircle className="size-4" /></Glyph>,
  },
  {
    id: "n-2",
    app: "Calendar",
    title: "Design review in 10 min",
    body: "Room 4B · CodeHaven roadmap",
    time: "9:50",
    icon: <Glyph tone="bg-danger text-ink-950"><CalendarDays className="size-4" /></Glyph>,
  },
  {
    id: "n-3",
    app: "Mail",
    title: "Invoice #2041 paid",
    body: "Acme Inc. paid $1,280.00. The receipt is attached.",
    time: "9:12",
    icon: <Glyph tone="bg-violet-500 text-fg"><Mail className="size-4" /></Glyph>,
  },
  {
    id: "n-4",
    app: "Wallet",
    title: "Card payment",
    body: "$4.50 at Blue Bottle Coffee",
    time: "8:31",
    icon: <Glyph tone="bg-ink-800 text-fg"><CreditCard className="size-4" /></Glyph>,
  },
];

export default function NotificationStack({ notifications = DEFAULT_NOTIFICATIONS, className }: NotificationStackProps) {
  const [items, setItems] = useState(notifications);
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const open = expanded || hovered || focused;
  const stackHeight = open ? items.length * (CARD_HEIGHT + 8) : CARD_HEIGHT + VISIBLE_BEHIND * PEEK + 8;

  const dismiss = (id: string) => setItems((list) => list.filter((item) => item.id !== id));

  return (
    <div
      data-vendored
      className={cn("w-full max-w-sm", className)}
      onPointerEnter={(event) => event.pointerType === "mouse" && setHovered(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <div className="mb-3 flex h-7 items-center justify-between px-1">
        <p className="text-sm font-medium text-fg">
          Notifications<span className="ml-2 tabular-nums text-fg-3">{items.length}</span>
        </p>
        {items.length > 1 && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setExpanded((value) => !value)}
            className="ring-focus rounded-md px-2 py-1 text-sm text-fg-3 transition-colors duration-150 hover:bg-white/5 hover:text-fg"
          >
            {open ? "Show less" : "Show all"}
          </button>
        )}
      </div>

      <ol
        aria-label="Notifications"
        className="relative outline-none transition-[height] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
        style={{ height: stackHeight }}
      >
        {items.map((item, index) => {
          const hiddenBehind = !open && index > VISIBLE_BEHIND;
          const scale = open ? 1 : 1 - index * 0.05;
          const y = open ? index * (CARD_HEIGHT + 8) : CARD_HEIGHT + index * PEEK - CARD_HEIGHT * scale;

          return (
            <li
              key={item.id}
              data-id={item.id}
              className="absolute inset-x-0 top-0 origin-top transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-opacity"
              style={{ transform: `translateY(${y}px) scale(${scale})`, opacity: hiddenBehind ? 0 : 1, zIndex: items.length - index, pointerEvents: hiddenBehind ? "none" : undefined }}
            >
              <article
                aria-label={`${item.app}: ${item.title}. ${item.body}`}
                tabIndex={hiddenBehind ? -1 : 0}
                onClick={() => {
                  if (!open) setExpanded(true);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Delete" && event.key !== "Backspace") return;
                  event.preventDefault();
                  if (!event.repeat) dismiss(item.id);
                }}
                className={cn(
                  "group/card ring-focus relative flex select-none gap-3 rounded-2xl border border-line bg-ink-870 p-3.5 shadow-sm",
                  !open && index === 0 && items.length > 1 && "cursor-pointer",
                )}
              >
                <div className={cn("flex min-w-0 flex-1 gap-3 transition-opacity duration-200", !open && index > 0 && "opacity-0")}>
                  <div className="shrink-0">{item.icon}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-sm font-medium text-fg">{item.title}</p>
                      <span className="shrink-0 text-xs tabular-nums text-fg-4">{item.time}</span>
                    </div>
                    <p className="line-clamp-2 text-sm text-fg-3">{item.body}</p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Dismiss ${item.title}`}
                  tabIndex={hiddenBehind ? -1 : 0}
                  onClick={(event) => {
                    event.stopPropagation();
                    dismiss(item.id);
                  }}
                  className={cn(
                    "absolute -left-2 -top-2 flex size-6 items-center justify-center rounded-full border border-line bg-ink-800 text-fg-3 opacity-0 transition-opacity duration-150 hover:text-fg focus-visible:opacity-100 focus-visible:outline-none group-hover/card:opacity-100",
                    !open && index > 0 && "hidden",
                  )}
                >
                  <X className="size-3" />
                </button>
              </article>
            </li>
          );
        })}
      </ol>

      {items.length === 0 && <p className="py-6 text-center text-sm text-fg-3">You're all caught up.</p>}
    </div>
  );
}
