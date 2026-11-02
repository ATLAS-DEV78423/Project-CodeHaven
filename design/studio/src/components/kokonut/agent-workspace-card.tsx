import type { ReactNode } from "react";
import { Check, Circle, Code2, FileCode2, FolderOpen, Globe2, Monitor, TerminalSquare } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import { Badge } from "../../ui/Badge.tsx";

export type AgentId = "alex" | "sarah";
export type ToolId = "browser" | "files" | "terminal";

export interface AgentTask {
  readonly id: string;
  readonly label: string;
  readonly done: boolean;
}

export interface AgentFile {
  readonly path: string;
  readonly change: "added" | "modified" | "review";
}

export interface AgentWorkspaceCardProps {
  readonly id: AgentId;
  readonly name: string;
  readonly agent: string;
  readonly initials: string;
  readonly tasks: readonly AgentTask[];
  readonly files: readonly AgentFile[];
  readonly activity: string;
  readonly activityDetail: string;
  readonly browserUrl: string;
  readonly diff: { readonly additions: number; readonly deletions: number };
  readonly activeTool: ToolId;
  readonly onTaskToggle: (taskId: string) => void;
  readonly onToolSelect: (tool: ToolId) => void;
}

const TOOL_OPTIONS: ReadonlyArray<{ id: ToolId; label: string; icon: ReactNode }> = [
  { id: "browser", label: "Browser", icon: <Globe2 aria-hidden size={13} /> },
  { id: "files", label: "Files", icon: <FolderOpen aria-hidden size={13} /> },
  { id: "terminal", label: "Terminal", icon: <TerminalSquare aria-hidden size={13} /> },
];

const FILE_TONE: Record<AgentFile["change"], string> = {
  added: "text-success",
  modified: "text-violet-300",
  review: "text-warning",
};

export const AgentWorkspaceCard = ({
  id,
  name,
  agent,
  initials,
  tasks,
  files,
  activity,
  activityDetail,
  browserUrl,
  diff,
  activeTool,
  onTaskToggle,
  onToolSelect,
}: AgentWorkspaceCardProps) => (
  <article className="agent-workspace-card relative rounded-[18px] border border-line-2 bg-ink-850/95 p-3.5 shadow-[0_18px_55px_rgba(0,0,0,0.34)] backdrop-blur sm:p-4">
    <header className="flex items-center gap-3 border-b border-line pb-3">
      <div className={cn("grid size-9 shrink-0 place-items-center rounded-[10px] bg-violet-500/15 text-[12px] font-semibold text-violet-300", id === "sarah" && "bg-success/12 text-success")}>
        {initials}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h2 className="truncate text-[13px] font-semibold text-fg">{name}</h2>
          <span aria-hidden className="size-1.5 rounded-full bg-success" />
          <span className="text-[10px] text-success">Online</span>
        </div>
        <p className="mt-0.5 truncate font-mono text-[10.5px] text-fg-4">{agent} · local lane</p>
      </div>
      <Badge tone="violet">Live</Badge>
    </header>

    <div className="mt-3 grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="rounded-[12px] border border-line bg-ink-900/80 p-3" aria-labelledby={`${id}-tasks`}>
        <div className="flex items-center justify-between gap-2">
          <h3 id={`${id}-tasks`} className="flex items-center gap-1.5 text-[11px] font-semibold text-fg-2">
            <Check aria-hidden size={13} className="text-success" /> Task checklist
          </h3>
          <span className="font-mono text-[10px] text-fg-4">{tasks.filter((task) => task.done).length}/{tasks.length}</span>
        </div>
        <ul className="mt-2 space-y-1.5">
          {tasks.map((task) => (
            <li key={task.id}>
              <button
                type="button"
                aria-label={`${task.done ? "Reopen" : "Complete"} task: ${task.label}`}
                aria-pressed={task.done}
                onClick={() => onTaskToggle(task.id)}
                className="ring-focus flex w-full items-start gap-2 rounded-[6px] text-left text-[11px] leading-snug text-fg-3 hover:text-fg-2"
              >
                {task.done ? <Check aria-hidden size={13} className="mt-px shrink-0 text-success" /> : <Circle aria-hidden size={13} className="mt-px shrink-0 text-fg-4" />}
                <span className={cn(task.done && "text-fg-4 line-through")}>{task.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-[12px] border border-line bg-ink-900/80 p-3" aria-labelledby={`${id}-browser`}>
        <div className="flex items-center justify-between gap-2">
          <h3 id={`${id}-browser`} className="flex items-center gap-1.5 text-[11px] font-semibold text-fg-2">
            <Globe2 aria-hidden size={13} className="text-fg-3" /> Browser integration
          </h3>
          <span className="text-[10px] text-success">Connected</span>
        </div>
        <div className="mt-2 overflow-hidden rounded-[8px] border border-line bg-ink-950">
          <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
            <span className="size-1.5 rounded-full bg-danger/70" />
            <span className="size-1.5 rounded-full bg-warning/70" />
            <span className="size-1.5 rounded-full bg-success/70" />
            <span className="ml-1 truncate font-mono text-[9px] text-fg-4">{browserUrl}</span>
          </div>
          <div className="grid h-[57px] place-items-center bg-gradient-to-br from-ink-800 to-ink-950">
            <div className="flex items-center gap-2 text-[10px] text-fg-3"><Monitor aria-hidden size={14} /> Preview synced to {name}</div>
          </div>
        </div>
      </section>

      <section className="rounded-[12px] border border-line bg-ink-900/80 p-3" aria-labelledby={`${id}-diff`}>
        <div className="flex items-center justify-between gap-2">
          <h3 id={`${id}-diff`} className="flex items-center gap-1.5 text-[11px] font-semibold text-fg-2"><Code2 aria-hidden size={13} className="text-fg-3" /> File / code activity</h3>
          <span className="font-mono text-[10px] text-fg-4"><span className="text-success">+{diff.additions}</span> <span className="text-danger">−{diff.deletions}</span></span>
        </div>
        <div className="mt-2 overflow-hidden rounded-[8px] border border-line bg-ink-950 font-mono text-[9px] leading-relaxed">
          <div className="border-l-2 border-success bg-success/10 px-2 py-0.5 text-success">+  const sharedState = await memory.read()</div>
          <div className="border-l-2 border-success bg-success/10 px-2 py-0.5 text-success">+  return sync(sharedState)</div>
          <div className="border-l-2 border-danger bg-danger/10 px-2 py-0.5 text-danger">−  return localState</div>
          <div className="px-2 py-0.5 text-fg-4">  await publish(snapshot)</div>
        </div>
      </section>

      <section className="rounded-[12px] border border-line bg-ink-900/80 p-3" aria-labelledby={`${id}-files`}>
        <div className="flex items-center justify-between gap-2">
          <h3 id={`${id}-files`} className="flex items-center gap-1.5 text-[11px] font-semibold text-fg-2"><FileCode2 aria-hidden size={13} className="text-fg-3" /> Files touched</h3>
          <span className="text-[10px] text-fg-4">{files.length} files</span>
        </div>
        <ul className="mt-2 space-y-1.5">
          {files.map((file) => (
            <li key={file.path}>
              <button type="button" onClick={() => onToolSelect("files")} className="ring-focus flex w-full items-center gap-2 rounded-[5px] text-left font-mono text-[10px] text-fg-3 hover:text-fg-2">
                <FileCode2 aria-hidden size={12} className={FILE_TONE[file.change]} />
                <span className="min-w-0 flex-1 truncate">{file.path}</span>
                <span className="shrink-0 text-[9px] text-fg-4">{file.change}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>

    <div className="mt-2.5 rounded-[12px] border border-violet-500/25 bg-violet-500/[0.06] p-3">
      <div className="flex items-start gap-2">
        <span className="mt-1 size-1.5 shrink-0 animate-pulse rounded-full bg-violet-500" />
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-violet-300">What we are doing</p>
          <p className="mt-1 text-[12px] font-medium text-fg">{activity}</p>
          <p className="mt-0.5 truncate font-mono text-[10px] text-fg-4">{activityDetail}</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 border-t border-violet-500/15 pt-2">
        {TOOL_OPTIONS.map((tool) => (
          <button
            key={tool.id}
            type="button"
            aria-label={`${name}: use ${tool.label}`}
            aria-pressed={activeTool === tool.id}
            onClick={() => onToolSelect(tool.id)}
            className={cn(
              "ring-focus inline-flex items-center gap-1.5 rounded-[7px] border px-2 py-1 text-[10px] transition-colors",
              activeTool === tool.id ? "border-violet-500/60 bg-violet-500/15 text-violet-300" : "border-line text-fg-4 hover:border-line-2 hover:text-fg-2",
            )}
          >
            {tool.icon}{tool.label}
          </button>
        ))}
      </div>
    </div>
  </article>
);
