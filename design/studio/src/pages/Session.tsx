import { CheckCircle2, CircleDashed, GitBranch, ShieldCheck, Terminal } from "lucide-react";
import AiAgentLanes, { type AgentLane, type AgentStep, type ToolKind } from "../components/kokonut/ai-agent-lanes.tsx";
import AiModelSelector, { type ModelOption } from "../components/kokonut/ai-model-selector.tsx";
import AiToolApproval, { type ToolCall } from "../components/kokonut/ai-tool-approval.tsx";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";

/** The four values `codehaven.provider` can hold. `generic` has no adapter behind it, so it is listed and not offered. */
const PROVIDERS = ["opencode", "codex", "claude-code", "generic"] as const;
type Provider = (typeof PROVIDERS)[number];
const PROVIDER_NOTE: Record<Provider, string> = {
  opencode: "The default. OpenCode runs the lane.",
  codex: "Codex runs the lane.",
  "claude-code": "Claude Code runs the lane.",
  generic: "No adapter runs this id — a lane that declares it never starts.",
};
const NO_EFFORT = { id: "default", label: "Default", hint: "The provider's own default. This surface passes no effort flag." };
const PROVIDER_MODELS: ModelOption[] = PROVIDERS.map((id) => ({
  id, name: id, description: PROVIDER_NOTE[id], efforts: [NO_EFFORT], defaultEffort: NO_EFFORT.id,
  // Selecting `generic` would set a provider no adapter can start. Shown, disabled, explained.
  disabled: id === "generic",
}));

type EventKind = "agent" | "event" | "human";
interface LaneEvent { readonly at: number; readonly kind: EventKind; readonly title: string; readonly body: string }
interface Lane {
  readonly id: string; readonly name: string; readonly provider: Provider; readonly state: "running" | "waiting";
  readonly worktree: string; readonly commit: string; readonly events: readonly LaneEvent[];
}

// A non-empty tuple, not an array: `lead` below indexes [0] and the lane header renders it
// unconditionally, so "there is always at least one lane" is part of the type rather than a hope.
const LANES: readonly [Lane, ...Lane[]] = [
  {
    id: "backend-api", name: "backend-api", provider: "codex", state: "running",
    worktree: "~/Project-CodeHaven-ui/backend-api", commit: "0e705524",
    events: [
      { at: 0, kind: "agent", title: "Lane started", body: "codex launched in the worktree." },
      { at: 3, kind: "event", title: "Snapshot published", body: "3 files changed · +188 −41 · one conflict in contracts/index.ts." },
      { at: 6, kind: "human", title: "Comment on engine.ts", body: "Grace Hopper: does the advisory lock cover the retry?" },
      { at: 9, kind: "event", title: "Review requested", body: "A reviewer must accept the conflict resolution before it applies." },
      { at: 12, kind: "agent", title: "Ready for review", body: "The snapshot waits behind the gate." },
    ],
  },
  {
    id: "ui-surface", name: "ui-surface", provider: "claude-code", state: "running",
    worktree: "~/Project-CodeHaven-ui/ui-surface", commit: "299fbaaf",
    events: [
      { at: 1, kind: "agent", title: "Lane started", body: "claude-code launched in the worktree." },
      { at: 4, kind: "event", title: "Two surfaces touched", body: "Session.tsx and Dashboard.tsx." },
      { at: 8, kind: "agent", title: "Committed", body: "299fbaaf on ui/surface." },
    ],
  },
  {
    id: "docs-pass", name: "docs-pass", provider: "opencode", state: "waiting",
    worktree: "~/Project-CodeHaven-ui/docs-pass", commit: "no commit yet", events: [],
  },
];

const TOOL: Record<EventKind, ToolKind> = { agent: "write", event: "think", human: "read" };

/** Our events become steps measured in seconds from the run's start. */
const toAgentLane = (lane: Lane): AgentLane => {
  const steps: AgentStep[] = lane.events.map((event, index) => ({
    tool: TOOL[event.kind], label: event.title, start: event.at,
    end: lane.events[index + 1]?.at ?? event.at + 3,
    result: index === lane.events.length - 1 ? `${lane.worktree} · ${lane.commit}` : event.body,
  }));
  return {
    id: lane.id, name: lane.name, steps,
    summary: lane.state === "waiting" ? "not started — waiting for a slot" : "3 files changed · one conflict in contracts/index.ts",
  };
};

const LAUNCH: ToolCall = {
  id: "launch-backend-api",
  tool: "launch",
  title: "Start the lane",
  input: ["executable  codex", "argv", "  exec", "  --full-auto", "  --cd ~/Project-CodeHaven-ui/backend-api", "cwd         ~/Project-CodeHaven-ui/backend-api"].join("\n"),
  reason: "Nothing has run yet. Allowing starts this exact command once; denying leaves the worktree untouched.",
  state: "approval-requested",
};

const sidebar = (
  <>
    <SidebarSection title="Session">
      <SidebarRow label="Ship the snapshot route" detail="3" icon={<GitBranch size={13} />} selected />
    </SidebarSection>
    <SidebarSection title="Lanes">
      {LANES.map((lane) => (
        <SidebarRow
          key={lane.id} label={lane.name} detail={lane.provider} icon={<GitBranch size={13} />}
          selected={lane.id === "backend-api"} tone={lane.state === "running" ? "success" : "warning"}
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

export const Session = () => {
  const lead = LANES[0];
  return (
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
      statusLeft={`Lane running · ${lead.name} · ${lead.provider}`}
      statusRight={<><span>3 lanes</span><span>2 online</span></>}
    >
      <div className="mx-auto w-full max-w-[980px] px-5 py-6 sm:px-7">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em] text-fg">{lead.name}</h1>
              <Badge tone="success">Running</Badge>
            </div>
            <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[11.5px] text-fg-4">
              <Terminal aria-hidden size={12} />
              {lead.worktree} · {lead.commit}
            </p>
          </div>
          <div className="shrink-0">
            <p className="mb-1 text-right text-[10.5px] uppercase tracking-[0.06em] text-fg-4">codehaven.provider</p>
            <AiModelSelector models={PROVIDER_MODELS} defaultValue={{ model: "codex", effort: NO_EFFORT.id }} />
            <p className="mt-1 text-right font-mono text-[10.5px] text-fg-4">
              {PROVIDER_MODELS.map((model) => model.id).join(" · ")}
            </p>
          </div>
        </header>

        <div className="mt-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_330px]">
          <section className="rounded-[16px] border border-line bg-ink-850">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="text-[13px] font-semibold text-fg">Lanes</h2>
              <span className="text-[11px] text-fg-4">2 running, 1 waiting</span>
            </div>
            <div className="p-4">
              <AiAgentLanes
                task="Ship the snapshot route"
                lanes={LANES.map(toAgentLane)}
                answer="The snapshot is published and waiting: read the diff before anything reaches the target."
              />
            </div>
            <ul className="divide-y divide-line/60 border-t border-line">
              {LANES.map((lane) => (
                <li key={lane.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
                  <span className="min-w-0 truncate text-[12.5px] font-medium text-fg">{lane.name}</span>
                  <span className="font-mono text-[11px] text-fg-3">{lane.provider}</span>
                  <span className={lane.state === "running" ? "text-[11px] text-success" : "text-[11px] text-warning"}>
                    {lane.state === "running" ? "Running" : "waiting"}
                  </span>
                  <span className="ml-auto truncate font-mono text-[10.5px] text-fg-4">
                    {lane.worktree} · {lane.commit}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <div className="flex flex-col gap-3">
            <section role="dialog" aria-modal="true" aria-labelledby="launch-gate"
              className="rounded-[16px] border border-line bg-ink-850 p-4">
              <h2 id="launch-gate" className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                <ShieldCheck aria-hidden size={14} className="text-fg-4" />
                Approve the launch
              </h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-fg-3">
                Two answers only — approve this command, or cancel it. The bridge asks once per launch and
                remembers nothing, so there is no always-allow.
              </p>
              <div className="mt-3">
                <AiToolApproval calls={[LAUNCH]} showAlwaysAllow={false} />
              </div>
            </section>

            <section className="rounded-[16px] border border-violet-500/25 bg-violet-500/[0.06] p-4">
              <h2 className="text-[13px] font-semibold text-fg">Incoming change</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-fg-3">
                A peer published a snapshot for this lane. Nothing reaches the target until a reviewer
                reads the diff.
              </p>
              <div className="mt-3">
                <Button size="md" variant="secondary">Review diff</Button>
              </div>
            </section>
          </div>
        </div>
      </div>
    </IdeShell>
  );
};
