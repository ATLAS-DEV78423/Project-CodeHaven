import { useState } from "react";
import { CircleAlert, GitBranch, ShieldCheck } from "lucide-react";
import AiDiffReview, { type FileChange } from "../components/kokonut/ai-diff-review.tsx";
import { IdeShell, SidebarRow, SidebarSection } from "../layouts/IdeShell.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { cn } from "../lib/cn.ts";
import { navigate } from "../lib/router.ts";
import { slashBreak } from "../lib/slash-break.tsx";

const SNAPSHOT = { lane: "ui-surface", commit: "299fbaaf", target: "main", files: 3, added: 188, removed: 41 };

/** Both sides, named by lane and commit: a conflict is never "mine" and "yours". */
const CONFLICT = {
  path: "contracts/index.ts",
  ours: { side: "main", commit: "7c1f9a02", line: "export const SNAPSHOT_SCHEMA = 1;" },
  theirs: { side: "ui-surface", commit: "299fbaaf", line: "export const SNAPSHOT_SCHEMA = 2;" },
};

const RESOLUTIONS = [
  { id: "ours", label: "Keep main", detail: "7c1f9a02 wins. ui-surface rebases before it can apply." },
  { id: "theirs", label: "Take ui-surface", detail: "299fbaaf wins. main takes the new schema version." },
] as const;

type Resolution = (typeof RESOLUTIONS)[number]["id"];

const DIFF: FileChange[] = [
  { path: "contracts/index.ts", hunks: [{ start: 12, lines: [
    { type: "context", text: "export const SNAPSHOT_SCHEMA = 1;" },
    { type: "remove", text: "export type Snapshot = { files: string[] };" },
    { type: "add", text: "export type Snapshot = { files: string[]; conflicts: string[] };" },
  ] }] },
  { path: "src/pages/Session.tsx", hunks: [{ start: 108, lines: [
    { type: "remove", text: '  statusLeft="Lane running"' },
    { type: "add", text: "  statusLeft={`Lane running · ${lead.name}`}" },
  ] }] },
  { path: "docs/architecture/snapshots.md", created: true, hunks: [{ start: 1, lines: [
    { type: "add", text: "# Snapshots" },
    { type: "add", text: "A snapshot is reviewed before it applies." },
  ] }] },
];

const TABS = [
  { id: "overview", label: "Overview" }, { id: "changes", label: "Incoming changes" }, { id: "memory", label: "Memory review" },
];

const ROUTES: Record<string, string> = { overview: "/dashboard", memory: "/memory-queue" };

const sidebar = (
  <>
    <SidebarSection title="Snapshots">
      <SidebarRow label="ui-surface" detail="3 files" icon={<GitBranch size={13} />} selected tone="violet" />
      <SidebarRow label="backend-api" detail="1 file" icon={<GitBranch size={13} />} tone="warning" />
      <SidebarRow label="docs-pass" detail="none" icon={<GitBranch size={13} />} />
    </SidebarSection>
    <SidebarSection title="Conflict set">
      <SidebarRow label="contracts/index.ts" detail="1" icon={<CircleAlert size={13} />} tone="warning" />
    </SidebarSection>
  </>
);

export const IncomingChanges = () => {
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const chosen = RESOLUTIONS.find((option) => option.id === resolution);

  return (
    <IdeShell
      breadcrumb={["codehaven", "acme-api", "incoming changes"]}
      activity="source"
      sidebar={sidebar}
      tabs={TABS}
      activeTab="changes"
      onNavigate={(tabId) => {
        const path = ROUTES[tabId];
        if (path !== undefined) navigate(path);
      }}
      // No `tasks` island: a "Snapshot published · <lane> · <commit>" row is a
      // status-island row, and an island row has no room for a "this is a shape,
      // not a read" sentence. Left fed from mock `SNAPSHOT` data it was the same
      // unlabelled fabricated value the review queue deleted; it is removed, not
      // labelled. This page is the design surface for the read the local bridge
      // (not the browser) will one day supply — a half-wire to it would be a new
      // lie, so the page is left whole and its fabricated island is what goes.
      statusLeft={`Snapshot ${SNAPSHOT.commit} · 1 conflict`}
      statusRight={<><span>{SNAPSHOT.files} files</span><span>+{SNAPSHOT.added} −{SNAPSHOT.removed}</span></>}
    >
      <div className="mx-auto w-full max-w-[1040px] px-5 pb-16 pt-6 sm:px-7 sm:pb-16 sm:pt-7">
        <header>
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Snapshot · {SNAPSHOT.commit}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Incoming changes</h1>
            <Badge tone="warning">1 conflict</Badge>
          </div>
          <p className="mt-2 max-w-[64ch] text-[13px] leading-relaxed text-fg-3">
            {SNAPSHOT.lane} published {SNAPSHOT.files} files against {SNAPSHOT.target}. Nothing reaches{" "}
            {SNAPSHOT.target} until this diff is read and every conflict has a resolution.
          </p>
        </header>

        <div className="mt-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex flex-col gap-3">
            <section aria-labelledby="conflict-heading" className="rounded-[16px] border border-warning/30 bg-warning/[0.06] p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 id="conflict-heading" className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                  <CircleAlert aria-hidden size={14} className="text-warning" />1 conflict in{" "}
                  <span className="font-mono text-[12.5px]">{CONFLICT.path}</span>
                </h2>
                <Badge tone="warning">Blocked</Badge>
              </div>
              <p className="mt-1.5 max-w-[62ch] text-[12px] leading-relaxed text-fg-3">
                Both sides changed the same export. Pick one below; the other side rebases, and neither side
                is applied while the conflict is open.
              </p>

              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {[CONFLICT.ours, CONFLICT.theirs].map((side) => (
                  <div key={side.side} className="rounded-[10px] border border-line bg-ink-870 p-3">
                    <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-fg-4">
                      {side.side} · {side.commit}
                    </p>
                    <p className="mt-1.5 overflow-x-auto font-mono text-[11.5px] leading-relaxed text-fg-2">
                      {side.line}
                    </p>
                  </div>
                ))}
              </div>

              <fieldset className="mt-3">
                <legend className="text-[11px] font-medium uppercase tracking-[0.06em] text-fg-4">
                  Resolution for {CONFLICT.path}
                </legend>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {RESOLUTIONS.map((option) => (
                    <label
                      key={option.id}
                      className={cn(
                        "flex cursor-pointer gap-2.5 rounded-[10px] border p-3 transition-colors",
                        resolution === option.id
                          ? "border-violet-500/40 bg-violet-500/[0.08]"
                          : "border-line bg-ink-870 hover:border-line-2",
                      )}
                    >
                      <input
                        type="radio"
                        name="conflict-contracts-index"
                        value={option.id}
                        checked={resolution === option.id}
                        onChange={() => setResolution(option.id)}
                        className="mt-0.5 h-3.5 w-3.5 accent-violet-500"
                      />
                      <span className="min-w-0">
                        <span className="block text-[12.5px] font-medium text-fg">{option.label}</span>
                        <span className="mt-0.5 block text-[11.5px] leading-relaxed text-fg-3">{option.detail}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </section>

            <section aria-labelledby="diff-heading" className="rounded-[16px] border border-line bg-ink-850 p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 id="diff-heading" className="text-[13px] font-semibold text-fg">Review diff</h2>
                <span className="font-mono text-[11px] text-fg-4">
                  +{SNAPSHOT.added} −{SNAPSHOT.removed} · {SNAPSHOT.files} files
                </span>
              </div>
              <p className="mt-1.5 max-w-[62ch] text-[12px] leading-relaxed text-fg-3">
                Read it before you decide. A file you reject stays on the lane; a file you keep travels with
                the snapshot.
              </p>
              <div className="mt-3 overflow-x-auto">
                <AiDiffReview files={DIFF} className="max-w-none" />
              </div>
            </section>
          </div>

          <section aria-labelledby="apply-heading" className="h-fit rounded-[16px] border border-line bg-ink-850 p-4">
            <h2 id="apply-heading" className="flex items-center gap-2 text-[13px] font-semibold text-fg">
              <ShieldCheck aria-hidden size={14} className="text-fg-4" />
              Apply to {SNAPSHOT.target}
            </h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-fg-3">
              Applying is a reviewer's act: it writes {SNAPSHOT.lane}'s commit onto {SNAPSHOT.target}, so the
              gate stays shut until every conflict has a resolution.
            </p>
            <div className="mt-3">
              <Button size="md" disabled={resolution === null}>Apply to {SNAPSHOT.target}</Button>
            </div>
            <p aria-live="polite" className={cn("mt-2 text-[11.5px] leading-relaxed", resolution === null ? "text-warning" : "text-fg-3")}>
              {resolution === null
                ? "Disabled until the conflict above has a resolution."
                : `Resolved: ${chosen?.label ?? ""}.`}
            </p>
            {/* Breaks after a separator only: see `slash-break.tsx` for why
                neither `break-all` nor a scroll was the right form. */}
            <p className="mt-3 border-t border-line pt-2 font-mono text-[11px] leading-relaxed text-fg-4">
              {slashBreak(
                "POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots/:snapshotId/apply",
              )}
            </p>
          </section>
        </div>
      </div>
    </IdeShell>
  );
};
