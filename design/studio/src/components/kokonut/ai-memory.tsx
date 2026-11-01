/* Vendored from kokonutui components/kokonutui/ai-memory.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/ai-memory.tsx — trimmed: the memory panel only, no chat thread. */

import { Check, Pencil, Trash2 } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useRef, useState } from "react";
import { cn } from "../../lib/cn.ts";

export interface MemoryEntry {
  readonly id: string;
  readonly text: string;
  readonly group: string;
  readonly saved?: string; // when the fact was learned, shown after the text
}

export interface AIMemoryProps {
  readonly title?: string;
  readonly initialMemories?: MemoryEntry[];
  readonly className?: string;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const DEMO_MEMORIES: MemoryEntry[] = [
  { id: "name", text: "Goes by Samantha", group: "About you", saved: "2 weeks ago" },
  { id: "diet", text: "Vegetarian, likes it spicy", group: "Food", saved: "Last week" },
  { id: "job", text: "Design engineer at Linear", group: "Work", saved: "Yesterday" },
  { id: "stack", text: "Works in TypeScript and React", group: "Work", saved: "3 days ago" },
];

type RowState = "live" | "new" | "replaced";
interface Row extends MemoryEntry { readonly state: RowState }

const ICON = "flex size-6 shrink-0 items-center justify-center rounded-md text-fg-4 transition-colors duration-100 hover:bg-white/10 hover:text-fg focus-visible:bg-white/10 focus-visible:text-fg";

interface MemoryRowProps {
  readonly row: Row;
  readonly onEdit: (text: string) => void;
  readonly onForget: () => void;
}

const MemoryRow = ({ row, onEdit, onForget }: MemoryRowProps) => {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(row.text);
  const replaced = row.state === "replaced";
  const save = () => {
    const text = value.trim();
    if (text !== "" && text !== row.text) onEdit(text);
    else setValue(row.text);
    setEditing(false);
  };
  return (
    <motion.li className="overflow-hidden" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0, transition: { duration: 0.2 } }} transition={{ duration: 0.28, ease: EASE_OUT }}>
      <div
        className={cn(
          "group/mem flex min-h-8 items-center gap-1 rounded-lg py-1 pl-2 pr-1 transition-colors duration-700",
          row.state === "new" && "bg-success/10 duration-200",
        )}
      >
        {editing ? (
          <input aria-label="Edit memory" autoFocus value={value} onBlur={save} onChange={(event) => setValue(event.target.value)}
            className="h-6 min-w-0 flex-1 rounded-md bg-ink-800 px-1.5 text-[12.5px] text-fg outline-none ring-1 ring-line-2"
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                save();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setValue(row.text);
                setEditing(false);
              }
            }} />
        ) : (
          <p className="min-w-0 flex-1 text-[12.5px] leading-snug">
            <span
              className={cn(
                "bg-[length:0%_1px] bg-[linear-gradient(currentColor,currentColor)] bg-[position:0_55%] bg-no-repeat transition-[background-size,color] duration-[400ms] ease-[cubic-bezier(0.23,1,0.32,1)]",
                replaced ? "bg-[length:100%_1px] text-fg-4" : "text-fg-2",
              )}
            >
              {row.text}
            </span>
            <span className="ml-1.5 whitespace-nowrap text-[11px] text-fg-4">
              {replaced ? "Replaced" : row.saved}
            </span>
          </p>
        )}
        {row.state === "new" && !editing && <Check aria-label="Just saved" className="size-3.5 shrink-0 text-success" />}
        {!(replaced || editing) && (
          <div className="flex shrink-0 transition-opacity duration-150 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-within:opacity-100 [@media(hover:hover)]:group-hover/mem:opacity-100">
            <button type="button" aria-label={`Edit “${row.text}”`} className={ICON} onClick={() => setEditing(true)}>
              <Pencil className="size-3" />
            </button>
            <button type="button" aria-label={`Forget “${row.text}”`} className={ICON} onClick={onForget}>
              <Trash2 className="size-3" />
            </button>
          </div>
        )}
      </div>
    </motion.li>
  );
};

const Switch = ({ on, onToggle }: { readonly on: boolean; readonly onToggle: () => void }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label="Use memory"
    className="ring-focus ml-auto flex items-center gap-2 rounded-md py-1 text-[12px] text-fg-3"
    onClick={onToggle}
  >
    {on ? "On" : "Off"}
    <span className={cn("relative h-4 w-7 rounded-full transition-colors duration-200", on ? "bg-fg" : "bg-line-2")}>
      <span
        className={cn(
          "absolute left-0.5 top-0.5 size-3 rounded-full bg-ink-950 shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
          on && "translate-x-3",
        )}
      />
    </span>
  </button>
);

export default function AIMemory({ title = "Assistant", initialMemories = DEMO_MEMORIES, className }: AIMemoryProps) {
  const [rows, setRows] = useState<Row[]>(() => initialMemories.map((entry) => ({ ...entry, state: "live" })));
  const [enabled, setEnabled] = useState(true);
  const [undo, setUndo] = useState<{ row: Row; index: number } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const groups = [...new Set(rows.map((row) => row.group))];
  const live = rows.filter((row) => row.state !== "replaced");

  const forget = (row: Row) => {
    const index = rows.findIndex((item) => item.id === row.id);
    setRows((list) => list.filter((item) => item.id !== row.id));
    setUndo({ row, index });
    if (undoTimer.current !== null) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndo(null), 5000);
  };

  const restore = () => {
    if (undo === null) return;
    setRows((list) => [...list.slice(0, undo.index), undo.row, ...list.slice(undo.index)]);
    setUndo(null);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div data-vendored className={cn("flex w-full max-w-sm flex-col overflow-hidden rounded-xl border border-line bg-ink-870", className)}>
        <header className="flex h-11 items-center gap-2 border-b border-line px-4">
          <h3 className="text-[13px] font-medium text-fg">{title}</h3>
          <span className="text-[12px] tabular-nums text-fg-4">{live.length}</span>
          <Switch on={enabled} onToggle={() => setEnabled((value) => !value)} />
        </header>

        <div className={cn("flex-1 space-y-4 px-2 py-3 transition-opacity duration-200", !enabled && "opacity-50")}>
          {groups.map((group) => (
            <div key={group}>
              <p className="px-2 pb-1 text-[11px] text-fg-4">{group}</p>
              <ul>
                <AnimatePresence initial={false}>
                  {rows
                    .filter((row) => row.group === group)
                    .map((row) => (
                      <MemoryRow key={row.id} row={row} onForget={() => forget(row)}
                        onEdit={(text) => setRows((list) => list.map((item) => (item.id === row.id ? { ...item, text, saved: "Today" } : item)))} />
                    ))}
                </AnimatePresence>
              </ul>
            </div>
          ))}
        </div>

        <div aria-live="polite" className="h-10 px-2 pb-2">
          <AnimatePresence>
            {undo !== null && (
              <motion.div className="flex h-8 items-center gap-2 rounded-lg bg-fg pl-3 pr-1 text-[12px] text-ink-950"
                initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4, transition: { duration: 0.15 } }} transition={{ duration: 0.2, ease: EASE_OUT }}>
                <span className="min-w-0 flex-1 truncate">Forgot “{undo.row.text}”</span>
                <button type="button" onClick={restore}
                  className="ring-focus h-6 shrink-0 rounded-md px-2 font-medium transition-colors duration-100 hover:bg-ink-950/10">
                  Undo
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
