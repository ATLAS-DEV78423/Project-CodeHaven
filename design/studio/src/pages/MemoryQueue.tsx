import { useCallback, useEffect, useState } from "react";
import { Brain, FileWarning, ShieldAlert } from "lucide-react";
import AiContextMeter from "../components/kokonut/ai-context-meter.tsx";
import AiMemory, { type MemoryEntry } from "../components/kokonut/ai-memory.tsx";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Alert } from "../ui/Alert.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { cn } from "../lib/cn.ts";
import { navigate } from "../lib/router.ts";
import {
  decideMemory,
  readWorkspaceMemories,
  resolveWorkspace,
  type ActiveWorkspace,
  type MemoryAnchor,
  type MemoryDecision,
  type MemoryRecord,
  type MemoryStatus,
} from "../lib/api.ts";
import { describe } from "../lib/session.ts";

/**
 * What the prompt already carries. Approved, non-stale, and nothing else.
 *
 * Still a shape rather than a read: no route answers "what is in the next
 * prompt", so this panel shows what the panel will hold once one does. The
 * queue above it is real, and the page says which is which.
 */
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

/**
 * The context meter's segments — invented token counts. No route reports the
 * prompt's budget, so the panel that renders them labels them a shape, not a
 * read; the numbers carry that sentence or they do not appear.
 */
const SEGMENTS = [
  { id: "memory", label: "Approved memory", tokens: 1840, color: "bg-violet-500" },
  { id: "files", label: "Anchored files", tokens: 9800 },
  { id: "session", label: "Session and plan", tokens: 2400 },
];

const TABS = [{ id: "overview", label: "Overview" }, { id: "changes", label: "Incoming changes" }, { id: "memory", label: "Memory review" }];

const ROUTES: Record<string, string> = { overview: "/dashboard", changes: "/incoming-changes" };

/**
 * An anchor as the row labels it.
 *
 * The kind and the pointer, never the thing pointed at: an anchor's content is
 * repository source, and repository source does not come to this page. The hash
 * a file anchor carries is a digest nobody can read, so it is dropped here too.
 */
const anchorLabel = (anchor: MemoryAnchor): string => {
  switch (anchor.kind) {
    case "file":
      return `anchor ${anchor.path}`;
    case "symbol":
      return `anchor ${anchor.path}#${anchor.symbol}`;
    case "commit":
      return `anchor commit ${anchor.commit.slice(0, 8)}`;
    case "test":
      return `anchor test ${anchor.testId} · ${anchor.resultCode}`;
    case "session":
      return `anchor session ${anchor.sessionId.slice(0, 8)}`;
  }
};

const anchorTooltip = (anchor: MemoryAnchor): string => {
  switch (anchor.kind) {
    case "file":
    case "symbol":
      return `anchor ${anchor.kind} ${anchor.path}`;
    case "commit":
      return "anchor commit — the memory was read at this commit";
    case "test":
      return "anchor test — the memory rests on this test result";
    case "session":
      return "anchor session — the memory came from this session";
  }
};

/** The line a settled status gets. Read from the server's answer, never assumed. */
const SETTLED: Partial<Record<MemoryStatus, string>> = {
  approved: "Approved — the next prompt carries it.",
  rejected: "Rejected — it stays out of the prompt.",
  archived: "Archived — no longer proposed to anyone.",
  superseded: "Superseded by a newer memory.",
  refreshed: "Refreshed against its anchors.",
  stale: "Stale — its anchor no longer matches.",
  possibly_stale: "Possibly stale — an anchor could not be checked.",
};

/** The queue's list state: the rows the read gave, and the rows this view settled. */
export interface QueueRows {
  readonly memories: readonly MemoryRecord[];
  readonly settled: readonly string[];
}

/**
 * Merge a settled row into the queue's rows — the page's `onSettled`, minus React.
 *
 * The row keeps the status the server answered and enters the `settled` list,
 * which is what keeps it visible in a queue that otherwise shows proposals
 * only. Exported so the write flow can be run and asserted without a DOM.
 */
export const settleInto = (rows: QueueRows, memoryId: string, status: MemoryStatus): QueueRows => ({
  memories: rows.memories.map((entry) => (entry.memoryId === memoryId ? { ...entry, status } : entry)),
  settled: rows.settled.includes(memoryId) ? rows.settled : [...rows.settled, memoryId],
});

/**
 * One row's decision, as the buttons run it — the request, and the report out.
 *
 * `ProposalRow`'s Approve/Reject click is exactly this call with the row's own
 * record bound in, and the page's `onSettled` is exactly `settleInto`; running
 * them together is the whole write path, testable without a DOM. That is why
 * this is a function and not a closure the test could only hope to invoke: the
 * review found the flow proven in two halves — the POST in `api.ts`, the
 * painting in a rendered row — and nothing in between. A decision that posts
 * the wrong row's id shows as a row that "looks approved" while a different
 * memory moved, and only the call itself can be asserted to prevent it.
 */
export const decideRow = async (input: {
  readonly proposal: MemoryRecord;
  readonly workspaceId: string;
  readonly decision: MemoryDecision;
  readonly onSettled: (memoryId: string, status: MemoryStatus) => void;
}): Promise<MemoryRecord> => {
  const settled = await decideMemory(input.workspaceId, input.proposal.memoryId, input.decision);
  // The answer's status, not the one clicked: `archive` and `approve` share a
  // policy, and a row whose status moved underneath a decision shows what
  // happened rather than what was asked for.
  input.onSettled(input.proposal.memoryId, settled.status);
  return settled;
};

/**
 * The line a refused decision leaves under its row.
 *
 * A component rather than inline text so the sentence the person reads after a
 * refusal is assertable at the same level the row renders it; `ProposalRow`
 * wires the caught error's `describe(...)` here.
 */
export const DecisionRefusal = ({ message }: { readonly message: string }) => (
  <p aria-live="assertive" className="mt-2 text-[11.5px] leading-snug text-danger">
    Not decided — the server refused: {message}
  </p>
);

export interface ProposalRowProps {
  readonly proposal: MemoryRecord;
  readonly workspaceId: string;
  /** `false` for a caller the policy refuses. The reason is shown, not hidden. */
  readonly canDecide: boolean;
  /** Reports the status the server answered, so the page holds one copy of the row. */
  readonly onSettled: (memoryId: string, status: MemoryStatus) => void;
}

/**
 * One proposal, and the one decision a person can make about it.
 *
 * Exported because it is the part with behaviour worth pinning, and because a
 * server render never runs a read — so the row's own truth is tested with the
 * record the server sent, exactly as `MemberRow` is.
 *
 * The buttons are the route, not a local state. `decideRow` posts the row's
 * own `memoryId` to `…/memory/:memoryId/decision`, takes the memory as the
 * server now states it, and reports that status out; it is what the row
 * paints. A click that the server refused is reported as a refusal under the
 * row; the proposal stays a proposal. The difference matters: an approval
 * changes what every agent in this workspace is told next, so "it looked
 * approved" is not a harmless rendering bug.
 */
export const ProposalRow = ({ proposal, workspaceId, canDecide, onSettled }: ProposalRowProps) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const waiting = proposal.status === "proposed";

  const decide = async (decision: MemoryDecision): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      // The row's own record bound into the one flow the test runs: the id in
      // the request and the status out of it are decided there, not here.
      await decideRow({ proposal, workspaceId, decision, onSettled });
    } catch (reason) {
      setError(describe(reason));
    } finally {
      setSaving(false);
    }
  };

  const settledLine = SETTLED[proposal.status];

  return (
    <li className="border-t border-line py-3 first:border-t-0 first:pt-0">
      <p className="text-[12.5px] leading-relaxed text-fg">{proposal.statement}</p>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-fg-4">
        <span className="font-mono">{proposal.scope}/{proposal.kind}</span>
        <span aria-hidden>·</span>
        <span className="tabular-nums">confidence {proposal.confidence.toFixed(2)}</span>
        <span aria-hidden>·</span>
        <span>{proposal.author.kind === "agent" || proposal.author.kind === "agent_instance" ? "from an agent" : "from a person"}</span>
        {proposal.anchors.map((anchor, index) => (
          <span key={`${anchor.kind}-${index}`} tabIndex={0} title={anchorTooltip(anchor)} className="ring-focus rounded-[4px] font-mono text-fg-3 underline decoration-dotted underline-offset-2">
            {anchorLabel(anchor)}
          </span>
        ))}
      </p>

      {waiting && canDecide && (
        <div className="mt-2 flex gap-2">
          <Button size="md" disabled={saving} onClick={() => void decide("approve")}>
            {saving ? "Deciding…" : "Approve"}
          </Button>
          <Button size="md" variant="secondary" disabled={saving} onClick={() => void decide("reject")}>
            Reject
          </Button>
        </div>
      )}

      {waiting && !canDecide && (
        <p className="mt-2 text-[11.5px] leading-snug text-fg-4">
          Only an owner can decide a shared memory. You can read it, not settle it.
        </p>
      )}

      {!waiting && (
        <p aria-live="polite" className={cn("mt-2 text-[11.5px]", proposal.status === "approved" ? "text-success" : "text-fg-4")}>
          {settledLine ?? `Already ${proposal.status.replace(/_/g, " ")}.`}
        </p>
      )}

      {error !== null && <DecisionRefusal message={error} />}
    </li>
  );
};

/**
 * A read that has landed.
 *
 * `initial` exists for the same reason `Account`'s does: this tree renders to a
 * string, and a server render never runs the effect that reads. Without a way to
 * pass the rows in, a page that showed a queue it had made up would look exactly
 * like a page still loading.
 */
export interface MemoryQueueProps {
  readonly initial?: {
    readonly workspace: ActiveWorkspace;
    readonly memories: readonly MemoryRecord[];
    /**
     * Rows already settled in this view. Optional: a render that settles
     * nothing leaves it empty, and the flow test passes the list `settleInto`
     * produced so a string render shows the settled state exactly as the page
     * holds it after a click.
     */
    readonly settled?: readonly string[];
  } | null;
}

export const MemoryQueue = ({ initial = null }: MemoryQueueProps = {}) => {
  const [workspace, setWorkspace] = useState<ActiveWorkspace | null>(initial?.workspace ?? null);
  const [memories, setMemories] = useState<readonly MemoryRecord[] | null>(initial?.memories ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Rows this person settled while looking at the queue. */
  const [settled, setSettled] = useState<readonly string[]>(initial?.settled ?? []);

  const load = useCallback(async () => {
    try {
      const active = await resolveWorkspace();
      setWorkspace(active);
      if (active === null) {
        setMemories([]);
        return;
      }
      const answer = await readWorkspaceMemories(active.workspaceId);
      setMemories(answer.memories);
    } catch (reason) {
      setLoadError(describe(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const settle = (memoryId: string, status: MemoryStatus): void => {
    if (memories === null) {
      return;
    }
    // The one merge the flow test runs; the page holds no second copy of it.
    const next = settleInto({ memories, settled }, memoryId, status);
    setMemories(next.memories);
    setSettled(next.settled);
  };

  // The queue is proposals. The read carries every status the caller's policy
  // reaches, and which of those are *waiting for a person* is this page's one
  // decision — it is a filter on a status the server sent, not an authorization.
  const proposals = (memories ?? []).filter((entry) => entry.status === "proposed");
  const waiting = proposals.length;
  // A row a person just decided stays, showing the status the server answered,
  // so the decision has a visible end. Everything else that is already settled
  // is not this queue's business and does not arrive.
  const rows = (memories ?? []).filter(
    (entry) => entry.status === "proposed" || settled.includes(entry.memoryId),
  );
  const canDecide = workspace?.role === "owner";
  const workspaceId = workspace?.workspaceId ?? "";

  const sidebar = (
    <>
      <SidebarSection title="Waiting on a person">
        {memories === null ? (
          <p className="px-1.5 py-1 text-[11px] text-fg-4">Loading the queue…</p>
        ) : waiting === 0 ? (
          <p className="px-1.5 py-1 text-[11px] text-fg-4">Nothing waiting.</p>
        ) : (
          proposals.map((proposal) => (
            <SidebarRow
              key={proposal.memoryId}
              label={proposal.kind}
              detail={proposal.scope.split("_")[0]}
              icon={<Brain size={13} />}
              tone="violet"
            />
          ))
        )}
      </SidebarSection>
      <SidebarSection title="Withheld">
        {WITHHELD.map((row) => (
          <SidebarRow key={row.path} label={row.path.split("/").pop() ?? row.path} detail={row.range} icon={<FileWarning size={13} />} tone="warning" />
        ))}
      </SidebarSection>
    </>
  );

  // The status line's only count is the server's. It used to carry
  // `${WITHHELD.length} withheld` beside this same sentence — a fabricated 2
  // under a panel badge that said 15, one number on the page with two values,
  // and the invented half mixed into the sentence a person reads as the
  // server's. The fabricated count is removed rather than labelled; the
  // withheld panel itself says it is a shape. The status island's invented
  // "Index scan finished · 688 chunks · 15 withheld" went with it: an island
  // row has no room for a "this is not a read" sentence, and unlabelled
  // invented counts in the chrome are what this page was accused of.
  const countLine = `${waiting} proposal${waiting === 1 ? "" : "s"}`;

  return (
    <IdeShell
      breadcrumb={["codehaven", workspace?.name ?? "memory", "memory", "review queue"]}
      activity="memory"
      sidebar={sidebar}
      tabs={TABS}
      activeTab="memory"
      onNavigate={(tabId) => {
        const path = ROUTES[tabId];
        if (path !== undefined) navigate(path);
      }}
      statusLeft={memories === null ? "Loading · review queue" : "Connected · review queue"}
      statusRight={<span>{countLine}</span>}
    >
      <div className="mx-auto w-full max-w-[1040px] px-5 pb-16 pt-6 sm:px-7 sm:pb-16 sm:pt-7">
        <header>
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Memory · review queue</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Memory review</h1>
            {memories !== null && <Badge tone="violet">{countLine}</Badge>}
          </div>
          <p className="mt-2 max-w-[64ch] text-[13px] leading-relaxed text-fg-3">
            A proposal is not shared truth until a person approves it. Approved memory enters the next
            prompt; everything else stays out, and a withheld chunk is named rather than shown.
          </p>
        </header>

        {loadError !== null && (
          <Alert className="mt-5">
            <span className="font-medium text-fg-2">The queue could not be read.</span> {loadError} Nothing
            below is a proposal until this read comes back.
          </Alert>
        )}

        <div className="mt-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex flex-col gap-3">
            <section aria-labelledby="proposals-heading" className="rounded-[16px] border border-line bg-ink-850 p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 id="proposals-heading" className="text-[13px] font-semibold text-fg">Proposals</h2>
                <span className="text-[11px] text-fg-4">
                  {memories === null
                    ? "Loading the queue…"
                    : waiting === 0
                      ? "Nothing waiting"
                      : `${waiting} waiting`}
                </span>
              </div>

              {memories !== null && waiting === 0 && (
                <p className="mt-2 text-[12px] leading-relaxed text-fg-3">
                  Nothing waiting. The next prompt carries only approved memory, and nothing else moves
                  until a lane proposes again.
                </p>
              )}

              {!canDecide && workspace !== null && memories !== null && waiting > 0 && (
                <p className="mt-2 text-[11.5px] leading-relaxed text-fg-4">
                  You are reading this queue as {workspace.role}. Settling a shared memory is an owner's
                  act, so the rows below carry no buttons — the server would refuse them.
                </p>
              )}

              <ul className="mt-2">
                {rows.map((proposal) => (
                  <ProposalRow
                    key={proposal.memoryId}
                    proposal={proposal}
                    workspaceId={workspaceId}
                    canDecide={canDecide}
                    onSettled={settle}
                  />
                ))}
              </ul>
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
              <p className="mt-1.5 text-[11px] leading-relaxed text-fg-4">
                This section is a shape, not a read: no route reports the index's withheld chunks, so the
                rows below are examples of what that list will hold.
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
              <p className="mt-1.5 text-[11px] leading-relaxed text-fg-4">
                Example entries. No route answers what the next prompt carries, so this panel is a shape —
                the queue above it is the real read.
              </p>
              <AiMemory title="Approved memory" initialMemories={APPROVED} className="mt-3 max-w-none" />
            </section>

            <section aria-labelledby="context-heading" className="rounded-[16px] border border-line bg-ink-850 p-4">
              <h2 id="context-heading" className="text-[13px] font-semibold text-fg">Context budget</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-fg-3">
                Memory is 1.8k of a 200k window. It compacts long before it crowds a lane.
              </p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-fg-4">
                This panel is a shape, not a read: no route reports the prompt's token budget, so the
                meter below is the shape that budget will take, not a measurement of one.
              </p>
              <AiContextMeter model="claude-code · 200k window" segments={SEGMENTS} className="mt-3 max-w-none" />
            </section>
          </div>
        </div>
      </div>
    </IdeShell>
  );
};
