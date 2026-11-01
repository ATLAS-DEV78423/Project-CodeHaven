import { useCallback, useEffect, useId, useState } from "react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Alert } from "../../ui/Alert.tsx";
import { Badge } from "../../ui/Badge.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/Field.tsx";
import TeamSelector from "../../components/kokonut/team-selector.tsx";
import SlideToConfirm from "../../components/kokonut/slide-to-confirm.tsx";
import { cn } from "../../lib/cn.ts";
import {
  changeMemberRole,
  readMembers,
  resolveWorkspace,
  type ActiveWorkspace,
  type Member,
  type WorkspaceRole,
} from "../../lib/api.ts";
import { describe } from "../../lib/session.ts";

const ROLE_TONE: Record<WorkspaceRole, "violet" | "neutral"> = {
  owner: "violet",
  editor: "neutral",
  commenter: "neutral",
  viewer: "neutral",
};

/**
 * The roles a change may name.
 *
 * `owner` is absent because the route refuses it: a workspace has exactly one
 * owner, set when it is created, and a transfer is a different operation this
 * API does not have. Offering it in a dropdown would produce a 400 the person
 * could not have avoided.
 */
const ASSIGNABLE = ["editor", "commenter", "viewer"] as const;

const ROLE_NOTE: Record<(typeof ASSIGNABLE)[number], string> = {
  editor: "Can push, comment and run sessions.",
  commenter: "Can comment and review, but not push.",
  viewer: "Can read everything and change nothing.",
};

const initials = (name: string): string =>
  name
    .split(" ")
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

const joined = (value: string | null): string => {
  if (value === null) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en", { month: "short", day: "numeric" });
};

/** One row's role control. Separate from the row so its pending state is its own. */
const RoleControl = ({
  member,
  workspaceId,
  canChange,
  onChanged,
}: {
  readonly member: Member;
  readonly workspaceId: string;
  readonly canChange: boolean;
  readonly onChanged: (role: WorkspaceRole) => void;
}) => {
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The owner's role is not editable, and a non-owner may not edit anyone's.
  // Both are stated on the control rather than only enforced by the server, so
  // the reason is visible instead of arriving as a 403 after a click.
  const reason = member.role === "owner" ? "A workspace has one owner." : canChange ? null : "Only an owner can change a role.";

  const change = async (next: string): Promise<void> => {
    if (next === member.role) return;
    setSaving(true);
    setError(null);
    try {
      const answer = await changeMemberRole(
        workspaceId,
        member.userId,
        next as Exclude<WorkspaceRole, "owner">,
      );
      // The server's answer, not the value picked: it is the authority on what
      // was stored, and a mismatch would otherwise stay invisible.
      onChanged(answer.role);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setSaving(false);
    }
  };

  if (reason !== null) {
    return (
      <span className="inline-flex items-center gap-2">
        <Badge tone={ROLE_TONE[member.role]}>{member.role}</Badge>
        <span className="text-[11px] text-fg-4" title={reason}>
          {saving ? "Saving…" : "fixed"}
        </span>
      </span>
    );
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span className="inline-flex items-center gap-2">
        <label htmlFor={id} className="sr-only">
          Role for {member.displayName ?? member.userId}
        </label>
        <select
          id={id}
          value={member.role}
          disabled={saving}
          onChange={(event) => void change(event.target.value)}
          title={ROLE_NOTE[member.role as (typeof ASSIGNABLE)[number]]}
          className="ring-focus h-7 rounded-[6px] border border-line bg-ink-780 px-1.5 text-[11.5px] text-fg transition-colors hover:bg-ink-770 disabled:opacity-60"
        >
          {/* A current value that is not assignable still has to render, or the
              select would silently show a role the member does not hold. */}
          {!ASSIGNABLE.includes(member.role as (typeof ASSIGNABLE)[number]) && (
            <option value={member.role}>{member.role}</option>
          )}
          {ASSIGNABLE.map((role) => (
            <option key={role} value={role}>
              {role}
            </option>
          ))}
        </select>
        {saving && <span className="text-[11px] text-fg-4">Saving…</span>}
      </span>
      {error !== null && <span className="max-w-[220px] text-right text-[11px] leading-snug text-danger">{error}</span>}
    </span>
  );
};

/**
 * One row of the roster.
 *
 * Exported because it is the part with behaviour worth pinning — a role control
 * that knows why it is fixed, and a removal that asks for a gesture — and the
 * page around it now waits on a read that a server render cannot perform. A
 * fixture here tests the row's own truth without a DOM.
 */
export const MemberRow = ({
  member,
  workspaceId,
  canChange,
  isYou,
  open,
  onToggle,
  onRoleChanged,
}: {
  readonly member: Member;
  readonly workspaceId: string;
  readonly canChange: boolean;
  readonly isYou: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onRoleChanged: (role: WorkspaceRole) => void;
}) => {
  const name = member.displayName ?? "Unnamed";
  const since = joined(member.joinedAt);

  return (
    <li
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
          {initials(name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-fg">
            {name}
            {isYou && <span className="ml-1.5 text-[11px] font-normal text-fg-4">you</span>}
          </span>
          <span className="block truncate text-[11.5px] text-fg-4">
            {member.email ?? member.userId}
            {since !== "" && ` · joined ${since}`}
          </span>
        </span>
        <RoleControl
          member={member}
          workspaceId={workspaceId}
          canChange={canChange}
          onChanged={onRoleChanged}
        />
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="ring-focus inline-flex h-7 shrink-0 items-center rounded-[6px] border border-danger/30 px-2.5 text-[11.5px] text-danger transition-colors hover:bg-danger/10"
        >
          Remove
        </button>
      </div>

      {open && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-[11.5px] leading-relaxed text-fg-3">
            Removing {name} ends their access at once. The API's remove cannot be undone, so it is not a
            click: drag the handle and slide it the whole way. This gesture is still a mock — it is not
            wired to the remove route yet.
          </p>
          <div className="mt-2.5">
            <SlideToConfirm
              label={`Slide to remove ${name}`}
              confirmingLabel="Removing"
              doneLabel="Removed"
            />
          </div>
        </div>
      )}
    </li>
  );
};

export const Members = () => {
  const [active, setActive] = useState<ActiveWorkspace | null>(null);
  const [members, setMembers] = useState<readonly Member[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const workspace = await resolveWorkspace();
      setActive(workspace);
      if (workspace === null) {
        setMembers([]);
        return;
      }
      const roster = await readMembers(workspace.workspaceId);
      setMembers(roster.members);
    } catch (failure) {
      setLoadError(describe(failure));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setRole = (userId: string, role: WorkspaceRole): void => {
    setMembers((current) =>
      current === null ? current : current.map((entry) => (entry.userId === userId ? { ...entry, role } : entry)),
    );
  };

  const canChange = active?.role === "owner";
  const count = members?.length ?? 0;
  const people = count === 1 ? "One person can reach" : `${count} people can reach`;

  return (
    <SettingsShell section="members">
      <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
        <header>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Members</h1>
          <p className="mt-1.5 text-[12.5px] text-fg-3">
            {members === null
              ? "Loading the roster…"
              : active === null
                ? "No workspace yet. Create one to invite people into it."
                : `${people} ${active.name}. A role decides what each one can do.`}
          </p>
        </header>

        {loadError !== null && (
          <Alert className="mt-4">
            <span className="font-medium text-fg-2">The roster could not be read.</span> {loadError}
          </Alert>
        )}

        <div className="mt-5 grid gap-3 lg:grid-cols-[1fr_320px]">
          <section className="rounded-[16px] border border-line bg-ink-850 p-4">
            <h2 className="text-[13px] font-semibold text-fg">Add someone</h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-fg-4">
              The route takes a <code className="font-mono text-[11px] text-fg-2">userId</code>, not an
              address: there is no lookup for an email. Owner is refused — a workspace has one owner, set
              when it is created. This control is still a mock; an invitation is the way in for someone
              who has no id yet.
            </p>
            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-end">
              <Field
                label="User ID"
                placeholder="00000000-0000-0000-0000-000000000000"
                className="flex-1"
                hint="A UUID. An invitation is the way in for someone who has no id yet."
              />
              <Button size="md" variant="secondary" className="shrink-0" disabled>
                Add member
              </Button>
            </div>
          </section>

          <div className="flex flex-col">
            <TeamSelector
              label="Seats in use"
              members={(members ?? []).map(({ userId, displayName }) => ({
                id: userId,
                name: displayName ?? userId.slice(0, 8),
              }))}
              min={count}
              max={count}
              defaultValue={count}
            />
            <p className="mt-2 px-1 text-[11px] leading-relaxed text-fg-4">
              A read-out, not a seat purchase: membership changes here go through removal or an
              invitation.
            </p>
          </div>
        </div>

        <p className="mt-5 rounded-[10px] border border-line bg-ink-800 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-fg-3">
          {canChange
            ? "A role change is written to the membership and to the member's sessions at once, so a demotion takes effect on their next request rather than at their next sign-in."
            : "Role changes need an owner. You can read the roster; the controls below are fixed for your role."}
        </p>

        <ul className="mt-3 flex flex-col gap-1.5">
          {(members ?? []).map((member) => (
            <MemberRow
              key={member.userId}
              member={member}
              workspaceId={active?.workspaceId ?? ""}
              canChange={canChange}
              isYou={member.userId === active?.userId}
              open={pending === member.userId}
              onToggle={() => setPending(pending === member.userId ? null : member.userId)}
              onRoleChanged={(role) => setRole(member.userId, role)}
            />
          ))}
        </ul>

        {members !== null && members.length === 0 && active !== null && (
          <p className="mt-3 rounded-[12px] border border-line bg-ink-850 px-3.5 py-3 text-[11.5px] text-fg-4">
            The roster came back empty, which should not happen for a workspace you are a member of.
          </p>
        )}
      </div>
    </SettingsShell>
  );
};
