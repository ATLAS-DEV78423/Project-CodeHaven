/* Vendored from kokonutui components/kokonutui/ai-diff-review.tsx. MIT.
 * source: kokonut-labs/kokonutui/components/kokonutui/ai-diff-review.tsx — trimmed: no streaming demo, hunks show at once. */

import { Check, ChevronRight, Undo2, X } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useId, useState } from "react";
import { cn } from "../../lib/cn.ts";

export interface DiffLine {
  readonly type: "add" | "remove" | "context";
  readonly text: string;
}

export interface DiffHunk {
  /** First line number of the hunk in the new file. */
  readonly start: number;
  readonly lines: DiffLine[];
}

export type FileDecision = "pending" | "accepted" | "rejected";

export interface FileChange {
  readonly path: string;
  readonly hunks: DiffHunk[];
  /** True for a file the agent created. */
  readonly created?: boolean;
}

export interface AIDiffReviewProps {
  readonly files?: FileChange[];
  /** Called when a file is accepted, rejected or put back to pending. */
  readonly onDecision?: (path: string, decision: FileDecision) => void;
  readonly className?: string;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const LINE_STYLES: Record<DiffLine["type"], string> = {
  add: "bg-success/10 text-success",
  remove: "bg-danger/10 text-danger",
  context: "text-fg-3",
};
const LINE_SIGNS: Record<DiffLine["type"], string> = { add: "+", remove: "−", context: " " };

const DEMO_FILES: FileChange[] = [
  {
    path: "lib/validate.ts",
    created: true,
    hunks: [{ start: 1, lines: [
      { type: "add", text: "const POSTCODE = /^[A-Z]{1,2}\\d[A-Z\\d]? ?\\d[A-Z]{2}$/i;" },
      { type: "add", text: "" },
      { type: "add", text: "export function isPostcode(value: string) {" },
      { type: "add", text: "  return POSTCODE.test(value.trim());" },
      { type: "add", text: "}" },
    ] }],
  },
  {
    path: "app/settings/page.tsx",
    hunks: [{ start: 42, lines: [
      { type: "context", text: "  const [saving, setSaving] = useState(false);" },
      { type: "remove", text: "  const submit = () => save(values);" },
      { type: "add", text: "  const submit = async () => {" },
      { type: "add", text: "    setSaving(true);" },
      { type: "add", text: "    await save(values);" },
      { type: "add", text: "    setSaving(false);" },
      { type: "add", text: "  };" },
    ] }],
  },
];

const countLines = (hunks: readonly DiffHunk[]): { added: number; removed: number } =>
  hunks.reduce((totals, hunk) => ({
    added: totals.added + hunk.lines.filter((line) => line.type === "add").length,
    removed: totals.removed + hunk.lines.filter((line) => line.type === "remove").length,
  }), { added: 0, removed: 0 });

const Hunk = ({ hunk }: { readonly hunk: DiffHunk }) => {
  let number = hunk.start;
  return (
    <div className="py-1">
      {hunk.lines.map((line, index) => {
        const lineNumber = line.type === "remove" ? null : number;
        if (line.type !== "remove") number += 1;
        return (
          <motion.div key={index} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: EASE_OUT }} className={cn("flex font-mono text-xs leading-5", LINE_STYLES[line.type])}>
            <span className="w-9 shrink-0 select-none pr-2 text-right tabular-nums text-fg-4">{lineNumber}</span>
            <span className="w-4 shrink-0 select-none text-center opacity-60">{LINE_SIGNS[line.type]}</span>
            <span className="whitespace-pre pr-3">{line.text || " "}</span>
          </motion.div>
        );
      })}
    </div>
  );
};

interface FileRowProps {
  readonly file: FileChange;
  readonly decision: FileDecision;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onDecide: (decision: FileDecision) => void;
}

const FileRow = ({ file, decision, open, onToggle, onDecide }: FileRowProps) => {
  const diffId = useId();
  const { added, removed } = countLines(file.hunks);
  const slash = file.path.lastIndexOf("/");
  const isOpen = open && decision === "pending";

  return (
    <li className="overflow-hidden border-t border-line first:border-t-0">
      <div className="flex h-10 items-center gap-2 pl-1 pr-1.5">
        <button type="button" aria-controls={diffId} aria-expanded={isOpen} disabled={decision !== "pending"} onClick={onToggle}
          className="ring-focus flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left disabled:cursor-default">
          <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-fg-4 transition-[rotate,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]", isOpen && "rotate-90", decision !== "pending" && "opacity-0")} />
          <span className={cn("min-w-0 truncate font-mono text-[13px]", decision === "rejected" && "text-fg-4 line-through decoration-line-2")}>
            <span className="text-fg-4">{file.path.slice(0, slash + 1)}</span>
            <span className={cn(decision !== "rejected" && "text-fg")}>{file.path.slice(slash + 1)}</span>
          </span>
          {file.created === true && <span className="shrink-0 rounded-full bg-violet-500/15 px-1.5 text-[10px] text-violet-300">new</span>}
        </button>
        <span className="shrink-0 font-mono text-[11px] tabular-nums"><span className="text-success">+{added}</span> <span className="text-danger">−{removed}</span></span>
        {decision === "pending" ? (
          <span className="flex shrink-0 items-center gap-1">
            <button type="button" aria-label={`Reject ${file.path}`} onClick={() => onDecide("rejected")}
              className="ring-focus grid size-7 place-items-center rounded-md text-fg-3 transition-colors hover:bg-white/5 hover:text-danger"><X className="size-3.5" /></button>
            <button type="button" aria-label={`Accept ${file.path}`} onClick={() => onDecide("accepted")}
              className="ring-focus grid size-7 place-items-center rounded-md bg-fg text-ink-950 transition-colors hover:bg-fg-2"><Check className="size-3.5" /></button>
          </span>
        ) : (
          <span className="flex shrink-0 items-center gap-1.5">
            <span className={cn("text-[11px]", decision === "accepted" ? "text-success" : "text-fg-4")}>{decision === "accepted" ? "Kept" : "Rejected"}</span>
            <button type="button" aria-label={`Undo ${file.path}`} onClick={() => onDecide("pending")}
              className="ring-focus grid size-7 place-items-center rounded-md text-fg-3 transition-colors hover:bg-white/5 hover:text-fg"><Undo2 className="size-3.5" /></button>
          </span>
        )}
      </div>
      {isOpen && (
        <div id={diffId} className="border-t border-line bg-ink-900/60 px-2">{file.hunks.map((hunk) => <Hunk key={hunk.start} hunk={hunk} />)}</div>
      )}
    </li>
  );
};

export default function AIDiffReview({ files = DEMO_FILES, onDecision, className }: AIDiffReviewProps) {
  const [decisions, setDecisions] = useState<Record<string, FileDecision>>({});
  const [opened, setOpened] = useState<Record<string, boolean>>({ [files[0]?.path ?? ""]: true });
  const decisionOf = (path: string): FileDecision => decisions[path] ?? "pending";
  const decide = (path: string, decision: FileDecision) => {
    setDecisions((current) => ({ ...current, [path]: decision }));
    onDecision?.(path, decision);
  };
  const totals = files.reduce((sum, file) => {
    const counts = countLines(file.hunks);
    return { added: sum.added + counts.added, removed: sum.removed + counts.removed };
  }, { added: 0, removed: 0 });
  const pending = files.filter((file) => decisionOf(file.path) === "pending");
  const accepted = files.filter((file) => decisionOf(file.path) === "accepted").length;
  const allDecided = files.length > 0 && pending.length === 0;

  return (
    <MotionConfig reducedMotion="user">
      <div data-vendored className={cn("w-full max-w-lg", className)}>
        <div className="rounded-2xl bg-white/5 p-1.5">
          <div className="flex h-9 items-center gap-2 px-2.5">
            <span className="text-sm font-medium text-fg">{allDecided ? `${accepted} of ${files.length} kept` : `${files.length} ${files.length === 1 ? "file" : "files"} changed`}</span>
            <span className="font-mono text-[11px] tabular-nums"><span className="text-success">+{totals.added}</span> <span className="text-danger">−{totals.removed}</span></span>
            <div className="ml-auto flex items-center gap-1">
              {allDecided ? (
                <button type="button" onClick={() => setDecisions({})} className="ring-focus h-7 rounded-md px-2 text-xs text-fg-3 transition-colors hover:text-fg">Reset</button>
              ) : (
                <>
                  <button type="button" onClick={() => pending.forEach((file) => decide(file.path, "rejected"))}
                    className="ring-focus h-7 rounded-md px-2 text-xs text-fg-2 transition-colors hover:bg-white/10 hover:text-fg">Reject all</button>
                  <button type="button" onClick={() => pending.forEach((file) => decide(file.path, "accepted"))}
                    className="ring-focus h-7 rounded-md bg-fg px-2.5 text-xs font-medium text-ink-950 transition-colors hover:bg-fg-2">Accept all</button>
                </>
              )}
            </div>
          </div>
          <ul className="rounded-xl border border-line bg-ink-870">
            <AnimatePresence initial={false}>
              {files.map((file) => (
                <FileRow
                  key={file.path}
                  file={file}
                  decision={decisionOf(file.path)}
                  open={opened[file.path] ?? false}
                  onToggle={() => setOpened((current) => ({ ...current, [file.path]: !(current[file.path] ?? false) }))}
                  onDecide={(decision) => decide(file.path, decision)}
                />
              ))}
            </AnimatePresence>
          </ul>
        </div>
      </div>
    </MotionConfig>
  );
}
