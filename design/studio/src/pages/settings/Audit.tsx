import { Download, ScrollText } from "lucide-react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Alert } from "../../ui/Alert.tsx";

const WRITES: ReadonlyArray<{ action: string; where: string }> = [
  { action: "workspace.create", where: "a workspace is created" },
  { action: "member.add", where: "someone is added by id" },
  { action: "member.remove", where: "a member is removed" },
  { action: "invite.create", where: "a link is minted" },
  { action: "invite.revoke", where: "a link is revoked" },
  { action: "invite.accept", where: "an invitation is accepted" },
  { action: "repository.link", where: "a repository is linked or replaced" },
];

export const Audit = () => (
  <SettingsShell section="audit">
    <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Audit log</h1>
          <p className="mt-1.5 text-[12.5px] text-fg-3">
            Every write in acme-api is recorded. None of it can be read back yet.
          </p>
        </div>
        <button
          type="button"
          disabled
          title="needs GET /v1/workspaces/:id/audit"
          className="ring-focus inline-flex h-9 cursor-not-allowed items-center gap-2 rounded-[8px] border border-line px-3 text-[12.5px] text-fg-4 opacity-45"
        >
          <Download aria-hidden size={13} />
          Export
        </button>
      </header>

      <Alert tone="info" className="mt-4">
        This log has <strong className="font-medium">no read route</strong>. The recorder writes rows; no
        endpoint returns them, so this page shows no events rather than inventing a list.
      </Alert>

      <section className="mt-4 rounded-[16px] border border-line bg-ink-850">
        <div className="flex flex-col items-center px-6 py-10 text-center">
          <span aria-hidden className="grid h-11 w-11 place-items-center rounded-full bg-ink-800 text-fg-4">
            <ScrollText size={18} />
          </span>
          <h2 className="mt-3 text-[14px] font-semibold text-fg">Nothing to show, and that is the truth</h2>
          <p className="mt-1.5 max-w-[46ch] text-[12px] leading-relaxed text-fg-3">
            The rows are in the <code className="font-mono text-[11px] text-fg-2">audit_events</code> table,
            created by migration{" "}
            <code className="font-mono text-[11px] text-fg-2">0002</code>. Reading them needs a route that
            does not exist, so this surface stays empty until one does.
          </p>
          <p className="mt-2 text-[11px] text-fg-4">
            Needs <code className="font-mono text-[11px]">GET /v1/workspaces/:id/audit</code>.
          </p>
        </div>

        <div className="border-t border-line px-4 py-3">
          <h3 className="text-[11px] font-medium uppercase tracking-[0.07em] text-fg-4">
            What is written today
          </h3>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {WRITES.map((write) => (
              <li key={write.action} className="flex items-baseline gap-2 text-[11.5px] text-fg-3">
                <code className="shrink-0 font-mono text-[11px] text-fg-2">{write.action}</code>
                <span className="text-fg-4">{write.where}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  </SettingsShell>
);
