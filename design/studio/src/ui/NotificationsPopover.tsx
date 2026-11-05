import { Bell } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import NotificationStack from "../components/kokonut/notification-stack.tsx";
import { readNotifications, resolveWorkspace, type NotificationRecord } from "../lib/api.ts";
import { ackNotification, applyRead, byUnreadThenNewest } from "../lib/notifications.ts";
import { describe } from "../lib/session.ts";
import { AckRefusal, notificationCard } from "./notification-card.tsx";

/**
 * The bell in the title bar, reading the same rows as the account page.
 *
 * The stack underneath it is the vendored one: cards peek, expand on focus or
 * hover, and a card asks to leave on its dismiss button or the Delete key. What
 * changed here is that the list is no longer the module's. The mock this
 * replaced carried a snapshot, a comment from a named person and a memory
 * proposal, and a violet dot that was lit whatever the server happened to hold —
 * so the count was never a count and the dot was never true. A notification
 * arrives as an id, a kind and a time, so the whole honest claim is: this many
 * rows of yours are unread, and here is what each one is waiting for.
 *
 * A dismiss is an ack, not a hide. The card leaves only if
 * `POST …/notifications/:id/read` succeeded, because a row that vanished on
 * screen while the server still counted it unread would come back on the next
 * read and quietly teach a person that the bell lies.
 */
export interface NotificationsPopoverProps {
  /**
   * Rows already read, for a render that cannot run the read.
   *
   * Same reason `Account` and the review queue have one: the tests render this
   * tree to a string, and an effect never fires in a string. `null` means "not
   * read yet", which the surface has to say out loud rather than draw.
   */
  readonly initial?: {
    readonly workspaceId: string;
    readonly rows: readonly NotificationRecord[];
  } | null;
}

export const NotificationsPopover = ({ initial = null }: NotificationsPopoverProps = {}) => {
  const [open, setOpen] = useState(false);
  const [workspaceId, setWorkspaceId] = useState(initial?.workspaceId ?? "");
  const [rows, setRows] = useState<readonly NotificationRecord[] | null>(initial?.rows ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ackError, setAckError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const active = await resolveWorkspace();
      if (active === null) {
        // Signed in with no workspace: there is no list to read, which is a state
        // the app has a page for, not a failure of this one.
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

  const unread = [...(rows ?? [])].filter((row) => row.readAt === null).sort(byUnreadThenNewest);
  const count = unread.length;

  const dismiss = async (notificationId: string): Promise<void> => {
    setAckError(null);
    try {
      // The one ack flow both surfaces use; the merge is the one the test runs.
      await ackNotification(workspaceId, notificationId, (id, readAt) => {
        setRows((current) => (current === null ? current : applyRead(current, id, readAt)));
      });
    } catch (reason) {
      setAckError(describe(reason));
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="ring-focus relative grid h-7 w-7 place-items-center rounded-[6px] text-fg-4 hover:bg-white/5 hover:text-fg-2"
      >
        <Bell size={14} />
        {count > 0 && (
          <span aria-hidden className="absolute right-1.5 top-1.5 h-[5px] w-[5px] rounded-full bg-violet-500" />
        )}
      </button>

      {open && (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Close notifications"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            role="dialog"
            aria-label="Notifications"
            onKeyDown={(event) => {
              if (event.key === "Escape") setOpen(false);
            }}
            className="pop-shadow absolute right-0 top-9 z-50 w-[352px] rounded-[14px] border border-line bg-ink-850 p-3"
          >
            {rows === null ? (
              <p className="py-6 text-center text-sm text-fg-3">Loading your notifications…</p>
            ) : rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-fg-3">
                Nothing is waiting. A memory proposal that needs your decision arrives here as soon as one
                is made.
              </p>
            ) : count === 0 ? (
              <p className="py-6 text-center text-sm text-fg-3">
                Nothing unread. Marked rows stay on the notifications page.
              </p>
            ) : (
              <NotificationStack
                notifications={unread.map(notificationCard)}
                onDismiss={(id) => {
                  void dismiss(id);
                }}
              />
            )}

            {loadError !== null && (
              <p aria-live="assertive" className="mt-2 text-[11.5px] leading-snug text-danger">
                Not read — the server refused: {loadError}
              </p>
            )}

            {ackError !== null && <AckRefusal message={ackError} className="mt-2" />}

            <p className="mt-2 border-t border-line pt-2 text-[11px] leading-relaxed text-fg-4">
              In-app only. Email and desktop delivery have no route yet.
            </p>
          </div>
        </>
      )}
    </div>
  );
};
