import { useEffect, useState } from "react";
import { Download, ScrollText } from "lucide-react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Alert } from "../../ui/Alert.tsx";
import { Badge } from "../../ui/Badge.tsx";
import {
  readActivity,
  resolveWorkspace,
  type ActiveWorkspace,
  type ActivityEntry,
} from "../../lib/api.ts";
import { describe } from "../../lib/session.ts";

const when = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

/**
 * One event, as `GET /v1/workspaces/:id/activity` sends it.
 *
 * Exported because the page waits on a read a server render cannot perform, so
 * this is the half a fixture can pin. `payload` is carried whole on the wire
 * and is deliberately not printed here: it is constrained to codes and one
 * bounded summary upstream, and this client does not read into it.
 */
export const ActivityRow = ({ event }: { readonly event: ActivityEntry }) => (
  <li className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 border-b border-line px-4 py-2.5 last:border-b-0">
    <span className="font-mono text-[11px] tabular-nums text-fg-4">#{event.workspaceSequence}</span>
    <Badge>{event.type}</Badge>
    <code className="break-all font-mono text-[11px] text-fg-3">{event.actorId}</code>
    <span className="text-[11px] text-fg-4">{when(event.occurredAt)}</span>
    {event.sessionId !== undefined && (
      <code className="break-all font-mono text-[11px] text-fg-4">session {event.sessionId}</code>
    )}
    {event.laneId !== undefined && (
      <code className="break-all font-mono text-[11px] text-fg-4">lane {event.laneId}</code>
    )}
  </li>
);

/**
 * The workspace's activity log.
 *
 * The read is the log itself — the same durable event stream the rest of the
 * app replays — not a separate audit table. A page that listed event kinds it
 * expected to see would be inventing rows; this one lists the ones the server
 * returns, and says so when there are none.
 */
export const Audit = () => {
  const [active, setActive] = useState<ActiveWorkspace | null>(null);
  const [events, setEvents] = useState<readonly ActivityEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    resolveWorkspace()
      .then(async (workspace) => {
        if (!live) return;
        setActive(workspace);
        if (workspace === null) {
          setEvents([]);
          return;
        }
        const answer = await readActivity(workspace.workspaceId);
        if (live) setEvents(answer.events);
      })
      .catch((reason: unknown) => {
        if (live) setLoadError(describe(reason));
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <SettingsShell section="audit">
      <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Audit log</h1>
            <p className="mt-1.5 text-[12.5px] text-fg-3">
              {active === null
                ? "The workspace's activity events, as the server recorded them."
                : `Every event recorded in ${active.name}, read from the workspace's activity log.`}
            </p>
          </div>
          <button
            type="button"
            disabled
            title="There is no export route."
            className="ring-focus inline-flex h-9 cursor-not-allowed items-center gap-2 rounded-[8px] border border-line px-3 text-[12.5px] text-fg-4 opacity-45"
          >
            <Download aria-hidden size={13} />
            Export
          </button>
        </header>

        {loadError !== null && (
          <Alert tone="error" className="mt-4">
            <span className="font-medium text-fg-2">The activity log could not be read.</span> {loadError}
          </Alert>
        )}

        <section className="mt-4 overflow-hidden rounded-[16px] border border-line bg-ink-850">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.07em] text-fg-4">Events</h2>
            {events !== null && (
              <span className="text-[11px] text-fg-4">
                {events.length} {events.length === 1 ? "event" : "events"} in this page
              </span>
            )}
          </div>

          {events === null ? (
            <p className="px-4 py-6 text-[12px] leading-relaxed text-fg-4">Loading the activity log…</p>
          ) : events.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-10 text-center">
              <span aria-hidden className="grid h-11 w-11 place-items-center rounded-full bg-ink-800 text-fg-4">
                <ScrollText size={18} />
              </span>
              <h2 className="mt-3 text-[14px] font-semibold text-fg">No events yet</h2>
              <p className="mt-1.5 max-w-[46ch] text-[12px] leading-relaxed text-fg-3">
                Nothing has been recorded in this workspace. A write appears here once the server has
                recorded its event.
              </p>
            </div>
          ) : (
            <ul>
              {events.map((event) => (
                <ActivityRow key={event.eventId} event={event} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </SettingsShell>
  );
};
