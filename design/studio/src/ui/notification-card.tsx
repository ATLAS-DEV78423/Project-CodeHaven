import { Inbox, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import type { StackNotification } from "../components/kokonut/notification-stack.tsx";
import type { NotificationRecord } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { notificationSentence, notificationTime } from "../lib/notifications.ts";

/**
 * How a notification row looks, written once.
 *
 * `lib/notifications.ts` already holds the one wording a row gets; this holds
 * the one picture that goes with it. The split is by what needs JSX, not by
 * convenience. It exists because two surfaces paint the same rows — the bell in
 * the editor's title bar and the account page — and a card that looks different
 * depending on which one rendered it is two answers about the same event.
 */

const glyph = (tone: string, icon: ReactNode) => (
  <span className={cn("grid size-8 place-items-center rounded-lg", tone)}>{icon}</span>
);

/**
 * The row's mark, chosen by the sentence the kind produces.
 *
 * `Memory` is the only kind the wire carries today, so the second branch is not
 * a category of notification — it is the fallback for a kind this build does not
 * know, which is exactly when a mark has to stay neutral instead of implying one.
 */
export const rowGlyph = (app: string): ReactNode =>
  app === "Memory"
    ? glyph("bg-violet-500 text-ink-950", <Sparkles aria-hidden className="size-4" />)
    : glyph("bg-ink-800 text-fg", <Inbox aria-hidden className="size-4" />);

/**
 * A row as the vendored stack's card.
 *
 * The body is the sentence this front end writes for the kind, never content
 * from the record the notification only points at: a row carries `subjectId`,
 * and the statement behind it is readable only through the route that
 * authorizes reading memory.
 */
export const notificationCard = (row: NotificationRecord): StackNotification => {
  const said = notificationSentence(row);
  return {
    id: row.notificationId,
    app: said.app,
    title: said.title,
    body: said.body,
    time: notificationTime(row.createdAt),
    icon: rowGlyph(said.app),
  };
};

/**
 * The line an ack that did not land gets, written once for both surfaces.
 *
 * The account page's row and the title-bar bell refuse an ack the same way and
 * must say it in the same words — this is the sentence that tells a person the
 * row is still unread on the server, so two phrasings would be two answers
 * about one event. `className` places it in each surface's box; the words are
 * not overridable.
 */
export const AckRefusal = ({
  message,
  className,
}: {
  readonly message: string;
  readonly className?: string;
}) => (
  <p aria-live="assertive" className={cn("text-[11.5px] leading-snug text-danger", className)}>
    Still unread — the server refused the ack: {message}
  </p>
);
