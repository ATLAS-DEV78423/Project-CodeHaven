import { useCallback, useEffect, useId, useState } from "react";
import { Copy, RotateCw, X } from "lucide-react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Alert } from "../../ui/Alert.tsx";
import { Badge } from "../../ui/Badge.tsx";
import { Button } from "../../ui/Button.tsx";
import { AnimatedList } from "../../components/magicui/animated-list.tsx";
import { CopyToast, announceCopy } from "../../components/kokonut/copy-toast.tsx";
import {
  createInvitation,
  readInvitations,
  regenerateInvitation,
  revokeInvitation,
  type CreatedInvitation,
  type InvitationRecord,
  type WorkspaceRole,
} from "../../lib/api.ts";
import { describe } from "../../lib/session.ts";

const HASHED =
  "the API keeps only a sha256 hash of the token, so this link cannot be shown again";

/** The expiry the form offers, in the route's own unit: an ISO instant. */
const EXPIRY_DAYS: Readonly<Record<string, number>> = {
  "1 day": 1,
  "7 days": 7,
  "30 days": 30,
};

const ROLES: readonly WorkspaceRole[] = ["editor", "commenter", "viewer"];

const day = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" });
};

const Select = ({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly options: readonly string[];
  readonly onChange: (value: string) => void;
}) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[12px] font-medium leading-none text-fg-2">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="ring-focus h-[46px] w-full rounded-[8px] border border-line bg-ink-780 px-3 text-sm text-fg transition-colors hover:bg-ink-770"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <p className="text-[12px] leading-snug text-fg-4">{hint}</p>
    </div>
  );
};

/**
 * One invitation, as `GET /v1/invitations` sends it.
 *
 * Exported because the page waits on a read a server render cannot perform, so
 * this is the half a fixture can pin: the role, the expiry, the counts the
 * server keeps, and the two actions that undo the token.
 */
export const InvitationRow = ({
  invitation,
  pending,
  onRegenerate,
  onRevoke,
}: {
  readonly invitation: InvitationRecord;
  readonly pending: boolean;
  readonly onRegenerate: () => void;
  readonly onRevoke: () => void;
}) => {
  const revoked = invitation.revokedAt !== undefined;
  const accepted = invitation.acceptedAt !== undefined;
  return (
    <div className="flex w-full flex-wrap items-center gap-2.5 rounded-[12px] border border-line bg-ink-850 px-3.5 py-3">
      <Badge>{invitation.role}</Badge>
      {revoked && <Badge tone="danger">revoked</Badge>}
      {accepted && <Badge tone="success">accepted</Badge>}
      <span className="text-[11.5px] text-fg-4">
        expires {day(invitation.expiresAt)} · {invitation.useCount} of {invitation.maxUses} used
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled
          title={HASHED}
          className="ring-focus inline-flex h-7 cursor-not-allowed items-center gap-1 rounded-[6px] border border-line px-2 text-[11.5px] text-fg-4 opacity-45"
        >
          <Copy aria-hidden size={11} />
          Copy link
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={onRegenerate}
          className="ring-focus inline-flex h-7 items-center gap-1 rounded-[6px] border border-line px-2 text-[11.5px] text-fg-2 transition-colors hover:bg-ink-800 hover:text-fg disabled:cursor-not-allowed disabled:opacity-45"
        >
          <RotateCw aria-hidden size={11} />
          Regenerate
        </button>
        <button
          type="button"
          disabled={pending || revoked}
          onClick={onRevoke}
          className="ring-focus inline-flex h-7 items-center gap-1 rounded-[6px] border border-danger/30 px-2 text-[11.5px] text-danger transition-colors hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <X aria-hidden size={11} />
          Revoke
        </button>
      </span>
    </div>
  );
};

export const Invitations = () => {
  const [rows, setRows] = useState<readonly InvitationRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [role, setRole] = useState<WorkspaceRole>("editor");
  const [expiry, setExpiry] = useState("7 days");
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  // The one value the route returns once. Held in memory for this render only:
  // nothing persists it, and a reload cannot bring it back.
  const [created, setCreated] = useState<CreatedInvitation | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    try {
      const answer = await readInvitations();
      setRows(answer.invitations);
      setLoadError(null);
    } catch (reason) {
      // A failed re-read is its own refusal: it must not be reported as the
      // change being refused when the change itself succeeded.
      setLoadError(describe(reason));
    }
  }, []);

  useEffect(() => {
    let live = true;
    readInvitations()
      .then((answer) => {
        if (live) setRows(answer.invitations);
      })
      .catch((reason: unknown) => {
        if (live) setLoadError(describe(reason));
      });
    return () => {
      live = false;
    };
  }, []);

  const copy = (value: string): void => {
    announceCopy(value, navigator.clipboard?.writeText(value));
  };

  const mint = async (): Promise<void> => {
    setCreating(true);
    setActionError(null);
    try {
      const days = EXPIRY_DAYS[expiry] ?? 7;
      const invitation = await createInvitation({
        role,
        expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
      });
      setCreated(invitation);
      await reload();
    } catch (reason) {
      setActionError(describe(reason));
    } finally {
      setCreating(false);
    }
  };

  const regenerate = async (invitationId: string): Promise<void> => {
    setPending(invitationId);
    setActionError(null);
    try {
      // The replacement's token travels once, exactly like a mint's.
      setCreated(await regenerateInvitation(invitationId));
      await reload();
    } catch (reason) {
      setActionError(describe(reason));
    } finally {
      setPending(null);
    }
  };

  const revoke = async (invitationId: string): Promise<void> => {
    setPending(invitationId);
    setActionError(null);
    try {
      await revokeInvitation(invitationId);
      await reload();
    } catch (reason) {
      setActionError(describe(reason));
    } finally {
      setPending(null);
    }
  };

  return (
    <SettingsShell section="invitations">
      <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
        <header>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Invitations</h1>
          <p className="mt-1.5 text-[12.5px] text-fg-3">
            An invitation is a link, not an email: the API mints a token, returns it once, and stores only
            its hash.
          </p>
        </header>

        {loadError !== null && (
          <Alert tone="error" className="mt-4">
            <span className="font-medium text-fg-2">The invitations could not be read.</span> {loadError}
          </Alert>
        )}

        {actionError !== null && (
          <Alert tone="error" className="mt-4">
            <span className="font-medium text-fg-2">The change did not happen.</span> {actionError}
          </Alert>
        )}

        <div className="mt-5 grid gap-3 lg:grid-cols-[1fr_360px]">
          <section className="rounded-[16px] border border-line bg-ink-850 p-4">
            <h2 className="text-[13px] font-semibold text-fg">New invitation</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Select
                label="Role"
                value={role}
                options={ROLES}
                onChange={(next) => setRole(next as WorkspaceRole)}
                hint="Owner is not offerable: a workspace has one owner."
              />
              <Select
                label="Expires in"
                value={expiry}
                options={Object.keys(EXPIRY_DAYS)}
                onChange={setExpiry}
                hint="The mint refuses a past expiry."
              />
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-[11.5px] leading-relaxed text-fg-4">
                Single use by default. The token travels once, in the response to this request.
              </p>
              <Button size="md" className="shrink-0" disabled={creating} onClick={() => void mint()}>
                {creating ? "Creating…" : "Create invitation"}
              </Button>
            </div>
          </section>

          <section className="rounded-[16px] border border-violet-500/25 bg-violet-500/[0.06] p-4">
            <h2 className="text-[13px] font-semibold text-fg">The newest token</h2>
            {created === null ? (
              <p className="mt-2.5 text-[11.5px] leading-relaxed text-fg-3">
                <strong className="font-medium text-fg">A token is shown once.</strong> It is returned only
                when an invitation is created or regenerated, so this page cannot show an earlier one.
              </p>
            ) : (
              <>
                <code className="mt-2.5 block break-all rounded-[8px] border border-line bg-ink-900 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-fg-2">
                  {created.token}
                </code>
                <div className="mt-2.5">
                  <Button size="md" icon={<Copy size={13} />} onClick={() => copy(created.token)}>
                    Copy token
                  </Button>
                  {/* The sentence sits under the button, not beside it: side by
                      side, the row was wider than this card and clipped. */}
                  <p className="mt-2 text-[11px] leading-relaxed text-fg-4">
                    This token is the invitation link. Paste it into the channel you already share.
                  </p>
                </div>
                <p className="mt-2.5 text-[11.5px] leading-relaxed text-fg-3">
                  <strong className="font-medium text-fg">Shown once.</strong> It is not stored —{" "}
                  {HASHED}.
                </p>
              </>
            )}
          </section>
        </div>

        <section className="mt-5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[13px] font-semibold text-fg">Invitations</h2>
            {rows !== null && (
              <span className="text-[11px] text-fg-4">
                {rows.length} {rows.length === 1 ? "link" : "links"}
              </span>
            )}
          </div>

          {rows === null ? (
            <p className="mt-2 px-1 text-[12px] leading-relaxed text-fg-4">Loading invitations…</p>
          ) : rows.length === 0 ? (
            <p className="mt-2 rounded-[12px] border border-line bg-ink-850 px-3.5 py-3 text-[11.5px] leading-relaxed text-fg-4">
              No invitations have been minted in this workspace yet.
            </p>
          ) : (
            <AnimatedList className="mt-2" delay={4000}>
              {rows.map((invitation) => (
                <InvitationRow
                  key={invitation.invitationId}
                  invitation={invitation}
                  pending={pending === invitation.invitationId}
                  onRegenerate={() => void regenerate(invitation.invitationId)}
                  onRevoke={() => void revoke(invitation.invitationId)}
                />
              ))}
            </AnimatedList>
          )}

          <p className="mt-2 px-1 text-[11px] leading-relaxed text-fg-4">
            Regenerate revokes the old token first, so the link already sent stops working. A row cannot
            copy its link back: {HASHED}.
          </p>
        </section>
      </div>
      <CopyToast />
    </SettingsShell>
  );
};
