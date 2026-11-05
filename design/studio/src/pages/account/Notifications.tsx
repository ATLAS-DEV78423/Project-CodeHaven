import { useCallback, useEffect, useState } from "react";
import { Monitor } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Alert } from "../../ui/Alert.tsx";
import { Button } from "../../ui/Button.tsx";
import { AckRefusal, rowGlyph } from "../../ui/notification-card.tsx";
import { readNotifications, resolveWorkspace, type NotificationRecord } from "../../lib/api.ts";
import {
  ackNotification,
  applyRead,
  byUnreadThenNewest,
  notificationSentence,
  notificationTime,
} from "../../lib/notifications.ts";
import { describe } from "../../lib/session.ts";

interface Preference {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly on: boolean;
}

/**
 * The settings this page would offer, if there were a route for them.
 *
 * They stay here, disabled, and the page says why: `PATCH /v1/account/
 * notifications` does not exist, so nothing below is stored. This is not a list
 * of notifications and does not pretend to be one — the real rows are the
 * section under it, which is read from the server.
 */
const GROUPS: ReadonlyArray<{ readonly title: string; readonly rows: readonly Preference[] }> = [
  {
    title: "What we would tell you about",
    rows: [
      { id: "review", label: "Review requested", detail: "Someone asks you to look at a change.", on: true },
      { id: "mention", label: "Mentions", detail: "Your name appears in a comment or a review.", on: true },
      { id: "agent", label: "Agent runs", detail: "A lane finishes, fails or needs an approval.", on: false },
    ],
  },
  {
    title: "Where it would arrive",
    rows: [
      { id: "email", label: "Email digest", detail: "One summary a day, at 09:00 in your timezone.", on: true },
      { id: "desktop", label: "Desktop notifications", detail: "Only while the studio is open.", on: false },
    ],
  },
];

const Toggle = ({ id, label, detail, on }: Preference) => (
  <div className="flex items-start justify-between gap-4 py-3">
    <div className="min-w-0">
      <p className="text-[13px] font-medium text-fg-2">{label}</p>
      <p className="mt-0.5 text-[11.5px] leading-snug text-fg-4">{detail}</p>
    </div>
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={on}
      aria-label={label}
      disabled
      className={cn(
        "ring-focus relative mt-0.5 h-5 w-9 shrink-0 cursor-not-allowed rounded-full border opacity-50",
        on ? "border-violet-500/40 bg-violet-500/25" : "border-line bg-ink-800",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-1/2 size-3.5 -translate-y-1/2 rounded-full",
          on ? "left-[18px] bg-violet-300" : "left-[2px] bg-fg-4",
        )}
      />
    </button>
  </div>
);

export interface NotificationRowProps {
  readonly notification: NotificationRecord;
  readonly workspaceId: string;
  /** Reports the read time the server set, so the list keeps one copy of the row. */
  readonly onRead: (notificationId: string, readAt: string | null) => void;
}

interface AckRowInput {
  readonly notification: NotificationRecord;
  readonly workspaceId: string;
  readonly onRead: (notificationId: string, readAt: string | null) => void;
}

/**
 * The row's ack, as its button runs it — the shared flow with the row's own
 * record bound in.
 *
 * `NotificationRow`'s "Mark read" is exactly this call, so the test runs the
 * same path the button does: the row's own `notificationId` in the request,
 * the server's answer out through `onRead`, and a refusal thrown before
 * anything is reported. Extracted for the review flow — a full DOM is not
 * needed to see that an ack posts the right row.
 */
export const ackRow = ({ notification, workspaceId, onRead }: AckRowInput): Promise<NotificationRecord> =>
  ackNotification(workspaceId, notification.notificationId, onRead);

/**
 * One notification, and the ack that closes it.
 *
 * Exported because a server render never runs the read, so this is the half that
 * can be asserted at all — and it is the half with the claims in it: what the
 * row says, when it says the row arrived, and what happens when the ack is
 * refused.
 *
 * An ack is `POST …/notifications/:notificationId/read`, and the answer carries
 * the row with the server's `readAt`. The row paints that, not a local
 * "clicked" flag: an unacknowledged row that looks acknowledged on one screen and
 * unread on the next is how a notification gets lost.
 */
export const NotificationRow = ({ notification, workspaceId, onRead }: NotificationRowProps) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const said = notificationSentence(notification);
  const unread = notification.readAt === null;

  const ack = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await ackRow({ notification, workspaceId, onRead });
    } catch (reason) {
      setError(describe(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="flex items-start gap-3 py-3">
      <span aria-hidden className="mt-0.5 shrink-0">{rowGlyph(said.app)}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] font-medium text-fg">{said.title}</span>
        <span className="mt-0.5 block text-[11.5px] leading-snug text-fg-3">{said.body}</span>
        <span className="mt-1 block text-[11px] text-fg-4">
          {/* The row's own time, and the only state word the server's field
              supports: `readAt` is a timestamp or null. */}
          {notificationTime(notification.createdAt)}
          {notification.readAt !== null && ` · read ${notificationTime(notification.readAt)}`}
        </span>
      </span>
      {unread ? (
        <Button size="md" variant="secondary" disabled={saving} onClick={() => void ack()}>
          {saving ? "Marking…" : "Mark read"}
        </Button>
      ) : (
        <span className="shrink-0 self-center text-[11px] text-fg-4">Read</span>
      )}
      {error !== null && <AckRefusal message={error} className="w-full" />}
    </li>
  );
};

/**
 * The rows this page was given, or the reason it has none.
 *
 * `null` is "not read yet" and says so. The mock this replaced — three example
 * cards labelled as examples — showed a review request, a finished lane and a
 * mention, none of which the server had ever said about anybody, and a person
 * who opened this page looking for one of them was looking at a picture.
 */
export interface NotificationsProps {
  readonly initial?: {
    readonly workspaceId: string;
    readonly rows: readonly NotificationRecord[];
  } | null;
}

export const Notifications = ({ initial = null }: NotificationsProps = {}) => {
  const [rows, setRows] = useState<readonly NotificationRecord[] | null>(initial?.rows ?? null);
  const [workspaceId, setWorkspaceId] = useState<string>(initial?.workspaceId ?? "");
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const active = await resolveWorkspace();
      if (active === null) {
        setRows([]);
        return;
      }
      setWorkspaceId(active.workspaceId);
      const answer = await readNotifications(active.workspaceId);
      setRows(answer.notifications);
    } catch (reason) {
      setLoadError(describe(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = (notificationId: string, readAt: string | null): void => {
    setRows((current) =>
      current === null ? current : applyRead(current, notificationId, readAt),
    );
  };

  const ordered = [...(rows ?? [])].sort(byUnreadThenNewest);
  const unreadCount = ordered.filter((entry) => entry.readAt === null).length;

  return (
    <SettingsShell section="notifications">
    <div className="mx-auto w-full max-w-[860px] px-6 py-10">
      <header>
        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Account</p>
        <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.01em] text-fg">Notifications</h1>
        <p className="mt-2 max-w-[56ch] text-[13px] leading-relaxed text-fg-3">
          What reaches you, and how. The list is read from this workspace; the choices below are not
          configurable yet.
        </p>
      </header>

      <Alert className="mt-6">
        <span className="font-medium text-fg-2">Notification preferences have no route.</span>{" "}
        <code className="font-mono text-[11.5px] text-fg-2">PATCH /v1/account/notifications</code> does not
        exist, so every switch below is disabled and nothing is stored. What you see is the shape the settings
        will take, not a setting you have made. The list on the right is the opposite: it is yours, read now.
      </Alert>

      {loadError !== null && (
        <Alert className="mt-4">
          <span className="font-medium text-fg-2">Your notifications could not be read.</span> {loadError}
        </Alert>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-4">
          {GROUPS.map((group) => (
            <section key={group.title} className="rounded-[16px] border border-line bg-ink-850 px-5 py-4">
              <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">{group.title}</h2>
              <div className="mt-1 divide-y divide-line">
                {group.rows.map((row) => (
                  <Toggle key={row.id} {...row} />
                ))}
              </div>
            </section>
          ))}
          <p className="px-1 text-[11.5px] leading-snug text-fg-4">
            Delivery needs a route of its own before any of these switches can hold a value. Today a
            notification exists in one place only: this list, and the bell in the editor's title bar.
          </p>
        </div>

        <aside className="rounded-[16px] border border-line bg-ink-850 p-5">
          <div className="flex items-center gap-2">
            <Monitor aria-hidden size={14} className="text-fg-4" />
            <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Your notifications</h2>
            {rows !== null && (
              <span className="ml-auto text-[11px] tabular-nums text-fg-4">
                {unreadCount === 0 ? "none unread" : `${unreadCount} unread`}
              </span>
            )}
          </div>

          {rows === null ? (
            <p className="mt-4 text-[12px] leading-relaxed text-fg-3">Loading your notifications…</p>
          ) : rows.length === 0 ? (
            <p className="mt-4 text-[12px] leading-relaxed text-fg-3">
              Nothing is waiting. A memory proposal that needs your decision arrives here, and in the
              editor's bell, as soon as one is made.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {ordered.map((row) => (
                <NotificationRow key={row.notificationId} notification={row} workspaceId={workspaceId} onRead={markRead} />
              ))}
            </ul>
          )}

          <p className="mt-4 border-t border-line pt-3 text-[11.5px] leading-snug text-fg-4">
            A row names what is waiting and where it is. It carries no content: the memory's statement is
            behind the route that authorizes reading it, and the list does not.
          </p>
        </aside>
      </div>
    </div>
    </SettingsShell>
  );
};
