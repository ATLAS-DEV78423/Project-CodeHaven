import type { ReactNode } from "react";
import { GitPullRequest, MessageSquare, Monitor, Sparkles } from "lucide-react";
import NotificationStack, { type StackNotification } from "../../components/kokonut/notification-stack.tsx";
import { cn } from "../../lib/cn.ts";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Alert } from "../../ui/Alert.tsx";

interface Preference {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly on: boolean;
}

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

const glyph = (tone: string, icon: ReactNode) => (
  <span className={cn("grid size-8 place-items-center rounded-lg", tone)}>{icon}</span>
);

/** Example content, labelled as such: this page cannot read your notifications. */
const SAMPLE: readonly StackNotification[] = [
  { id: "s-1", app: "Reviews", title: "Review requested", body: "web-client · #412 — the diff is 3 files.", time: "now", icon: glyph("bg-violet-500 text-fg", <GitPullRequest className="size-4" />) },
  { id: "s-2", app: "Agents", title: "Lane finished", body: "refactor-auth · 4 tasks, 0 failures.", time: "12m", icon: glyph("bg-success text-ink-950", <Sparkles className="size-4" />) },
  { id: "s-3", app: "Comments", title: "Mentioned in a comment", body: "“@dev can you check the token rotation?”", time: "1h", icon: glyph("bg-ink-800 text-fg", <MessageSquare className="size-4" />) },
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

export const Notifications = () => (
  <SettingsShell section="notifications">
  <div className="mx-auto w-full max-w-[860px] px-6 py-10">
    <header>
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Account</p>
      <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.01em] text-fg">Notifications</h1>
      <p className="mt-2 max-w-[56ch] text-[13px] leading-relaxed text-fg-3">
        What reaches you, and how. None of it is configurable yet.
      </p>
    </header>

    <Alert className="mt-6">
      <span className="font-medium text-fg-2">Notification preferences have no route.</span>{" "}
      <code className="font-mono text-[11.5px] text-fg-2">PATCH /v1/account/notifications</code> does not
      exist, so every switch below is disabled and nothing is stored. What you see is the shape the settings
      will take, not a setting you have made.
    </Alert>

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
          Delivery needs a route of its own before any of these switches can hold a value.
        </p>
      </div>

      <aside className="rounded-[16px] border border-line bg-ink-850 p-5">
        <div className="flex items-center gap-2">
          <Monitor aria-hidden size={14} className="text-fg-4" />
          <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Digest preview</h2>
        </div>
        <div className="mt-4">
          <NotificationStack notifications={[...SAMPLE]} />
        </div>
        <p className="mt-4 text-[11.5px] leading-snug text-fg-4">
          Example content, not your notifications. Nothing on this page is yours yet.
        </p>
      </aside>
    </div>
  </div>
  </SettingsShell>
);
