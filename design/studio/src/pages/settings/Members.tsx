import { useState } from "react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Badge } from "../../ui/Badge.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/Field.tsx";
import TeamSelector from "../../components/kokonut/team-selector.tsx";
import SlideToConfirm from "../../components/kokonut/slide-to-confirm.tsx";
import { cn } from "../../lib/cn.ts";

type Role = "owner" | "editor" | "commenter" | "viewer";

const ROLE_TONE: Record<Role, "violet" | "neutral"> = {
  owner: "violet",
  editor: "neutral",
  commenter: "neutral",
  viewer: "neutral",
};

const MEMBERS: ReadonlyArray<{ id: string; name: string; email: string; role: Role; since: string }> = [
  { id: "m-1", name: "John Doe", email: "john@acme.dev", role: "owner", since: "Aug 14" },
  { id: "m-2", name: "Ada Lovelace", email: "ada@acme.dev", role: "editor", since: "Sep 2" },
  { id: "m-3", name: "Grace Hopper", email: "grace@acme.dev", role: "editor", since: "Sep 19" },
  { id: "m-4", name: "Katherine Johnson", email: "katherine@acme.dev", role: "commenter", since: "Oct 11" },
];

const ROLE_ROUTE = "needs POST /v1/workspaces/:id/members/:userId/role";

const initials = (name: string): string =>
  name
    .split(" ")
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

export const Members = () => {
  const [pending, setPending] = useState<string | null>(null);

  return (
    <SettingsShell section="members">
      <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
        <header>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Members</h1>
          <p className="mt-1.5 text-[12.5px] text-fg-3">
            Four people can reach acme-api. A role decides what each one can do.
          </p>
        </header>

        <div className="mt-5 grid gap-3 lg:grid-cols-[1fr_320px]">
          <section className="rounded-[16px] border border-line bg-ink-850 p-4">
            <h2 className="text-[13px] font-semibold text-fg">Add someone</h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-fg-4">
              The route takes a <code className="font-mono text-[11px] text-fg-2">userId</code>, not an
              address: there is no lookup for an email. Owner is refused — a workspace has one owner, set
              when it is created.
            </p>
            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-end">
              <Field
                label="User ID"
                placeholder="00000000-0000-0000-0000-000000000000"
                className="flex-1"
                hint="A UUID. An invitation is the way in for someone who has no id yet."
              />
              <Button size="md" variant="secondary" className="shrink-0">
                Add member
              </Button>
            </div>
          </section>

          <div className="flex flex-col">
            <TeamSelector
              label="Seats in use"
              members={MEMBERS.map(({ id, name }) => ({ id, name }))}
              min={MEMBERS.length}
              max={MEMBERS.length}
              defaultValue={MEMBERS.length}
            />
            <p className="mt-2 px-1 text-[11px] leading-relaxed text-fg-4">
              A read-out, not a seat purchase: membership changes here go through removal or an
              invitation.
            </p>
          </div>
        </div>

        <p className="mt-5 rounded-[10px] border border-line bg-ink-800 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-fg-3">
          Role change is disabled everywhere below — {ROLE_ROUTE}, a route the API does not have. Removal
          is irreversible on the server, so it asks for a gesture: open Remove and slide the handle.
        </p>

        <ul className="mt-3 flex flex-col gap-1.5">
          {MEMBERS.map((member) => {
            const open = pending === member.id;
            return (
              <li
                key={member.id}
                className={cn(
                  "rounded-[12px] border px-3.5 py-3 transition-colors",
                  open ? "border-danger/30 bg-danger/[0.04]" : "border-line bg-ink-850",
                )}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    aria-hidden
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink-800 text-[11px] font-medium text-fg-2"
                  >
                    {initials(member.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-fg">{member.name}</span>
                    <span className="block truncate text-[11.5px] text-fg-4">
                      {member.email} · joined {member.since}
                    </span>
                  </span>
                  <Badge tone={ROLE_TONE[member.role]}>{member.role}</Badge>
                  <button
                    type="button"
                    disabled
                    title={ROLE_ROUTE}
                    className="ring-focus inline-flex h-7 shrink-0 cursor-not-allowed items-center rounded-[6px] border border-line px-2.5 text-[11.5px] text-fg-4 opacity-45"
                  >
                    Change role
                  </button>
                  <button
                    type="button"
                    onClick={() => setPending(open ? null : member.id)}
                    aria-expanded={open}
                    className="ring-focus inline-flex h-7 shrink-0 items-center rounded-[6px] border border-danger/30 px-2.5 text-[11.5px] text-danger transition-colors hover:bg-danger/10"
                  >
                    Remove
                  </button>
                </div>

                {open && (
                  <div className="mt-3 border-t border-line pt-3">
                    <p className="text-[11.5px] leading-relaxed text-fg-3">
                      Removing {member.name} ends their access at once. The API's remove cannot be undone,
                      so it is not a click: drag the handle and slide it the whole way.
                    </p>
                    <div className="mt-2.5">
                      <SlideToConfirm
                        label={`Slide to remove ${member.name}`}
                        confirmingLabel="Removing"
                        doneLabel="Removed"
                      />
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </SettingsShell>
  );
};
