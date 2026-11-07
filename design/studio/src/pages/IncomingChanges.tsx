import { useEffect, useState } from "react";
import { GitBranch } from "lucide-react";
import {
  listSnapshots,
  reviewSnapshot,
  type SnapshotRecord,
} from "../lib/api.ts";
import { SessionError } from "../lib/http.ts";
import { describe as describeError } from "../lib/session.ts";
import { IdeShell, SidebarSection } from "../layouts/IdeShell.tsx";
import { Button } from "../ui/Button.tsx";
import { readSessionPage, type SessionPageState } from "./session/session-data.ts";

type IncomingRow = { readonly snapshot: SnapshotRecord; readonly sourceLaneId: string };
export type IncomingState =
  | { readonly status: "loading" }
  | { readonly status: "signed-out" }
  | { readonly status: "no-workspace" }
  | { readonly status: "no-sessions" }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "loaded"; readonly page: Extract<SessionPageState, { status: "loaded" }>; readonly rows: readonly IncomingRow[] };

export const readIncomingChanges = async (): Promise<IncomingState> => {
  const page = await readSessionPage();
  if (page.status !== "loaded") return page;
  try {
    const ownLane = page.lanes.find(({ lane }) => lane.actorId === page.workspace.userId)?.lane;
    const results = await Promise.all(page.lanes.filter(({ lane }) => lane !== ownLane).map(async ({ lane }) => {
      const { snapshots } = await listSnapshots(page.workspace.workspaceId, page.session.sessionId, lane.laneId);
      return snapshots.map((snapshot) => ({ snapshot, sourceLaneId: lane.laneId }));
    }));
    return { status: "loaded", page, rows: results.flat() };
  } catch (error) {
    return { status: "refused", message: error instanceof SessionError ? describeError(error) : "Snapshots could not be loaded." };
  }
};

export const IncomingChangesView = ({ state }: { readonly state: IncomingState }) => {
  const [current, setCurrent] = useState(state);
  const [messages, setMessages] = useState<Record<string, string>>({});
  const act = async (row: IncomingRow) => {
    if (current.status !== "loaded") return;
    try {
      const { page } = current;
      const updated = await reviewSnapshot(page.workspace.workspaceId, page.session.sessionId, row.sourceLaneId, row.snapshot.snapshotId);
      setCurrent({ ...current, rows: current.rows.map((candidate) => candidate.snapshot.snapshotId === updated.snapshotId ? { ...candidate, snapshot: updated } : candidate) });
      setMessages((previous) => ({ ...previous, [row.snapshot.snapshotId]: "Review recorded by the server." }));
    } catch (error) {
      setMessages((previous) => ({ ...previous, [row.snapshot.snapshotId]: `Not completed — ${error instanceof SessionError ? describeError(error) : "the server refused the request."}` }));
    }
  };

  const content = current.status === "loading" ? <p role="status">Loading incoming changes…</p>
    : current.status === "signed-out" ? <p>Signed out. Sign in to read incoming changes.</p>
    : current.status === "no-workspace" ? <p>No workspace is available for this account.</p>
    : current.status === "no-sessions" ? <p>No session is available in this workspace.</p>
    : current.status === "refused" ? <p role="alert">The server refused the request: {current.message}</p>
    : current.rows.length === 0 ? <p>Nothing waiting. No snapshots were returned for other lanes.</p>
    : <div className="mt-4 flex flex-col gap-3">{current.rows.map(({ snapshot, sourceLaneId }) => <article key={snapshot.snapshotId} className="rounded-[14px] border border-line bg-ink-850 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-mono text-[13px] text-fg">Lane {sourceLaneId.slice(0, 8)} · {snapshot.commit.slice(0, 8)}</h2><span className="text-[12px] text-fg-3">{snapshot.state}</span></div>
      <dl className="mt-2 grid gap-1 text-[12px] text-fg-3 sm:grid-cols-2"><div>Base commit: <code>{snapshot.baseCommit}</code></div><div>Reviewer: {snapshot.reviewedBy ?? "None"}</div><div>Applied lane: {snapshot.appliedLaneId ?? "None"}</div><div>Applied result: {snapshot.appliedResult ?? "None"}</div></dl>
      <p className="mt-3 text-[12px] text-fg-3">Diff and conflict details are available from the local worktree through the bridge; this browser cannot read them.</p>
      <div className="mt-3 flex flex-wrap gap-2"><Button size="md" disabled={snapshot.state !== "published" || current.page.workspace.role !== "owner" || snapshot.authorId === current.page.workspace.userId} onClick={() => void act({ snapshot, sourceLaneId })}>Review</Button></div>
      <p className="mt-2 text-[11px] text-fg-3">Apply and resolve happen in the editor/bridge, not the browser.</p>
      {messages[snapshot.snapshotId] && <p role="status" className="mt-2 text-[11px] text-fg-3">{messages[snapshot.snapshotId]}</p>}
    </article>)}</div>;

  return <IdeShell breadcrumb={["codehaven", "incoming changes"]} activity="source" sidebar={<SidebarSection title="Incoming changes"><p className="px-3 py-2 text-[12px] text-fg-3">Snapshots from other lanes</p></SidebarSection>} tabs={[{ id: "changes", label: "Incoming changes" }]} activeTab="changes" statusLeft="Incoming changes">
    <main className="mx-auto w-full max-w-[1040px] px-5 pb-16 pt-6 sm:px-7"><header><p className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4"><GitBranch size={13} /> Session snapshots</p><h1 className="mt-2 text-[22px] font-semibold text-fg">Incoming changes</h1><p className="mt-2 text-[13px] text-fg-3">Review server snapshots from lanes other than your own.</p></header><section className="mt-5">{content}</section></main>
  </IdeShell>;
};

export const IncomingChanges = () => {
  const [state, setState] = useState<IncomingState>({ status: "loading" });
  useEffect(() => {
    let current = true;
    void readIncomingChanges().then((result) => { if (current) setState(result); });
    return () => { current = false; };
  }, []);
  return <IncomingChangesView state={state} />;
};
