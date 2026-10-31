/* Vendored from kokonutui components/kokonutui/ai-message-queue.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/ai-message-queue.tsx
 * Trimmed: drag-to-reorder (arrow buttons instead), the send-now shortcut and
 * the demo scripts are dropped. The transcript, the queue, edit, remove,
 * pause/resume, clear and the step-by-step agent run are kept. */

import { ArrowUp, Check, ListPlus, Pause, Pencil, Play, X } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useState } from "react";
import { cn } from "../../lib/cn.ts";

export interface QueuedMessage {
  readonly id: string;
  readonly text: string;
}

export interface AIMessageQueueProps {
  readonly title?: string;
  /** The message the agent is working on when the component mounts. */
  readonly initialPrompt?: string;
  /** Follow-ups already waiting in the queue. */
  readonly initialQueue?: string[];
  /** Milliseconds per step of a run. */
  readonly stepMs?: number;
  readonly className?: string;
}

interface UserEntry { readonly id: string; readonly role: "user"; readonly text: string }
interface AgentEntry {
  readonly id: string; readonly role: "agent"; readonly steps: string[]; readonly reply: string;
  readonly step: number; readonly status: "running" | "done" | "stopped";
}
type Entry = UserEntry | AgentEntry;

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const DEMO_STEPS = ["Reading the changed files", "Applying the edit", "Running the tests"];

let counter = 0;
const uid = (prefix: string): string => {
  counter += 1;
  return `${prefix}-${counter}`;
};

const ICON = "flex size-6 shrink-0 items-center justify-center rounded-md text-fg-4 transition-colors duration-100 hover:bg-white/10 hover:text-fg";

export default function AIMessageQueue({
  title = "Agent",
  initialPrompt = "Move session handling onto the new token store",
  initialQueue = ["Also add a test for expired tokens", "Then update the changelog"],
  stepMs = 900,
  className,
}: AIMessageQueueProps) {
  const [entries, setEntries] = useState<Entry[]>([
    { id: "u-0", role: "user", text: initialPrompt },
    { id: "a-0", role: "agent", steps: DEMO_STEPS, reply: "Session handling now reads from TokenStore. Auth tests pass.", step: 0, status: "running" },
  ]);
  const [queue, setQueue] = useState<QueuedMessage[]>(initialQueue.map((text) => ({ id: uid("q"), text })));
  const [paused, setPaused] = useState(false);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  const running = entries.find((entry): entry is AgentEntry => entry.role === "agent" && entry.status === "running");

  // One step per tick; when the last step lands the run is done.
  useEffect(() => {
    if (paused || running === undefined) return;
    const id = setInterval(() => {
      setEntries((list) =>
        list.map((entry) =>
          entry.id === running.id && entry.role === "agent"
            ? { ...entry, step: Math.min(entry.steps.length, entry.step + 1), status: entry.step + 1 >= entry.steps.length ? "done" : "running" }
            : entry,
        ),
      );
    }, stepMs);
    return () => clearInterval(id);
  }, [paused, running, stepMs]);

  const enqueue = (text: string) => {
    const value = text.trim();
    if (value === "") return;
    setQueue((list) => [...list, { id: uid("q"), text: value }]); setDraft("");
  };

  const send = (message: QueuedMessage) => {
    setQueue((list) => list.filter((item) => item.id !== message.id));
    setEntries((list) => [
      ...list,
      { id: uid("u"), role: "user", text: message.text },
      { id: uid("a"), role: "agent", steps: DEMO_STEPS, reply: `Done: ${message.text.toLowerCase()}`, step: 0, status: "running" },
    ]);
  };

  const move = (index: number, by: number) => setQueue((list) => {
    const next = [...list]; const target = index + by;
    if (target < 0 || target >= next.length) return list;
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  });

  return (
    <MotionConfig reducedMotion="user">
      <div data-vendored className={cn("flex w-full max-w-md flex-col overflow-hidden rounded-xl border border-line bg-ink-870", className)}>
        <header className="flex h-11 items-center gap-2 border-b border-line px-3">
          <span className="text-[13px] font-medium text-fg">{title}</span>
          <span className="text-[11px] text-fg-4">{running === undefined ? "Idle" : paused ? "Paused" : "Working"}</span>
          <button type="button" onClick={() => setPaused((value) => !value)} aria-label={paused ? "Resume" : "Pause"}
            className="ring-focus ml-auto grid size-7 place-items-center rounded-md text-fg-3 transition-colors hover:bg-white/5 hover:text-fg">
            {paused ? <Play className="size-3" /> : <Pause className="size-3" />}
          </button>
        </header>

        <div className="max-h-64 flex-1 space-y-3 overflow-y-auto px-3 py-3">
          {entries.map((entry) =>
            entry.role === "user" ? (
              <p key={entry.id} className="ml-auto w-fit max-w-[85%] rounded-lg bg-white/8 px-2.5 py-1.5 text-[12.5px] text-fg">{entry.text}</p>
            ) : (
              <div key={entry.id} className="space-y-1.5">
                <ol className="space-y-1">
                  {entry.steps.slice(0, Math.max(1, entry.step)).map((step, index) => (
                    <li key={step} className="flex items-center gap-1.5 text-[12px] text-fg-3">
                      {index < entry.step - 1 || entry.status === "done" ? (
                        <Check className="size-3 shrink-0 text-success" />
                      ) : (
                        <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-violet-300 motion-reduce:animate-none" />
                      )}
                      {step}
                    </li>
                  ))}
                </ol>
                {entry.status === "done" && <p className="text-[12.5px] leading-relaxed text-fg-2">{entry.reply}</p>}
              </div>
            ),
          )}
        </div>

        <AnimatePresence initial={false}>
          {queue.length > 0 && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25, ease: EASE_OUT }} className="overflow-hidden border-t border-line px-1.5 pb-1 pt-1.5">
              <div className="flex h-6 items-center gap-2 px-1.5 text-[11px] text-fg-3">
                <span>{paused ? "Queue paused" : "Queued"}<span className="ml-1 tabular-nums">{queue.length}</span></span>
                <button type="button" onClick={() => setQueue([])} className="ml-auto rounded px-1 transition-colors hover:bg-white/5 hover:text-fg">Clear</button>
              </div>
              <ul className="space-y-0.5">
                {queue.map((message, index) => (
                  <li key={message.id} className="group/row flex h-8 items-center gap-1 rounded-lg bg-ink-900 pl-0.5 pr-1 ring-1 ring-line">
                    <button type="button" aria-label={`Move “${message.text}” up`} className={ICON} onClick={() => move(index, -1)}><ArrowUp className="size-3" /></button>
                    <span className="w-3.5 shrink-0 text-center text-[11px] tabular-nums text-fg-4">{index + 1}</span>
                    {editing === message.id ? (
                      <input
                        autoFocus
                        aria-label="Edit queued message"
                        defaultValue={message.text}
                        onBlur={() => setEditing(null)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            const text = event.currentTarget.value.trim();
                            if (text !== "") setQueue((list) => list.map((item) => (item.id === message.id ? { ...item, text } : item)));
                            setEditing(null);
                          } else if (event.key === "Escape") setEditing(null);
                        }}
                        className="h-6 min-w-0 flex-1 rounded-md bg-ink-800 px-1.5 text-[12px] text-fg outline-none"
                      />
                    ) : (
                      <p className="min-w-0 flex-1 truncate px-1.5 text-[12px] text-fg-2">{message.text}</p>
                    )}
                    <div className="flex shrink-0 items-center transition-opacity duration-150 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-within:opacity-100 [@media(hover:hover)]:group-hover/row:opacity-100">
                      <button type="button" aria-label="Edit" className={ICON} onClick={() => setEditing(message.id)}><Pencil className="size-3" /></button>
                      <button type="button" aria-label="Send now" className={ICON} onClick={() => send(message)}><ArrowUp className="size-3.5" /></button>
                      <button type="button" aria-label="Remove from queue" className={ICON} onClick={() => setQueue((list) => list.filter((item) => item.id !== message.id))}><X className="size-3.5" /></button>
                    </div>
                  </li>
                ))}
              </ul>
            </motion.div>
          )}
        </AnimatePresence>

        <form className="flex items-center gap-2 border-t border-line p-2"
          onSubmit={(event) => { event.preventDefault(); enqueue(draft); }}>
          <ListPlus aria-hidden className="size-3.5 shrink-0 text-fg-4" />
          <input
            aria-label="Queue a message"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Queue a follow-up…"
            className="h-8 min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-fg-4"
          />
          <button type="submit" aria-label="Add to queue" disabled={draft.trim() === ""}
            className="ring-focus grid size-8 place-items-center rounded-lg bg-fg text-ink-950 transition-opacity disabled:opacity-30">
            <ArrowUp className="size-3.5" />
          </button>
        </form>
      </div>
    </MotionConfig>
  );
}
