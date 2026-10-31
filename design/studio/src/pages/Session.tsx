import {
  CheckCircle2,
  CircleDashed,
  GitBranch,
  MessageSquare,
  Terminal,
} from "lucide-react";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { cn } from "../lib/cn.ts";

const LANES = [
  { name: "backend-api", state: "running" as const, provider: "codex", selected: true },
  { name: "ui-surface", state: "running" as const, provider: "claude", selected: false },
  { name: "docs-pass", state: "waiting" as const, provider: "opencode", selected: false },
];

const sidebar = (
  <>
    <SidebarSection title="Session">
      <SidebarRow label="Ship the snapshot route" detail="3" icon={<GitBranch size={13} />} selected />
    </SidebarSection>
    <SidebarSection title="Lanes">
      {LANES.map((lane) => (
        <SidebarRow
          key={lane.name}
          label={lane.name}
          detail={lane.provider}
          icon={<GitBranch size={13} />}
          selected={lane.selected}
          tone={lane.state === "running" ? "success" : "warning"}
        />
      ))}
    </SidebarSection>
    <SidebarSection title="Plan">
      <SidebarRow label="Publish a snapshot" icon={<CheckCircle2 size={13} />} />
      <SidebarRow label="Review the conflict" icon={<CircleDashed size={13} />} />
      <SidebarRow label="Apply to the target" icon={<CircleDashed size={13} />} />
    </SidebarSection>
  </>
);

const EVENT = [
  {
    time: "17:49:02",
    kind: "agent" as const,
    title: "Lane started",
    body: "codex launched in worktree Project-CodeHaven-ui at 0e705524.",
  },
  {
    time: "17:49:19",
    kind: "event" as const,
    title: "Snapshot published",
    body: "3 files changed · +188 −41 · one conflict in contracts/index.ts.",
  },
  {
    time: "17:50:41",
    kind: "human" as const,
    title: "Comment on engine.ts",
    body: "Grace Hopper: does the advisory lock cover the retry?",
  },
  {
    time: "17:51:08",
    kind: "event" as const,
    title: "Review requested",
    body: "A reviewer must accept the conflict resolution before it applies.",
  },
];

const DOT = {
  agent: "bg-violet-500/15 text-violet-300",
  event: "bg-white/6 text-fg-3",
  human: "bg-success/12 text-success",
};

export const Session = () => (
  <IdeShell
    breadcrumb={["codehaven", "acme-api", "session", "ship-the-snapshot-route"]}
    activity="agents"
    sidebar={sidebar}
    tabs={[
      { id: "lane", label: "backend-api" },
      { id: "plan", label: "Plan" },
      { id: "comments", label: "Comments" },
    ]}
    activeTab="lane"
    statusLeft="Lane running · backend-api · codex"
    statusRight={
      <>
        <span>3 events</span>
        <span>2 online</span>
      </>
    }
  >
    <div className="mx-auto w-full max-w-[900px] px-5 py-6 sm:px-7">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em] text-fg">
              backend-api
            </h1>
            <Badge tone="success">Running</Badge>
            <Badge>codex</Badge>
          </div>
          <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[11.5px] text-fg-4">
            <Terminal aria-hidden size={12} />
            ~/Project-CodeHaven-ui · 0e705524
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button size="md" variant="secondary">
            Leave lane
          </Button>
          <Button size="md">Publish snapshot</Button>
        </div>
      </header>

      <section className="mt-6 rounded-[16px] border border-line bg-ink-850">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-[13px] font-semibold text-fg">Timeline</h2>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-fg-4">
            <span className="h-[5px] w-[5px] rounded-full bg-violet-500" />
            live
          </span>
        </div>
        <ol className="divide-y divide-line/60">
          {EVENT.map((item) => (
            <li key={item.time} className="flex gap-3 px-4 py-3.5">
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[10px]",
                  DOT[item.kind],
                )}
              >
                {item.kind === "human" ? (
                  <MessageSquare size={12} />
                ) : item.kind === "agent" ? (
                  <Terminal size={12} />
                ) : (
                  <GitBranch size={12} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-[12.5px] font-medium text-fg">{item.title}</p>
                  <time className="shrink-0 font-mono text-[10.5px] text-fg-4">{item.time}</time>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-fg-3">{item.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <section className="rounded-[16px] border border-violet-500/25 bg-violet-500/[0.06] p-4">
          <h2 className="text-[13px] font-semibold text-fg">Incoming change</h2>
          <p className="mt-1.5 text-[12px] leading-relaxed text-fg-3">
            A peer published a snapshot for this lane. Nothing applies until you review it.
          </p>
          <div className="mt-3 flex gap-2">
            <Button size="md" variant="secondary">
              Review diff
            </Button>
          </div>
        </section>

        <section className="rounded-[16px] border border-line bg-ink-850 p-4">
          <h2 className="text-[13px] font-semibold text-fg">Plan</h2>
          <ul className="mt-2.5 flex flex-col gap-2 text-[12px]">
            <li className="flex items-center gap-2 text-fg-2">
              <CheckCircle2 aria-hidden size={13} className="text-success" />
              Publish a snapshot
            </li>
            <li className="flex items-center gap-2 text-fg-3">
              <CircleDashed aria-hidden size={13} className="text-fg-4" />
              Review the conflict
            </li>
            <li className="flex items-center gap-2 text-fg-4">
              <CircleDashed aria-hidden size={13} />
              Apply to the target
            </li>
          </ul>
        </section>
      </div>
    </div>
  </IdeShell>
);
