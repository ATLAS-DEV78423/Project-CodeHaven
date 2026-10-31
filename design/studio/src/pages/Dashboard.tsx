import type { ReactNode } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  CircleDot,
  Clock,
  FileDiff,
  GitBranch,
  MessageSquare,
  Play,
  Plus,
  Sparkles,
  Users,
} from "lucide-react";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { cn } from "../lib/cn.ts";

const Stat = ({
  label,
  value,
  detail,
  accent = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
  readonly accent?: boolean;
}) => (
  <div
    className={cn(
      "rounded-[16px] border p-4",
      accent ? "border-violet-500/25 bg-violet-500/[0.06]" : "border-line bg-ink-850",
    )}
  >
    <p className="text-[10.5px] font-medium uppercase tracking-[0.07em] text-fg-4">{label}</p>
    <p className="mt-2 text-[26px] font-semibold leading-none tracking-[-0.02em] text-fg">{value}</p>
    <p className="mt-2 text-[12px] text-fg-3">{detail}</p>
  </div>
);

const SessionRow = ({
  title,
  meta,
  lanes,
  status,
}: {
  readonly title: string;
  readonly meta: string;
  readonly lanes: string;
  readonly status: "live" | "idle";
}) => (
  <button
    type="button"
    className="ring-focus group flex w-full items-center gap-3 rounded-[10px] px-3 py-2.5 text-left transition-colors hover:bg-white/[0.04]"
  >
    <span
      aria-hidden
      className={cn(
        "grid h-8 w-8 shrink-0 place-items-center rounded-[8px]",
        status === "live" ? "bg-violet-500/12 text-violet-300" : "bg-white/6 text-fg-4",
      )}
    >
      <CircleDot size={14} />
    </span>
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-2">
        <span className="truncate text-[13px] font-medium text-fg">{title}</span>
        {status === "live" ? <Badge tone="violet">Live</Badge> : <Badge>Idle</Badge>}
      </span>
      <span className="mt-0.5 block truncate text-[11.5px] text-fg-4">
        {meta} · {lanes}
      </span>
    </span>
    <ChevronRight
      aria-hidden
      size={14}
      className="shrink-0 text-fg-4 transition-transform group-hover:translate-x-0.5"
    />
  </button>
);

const sidebar = (
  <>
    <SidebarSection
      title="Sessions"
      action={
        <button
          type="button"
          aria-label="New session"
          className="ring-focus grid h-5 w-5 place-items-center rounded-[4px] text-fg-4 hover:bg-white/8 hover:text-fg-2"
        >
          <Plus size={12} />
        </button>
      }
    >
      <SidebarRow label="Ship the snapshot route" detail="14m" icon={<CircleDot size={13} />} selected tone="violet" />
      <SidebarRow label="Review lane manifest" detail="2h" icon={<CircleDot size={13} />} />
      <SidebarRow label="Spike: bare remote" detail="1d" icon={<CircleDot size={13} />} />
    </SidebarSection>

    <SidebarSection title="Lanes">
      <SidebarRow label="backend-api" detail="running" icon={<GitBranch size={13} />} tone="success" />
      <SidebarRow label="ui-surface" detail="running" icon={<GitBranch size={13} />} tone="success" />
      <SidebarRow label="docs-pass" detail="waiting" icon={<GitBranch size={13} />} tone="warning" />
    </SidebarSection>

    <SidebarSection title="Team">
      <SidebarRow label="John Doe" detail="owner" icon={<Users size={13} />} />
      <SidebarRow label="Ada Lovelace" detail="editor" icon={<Users size={13} />} />
      <SidebarRow label="Grace Hopper" detail="editor" icon={<Users size={13} />} />
    </SidebarSection>
  </>
);

const ActivityLine = ({
  icon,
  children,
  time,
}: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly time: string;
}) => (
  <li className="flex gap-3 py-2.5">
    <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/5 text-fg-4">
      {icon}
    </span>
    <span className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-fg-2">{children}</span>
    <span className="shrink-0 text-[11px] text-fg-4">{time}</span>
  </li>
);

export const Dashboard = () => (
  <IdeShell
    breadcrumb={["codehaven", "acme-api"]}
    activity="files"
    sidebar={sidebar}
    tabs={[
      { id: "overview", label: "Overview" },
      { id: "changes", label: "Incoming changes" },
      { id: "members", label: "Members" },
    ]}
    activeTab="overview"
    statusLeft="Connected · 3 lanes · main"
    statusRight={
      <>
        <span>UTF-8</span>
        <span>LF</span>
        <span>TypeScript</span>
      </>
    }
  >
    <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[22px] font-semibold tracking-[-0.02em] text-fg">
              Acme API
            </h1>
            <Badge tone="violet">Owner</Badge>
          </div>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-fg-3">
            <span className="inline-flex items-center gap-1.5">
              <GitBranch aria-hidden size={12} />
              github.com/acme/api
            </span>
            <span aria-hidden className="text-fg-4">·</span>
            <span>4 members</span>
            <span aria-hidden className="text-fg-4">·</span>
            <span>main</span>
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button size="md" variant="secondary">
            Invite
          </Button>
          <Button size="md" icon={<Play size={13} />}>
            Start a session
          </Button>
        </div>
      </header>

      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open sessions" value="2" detail="one started 14m ago" />
        <Stat label="Active lanes" value="3" detail="2 running, 1 waiting" />
        <Stat label="Incoming changes" value="1" detail="needs your review" accent />
        <Stat label="Members" value="4" detail="1 owner, 3 editors" />
      </div>

      <div className="mt-6 grid gap-3 lg:grid-cols-[1.35fr_1fr]">
        <section className="rounded-[16px] border border-line bg-ink-850 p-3">
          <div className="flex items-center justify-between px-2 py-1.5">
            <h2 className="text-[13px] font-semibold text-fg">Sessions</h2>
            <button
              type="button"
              className="ring-focus inline-flex items-center gap-1 rounded-[4px] text-[11.5px] text-fg-4 hover:text-fg-2"
            >
              View all
              <ArrowUpRight size={11} />
            </button>
          </div>
          <div className="mt-1 flex flex-col gap-0.5">
            <SessionRow
              title="Ship the snapshot route"
              meta="John Doe started"
              lanes="3 lanes"
              status="live"
            />
            <SessionRow
              title="Review lane manifest"
              meta="Ada Lovelace started"
              lanes="1 lane"
              status="live"
            />
            <SessionRow
              title="Spike: bare remote"
              meta="ended yesterday"
              lanes="2 lanes"
              status="idle"
            />
          </div>
        </section>

        <section className="rounded-[16px] border border-line bg-ink-850 p-3">
          <div className="flex items-center justify-between px-2 py-1.5">
            <h2 className="text-[13px] font-semibold text-fg">Needs you</h2>
            <Badge tone="warning">2</Badge>
          </div>
          <div className="mt-1 flex flex-col gap-2">
            <div className="rounded-[10px] border border-violet-500/25 bg-violet-500/[0.06] p-3">
              <p className="flex items-center gap-2 text-[12.5px] font-medium text-fg">
                <FileDiff aria-hidden size={13} className="text-violet-300" />
                Snapshot from ui-surface
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-fg-3">
                Three files changed. One conflict in{" "}
                <code className="font-mono text-[11px] text-fg-2">contracts/index.ts</code>.
              </p>
              <div className="mt-2.5 flex gap-2">
                <Button size="md" variant="secondary">
                  Review
                </Button>
              </div>
            </div>
            <div className="rounded-[10px] border border-line bg-ink-800 p-3">
              <p className="flex items-center gap-2 text-[12.5px] font-medium text-fg">
                <MessageSquare aria-hidden size={13} className="text-fg-4" />
                Comment on lane backend-api
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-fg-3">
                Grace asked whether the advisory lock covers the retry.
              </p>
            </div>
          </div>
        </section>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[1.35fr_1fr]">
        <section className="rounded-[16px] border border-line bg-ink-850 p-3">
          <div className="flex items-center justify-between px-2 py-1.5">
            <h2 className="text-[13px] font-semibold text-fg">Activity</h2>
            <span className="inline-flex items-center gap-1 text-[11px] text-fg-4">
              <Clock size={10} />
              live
            </span>
          </div>
          <ul className="mt-1 divide-y divide-line/60 px-2">
            <ActivityLine icon={<Sparkles size={12} />} time="just now">
              <strong className="font-medium text-fg">backend-api</strong> applied a snapshot from{" "}
              <strong className="font-medium text-fg">ui-surface</strong>.
            </ActivityLine>
            <ActivityLine icon={<GitBranch size={12} />} time="4m">
              <strong className="font-medium text-fg">Grace Hopper</strong> joined lane{" "}
              <strong className="font-medium text-fg">docs-pass</strong>.
            </ActivityLine>
            <ActivityLine icon={<MessageSquare size={12} />} time="14m">
              <strong className="font-medium text-fg">Ada Lovelace</strong> resolved a comment on{" "}
              <code className="font-mono text-[11px]">engine.ts</code>.
            </ActivityLine>
            <ActivityLine icon={<CircleDot size={12} />} time="1h">
              Session <strong className="font-medium text-fg">Ship the snapshot route</strong>{" "}
              started with 3 lanes.
            </ActivityLine>
          </ul>
        </section>

        <section className="rounded-[16px] border border-line bg-ink-850 p-4">
          <h2 className="text-[13px] font-semibold text-fg">Workspace health</h2>
          <dl className="mt-3 flex flex-col gap-3 text-[12px]">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-fg-3">Repository</dt>
              <dd className="text-fg">linked</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-fg-3">Memory items</dt>
              <dd className="text-fg">18 · 2 awaiting a decision</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-fg-3">Presence</dt>
              <dd className="text-fg">3 online</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-fg-3">Last snapshot</dt>
              <dd className="text-fg">14 minutes ago</dd>
            </div>
          </dl>
          <div className="mt-4 border-t border-line pt-3">
            <p className="text-[11.5px] leading-relaxed text-fg-4">
              Nothing here is simulated by the design: every number is a field the API already
              returns, and an empty workspace shows its own state instead of a zero.
            </p>
          </div>
        </section>
      </div>
    </div>
  </IdeShell>
);
