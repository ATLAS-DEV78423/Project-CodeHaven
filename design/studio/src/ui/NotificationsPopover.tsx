import { Bell, Brain, FileDiff, MessageSquare } from "lucide-react";
import { useState, type ReactNode } from "react";
import NotificationStack, { type StackNotification } from "../components/kokonut/notification-stack.tsx";

const Glyph = ({ children }: { readonly children: ReactNode }) => (
  <span className="flex size-8 items-center justify-center rounded-lg bg-violet-500/15 text-violet-300">
    {children}
  </span>
);

/** What the frame has to tell this person: a review, a comment, a memory decision. */
const NOTIFICATIONS: StackNotification[] = [
  {
    id: "snapshot-ui-surface",
    app: "Incoming changes",
    title: "Snapshot from ui-surface",
    body: "3 files changed · one conflict in contracts/index.ts, waiting on a reviewer.",
    time: "2m",
    icon: <Glyph><FileDiff className="size-4" /></Glyph>,
  },
  {
    id: "comment-engine",
    app: "Comment",
    title: "Grace Hopper on engine.ts",
    body: "Does the advisory lock cover the retry?",
    time: "14m",
    icon: <Glyph><MessageSquare className="size-4" /></Glyph>,
  },
  {
    id: "memory-proposal",
    app: "Memory",
    title: "One proposal needs a decision",
    body: "“Prefers pnpm over npm in this workspace” is waiting in the memory queue.",
    time: "1h",
    icon: <Glyph><Brain className="size-4" /></Glyph>,
  },
];

/**
 * The bell in the title bar. The stack is the vendored one: cards peek, expand on
 * focus or hover, and a card leaves on its own dismiss button or the Delete key.
 */
export const NotificationsPopover = () => {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="ring-focus relative grid h-7 w-7 place-items-center rounded-[6px] text-fg-4 hover:bg-white/5 hover:text-fg-2"
      >
        <Bell size={14} />
        <span aria-hidden className="absolute right-1.5 top-1.5 h-[5px] w-[5px] rounded-full bg-violet-500" />
      </button>

      {open && (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Close notifications"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            role="dialog"
            aria-label="Notifications"
            onKeyDown={(event) => {
              if (event.key === "Escape") setOpen(false);
            }}
            className="pop-shadow absolute right-0 top-9 z-50 w-[352px] rounded-[14px] border border-line bg-ink-850 p-3"
          >
            <NotificationStack notifications={NOTIFICATIONS} />
            <p className="mt-2 border-t border-line pt-2 text-[11px] leading-relaxed text-fg-4">
              In-app only. Email and desktop delivery have no route yet.
            </p>
          </div>
        </>
      )}
    </div>
  );
};
