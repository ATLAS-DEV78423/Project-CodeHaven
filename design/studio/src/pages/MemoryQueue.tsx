import { useState } from "react";
import { Brain, FileWarning, ShieldAlert } from "lucide-react";
import AiContextMeter from "../components/kokonut/ai-context-meter.tsx";
import AiMemory, { type MemoryEntry } from "../components/kokonut/ai-memory.tsx";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { cn } from "../lib/cn.ts";
import { navigate } from "../lib/router.ts";
import { slashBreak } from "../lib/slash-break.tsx";

interface Proposal {
  readonly id: string; readonly statement: string; readonly scope: string; readonly kind: string;
  readonly confidence: string;
  /** The anchor is the row's tooltip: the path is visible, the evidence is not. */
  readonly anchor: { readonly label: string; readonly quote: string };
}

const PROPOSALS: readonly Proposal[] = [
  { id: "m-1", statement: "This workspace installs with pnpm; npm is not run against the workspace lockfile.",
    scope: "workspace_shared", kind: "constraint", confidence: "0.91",
    anchor: { label: "pnpm-workspace.yaml#packages", quote: "anchor file pnpm-workspace.yaml (lines 1–4)" } },
  { id: "m-2", statement: "A snapshot applies only after a reviewer resolves every conflict (ADR-0009).",
    scope: "workspace_shared", kind: "decision", confidence: "0.96",
    anchor: { label: "snapshots.ts#apply", quote: "anchor symbol packages/contracts snapshots.ts#apply" } },
  { id: "m-3", statement: "Lane events are durable and replayed from the event table, not from memory.",
    scope: "session_shared", kind: "lesson", confidence: "0.74",
    anchor: { label: "lane-events.ts#replay", quote: "anchor file apps/api/src/lane-events.ts (lines 120–168)" } },
];

/** What the prompt already carries. Approved, non-stale, and nothing else. */
const APPROVED: MemoryEntry[] = [
  { id: "a-1", text: "Reviewer, not the publishing lane, applies a snapshot", group: "Decisions", saved: "Yesterday" },
  { id: "a-2", text: "Never run pnpm in this worktree; the shim prunes junctions", group: "Constraints", saved: "2 days ago" },
  { id: "a-3", text: "Prefer one accent colour per surface", group: "Preferences", saved: "Last week" },
];

/**
 * ADR-0006: a chunk that matches the secret pattern is withheld, not redacted.
 * The row says so and says why; no part of the chunk is ever rendered.
 */
const WITHHELD: ReadonlyArray<{ path: string; range: string; reason: string }> = [
  { path: "apps/api/.env", range: "1–4", reason: "matches MEMORY_SECRET_PATTERN — a credential literal" },
  { path: "packages/index-core/src/screen.ts", range: "88–92", reason: "matches MEMORY_SECRET_PATTERN — a token in a comment" },
];

const SEGMENTS = [
  { id: "memory", label: "Approved memory", tokens: 1840, color: "bg-violet-500" },
  { id: "files", label: "Anchored files", tokens: 9800 },
  { id: "session", label: "Session and plan", tokens: 2400 },
];

const TABS = [{ id: "overview", label: "Overview" }, { id: "changes", label: "Incoming changes" }, { id: "memory", label: "Memory review" }];

const ROUTES: Record<string, string> = { overview: "/dashboard", changes: "/incoming-changes" };

const sidebar = (
  <>
    <SidebarSection title="Waiting on a person">
      {PROPOSALS.map((proposal) => (
        <SidebarRow key={proposal.id} label={proposal.kind} detail={proposal.scope.split("_")[0]} icon={<Brain size={13} />} tone="violet" />
      ))}
    </SidebarSection>
    <SidebarSection title="Withheld">
      {WITHHELD.map((row) => (
        <SidebarRow key={row.path} label={row.path.split("/").pop() ?? row.path} detail={row.range} icon={<FileWarning size={13} />} tone="warning" />
      ))}
    </SidebarSection>
  </>
);

export const MemoryQueue = () => {
  const [decisions, setDecisions] = useState<Record<string, "approved" | "rejected">>({});
  const waiting = PROPOSALS.filter((proposal) => decisions[proposal.id] === undefined).length;
  const decide = (id: string, decision: "approved" | "rejected"): void =>
    setDecisions((current) => ({ ...current, [id]: decision }));

  return (
    <IdeShell
      breadcrumb={["codehaven", "acme-api", "memory", "review queue"]}
      activity="memory"
      sidebar={sidebar}
      tabs={TABS}
      activeTab="memory"
      onNavigate={(tabId) => {
        const path = ROUTES[tabId];
        if (path !== undefined) navigate(path);
      }}
      statusLeft="Connected · review queue"
      statusRight={<><span>{PROPOSALS.length} proposals</span><span>{WITHHELD.length} withheld</span></>}
      tasks={[{ id: "index", label: "Index scan finished", detail: "688 chunks · 15 withheld", status: "done" }]}
    >
      <div className="mx-auto w-full max-w-[1040px] px-5 pb-16 pt-6 sm:px-7 sm:pb-16 sm:pt-7">
        <header>
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Memory · review queue</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Memory review</h1>
            <Badge tone="violet">{`${PROPOSALS.length} proposals`}</Badge>
          </div>
          <p className="mt-2 max-w-[64ch] text-[13px] leading-relaxed text-fg-3">
            A proposal is not shared truth until a person approves it. Approved memory enters the next
            prompt; everything else stays out, and a withheld chunk is named rather than shown.
          </p>
        </header>

        <div className="mt-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex flex-col gap-3">
            <section aria-labelledby="proposals-heading" className="rounded-[16px] border border-line bg-ink-850 p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 id="proposals-heading" className="text-[13px] font-semibold text-fg">Proposals</h2>
                <span className="text-[11px] text-fg-4">{waiting === 0 ? "Queue clear" : `${waiting} waiting`}</span>
              </div>
              {waiting === 0 && (
                <p className="mt-2 text-[12px] leading-relaxed text-fg-3">
                  Nothing left to decide. The next prompt carries only approved memory, and nothing else
                  moves until a lane proposes again.
                </p>
              )}
              <ul className="mt-2">
                {PROPOSALS.map((proposal) => {
                  const decision = decisions[proposal.id];
                  return (
                    <li key={proposal.id} className="border-t border-line py-3 first:border-t-0 first:pt-0">
                      <p className="text-[12.5px] leading-relaxed text-fg">{proposal.statement}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-fg-4">
                        <span className="font-mono">{proposal.scope}/{proposal.kind}</span>
                        <span aria-hidden>·</span>
                        <span className="tabular-nums">confidence {proposal.confidence}</span>
                        <span aria-hidden>·</span>
                        <span tabIndex={0} title={proposal.anchor.quote} className="ring-focus rounded-[4px] font-mono text-fg-3 underline decoration-dotted underline-offset-2">
                          anchor {proposal.anchor.label}
                        </span>
                      </p>
                      {decision === undefined ? (
                        <div className="mt-2 flex gap-2">
                          <Button size="md" onClick={() => decide(proposal.id, "approved")}>Approve</Button>
                          <Button size="md" variant="secondary" onClick={() => decide(proposal.id, "rejected")}>Reject</Button>
                        </div>
                      ) : (
                        <p aria-live="polite" className={cn("mt-2 text-[11.5px]", decision === "approved" ? "text-success" : "text-fg-4")}>
                          {decision === "approved" ? "Approved — enters the next prompt." : "Rejected — stays out of the prompt."}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 border-t border-line pt-2 font-mono text-[11px] leading-relaxed text-fg-4">
                {slashBreak("POST /v1/workspaces/:id/memory/:memoryId/decision")}
              </p>
            </section>

            <section aria-labelledby="withheld-heading" className="rounded-[16px] border border-warning/30 bg-warning/[0.06] p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 id="withheld-heading" className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                  <ShieldAlert aria-hidden size={14} className="text-warning" />
                  Withheld, not redacted
                </h2>
                <Badge tone="warning">15 chunks</Badge>
              </div>
              <p className="mt-1.5 max-w-[62ch] text-[12px] leading-relaxed text-fg-3">
                ADR-0006. A chunk that matches the secret pattern is not shown partially masked: it is not
                shown at all, because a masked string still leaks its length and its shape. The row carries
                the reason instead of the text. The rest of the file stays indexed and searchable; the scan
                counts what it withheld.
              </p>
              <ul className="mt-3 divide-y divide-line/60 overflow-hidden rounded-[10px] border border-line bg-ink-870">
                {WITHHELD.map((row) => (
                  <li key={row.path} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-3 py-2.5">
                    <span className="font-mono text-[11.5px] text-fg-2">{row.path}</span>
                    <span className="text-[11px] text-fg-4">lines {row.range}</span>
                    <span className="rounded-full bg-warning/12 px-2 py-[2px] text-[11px] font-medium text-warning">withheld</span>
                    <span className="w-full text-[11.5px] leading-relaxed text-fg-3">{row.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="flex flex-col gap-3">
            <section aria-labelledby="approved-heading" className="rounded-[16px] border border-line bg-ink-850 p-4">
              <h2 id="approved-heading" className="text-[13px] font-semibold text-fg">In the prompt</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-fg-3">
                Approved and not stale. Edit a statement and it is replaced on the next render.
              </p>
              <AiMemory title="Approved memory" initialMemories={APPROVED} className="mt-3 max-w-none" />
            </section>

            <section aria-labelledby="context-heading" className="rounded-[16px] border border-line bg-ink-850 p-4">
              <h2 id="context-heading" className="text-[13px] font-semibold text-fg">Context budget</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-fg-3">
                Memory is 1.8k of a 200k window. It compacts long before it crowds a lane.
              </p>
              <AiContextMeter model="claude-code · 200k window" segments={SEGMENTS} className="mt-3 max-w-none" />
            </section>
          </div>
        </div>
      </div>
    </IdeShell>
  );
};
