import { useEffect, useState } from "react";
import { Bell, ChevronRight, KeyRound, MonitorSmartphone } from "lucide-react";
import AvatarPicker, { type AvatarValue } from "../../components/kokonut/avatar-picker.tsx";
import { navigate } from "../../lib/router.ts";
import { readAccount, updateAccount, type Account as AccountRecord } from "../../lib/api.ts";
import { describe } from "../../lib/session.ts";
import { Alert } from "../../ui/Alert.tsx";
import { Badge } from "../../ui/Badge.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/Field.tsx";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";

const ELSEWHERE = [
  { href: "/account/password", label: "Password", detail: "Rotate the credential that signs you in", icon: KeyRound },
  { href: "/account/devices", label: "Devices", detail: "Every session, and the ones you do not recognise", icon: MonitorSmartphone },
  { href: "/account/notifications", label: "Notifications", detail: "What we would send you, and where", icon: Bell },
] as const;

/**
 * The profile the page starts from.
 *
 * `null` — the default — means "not read yet": the page shows its loading state
 * and the read below fills it in. A record here is one the server has already
 * said, so the page can show it on the first paint instead of an empty form.
 *
 * It is also the only way the loaded state can be pinned in this tree: the
 * studio renders to a string (`test/render.tsx`), and a server render never
 * runs the effect that reads the profile — so a page that fell back to a name
 * it made up would look exactly like a page that is still loading.
 */
export interface AccountProps {
  readonly initial?: AccountRecord | null;
}

/**
 * The profile form.
 *
 * Three states, and the page says which one it is in rather than looking
 * identical in all of them: loading, loaded, and failed. A form that renders
 * empty fields while the read is in flight invites a person to type over data
 * they cannot see yet.
 *
 * The address is read-only and that is not a gap in the UI: `PATCH /v1/account`
 * takes `displayName` only, because changing an address needs a verification
 * step the API does not have. Showing an editable box for it would be a promise
 * the server cannot keep.
 */
export const Account = ({ initial = null }: AccountProps = {}) => {
  const [preview, setPreview] = useState<AvatarValue | null>(null);
  const [record, setRecord] = useState<AccountRecord | null>(initial);
  const [name, setName] = useState(initial?.displayName ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    readAccount()
      .then((account) => {
        if (!live) return;
        setRecord(account);
        setName(account.displayName ?? "");
      })
      .catch((reason: unknown) => {
        if (live) setLoadError(describe(reason));
      });
    return () => {
      live = false;
    };
  }, []);

  const dirty = record !== null && name.trim() !== (record.displayName ?? "");
  const empty = name.trim() === "";

  const save = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await updateAccount(name.trim());
      // The server trims and is the authority on the stored value, so the field
      // is reset from the answer rather than from what was typed. The answer
      // may carry no name at all — the route answers `displayName: string |
      // null` — so it is read as the empty string here rather than as a null
      // the field would then have to trim.
      setName(updated.displayName ?? "");
      setRecord((current) => (current === null ? current : { ...current, displayName: updated.displayName }));
      setSaved(true);
    } catch (reason) {
      setError(describe(reason));
    } finally {
      setSaving(false);
    }
  };

  const shown = preview !== null && preview.displayName !== "" ? preview.displayName : name;

  return (
    <SettingsShell section="account">
    <div className="mx-auto w-full max-w-[860px] px-6 py-10">
      <header>
        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Account</p>
        <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.01em] text-fg">Your profile</h1>
        <p className="mt-2 max-w-[56ch] text-[13px] leading-relaxed text-fg-3">
          What other people in this workspace see beside your commits, comments and reviews.
        </p>
      </header>

      {loadError !== null && (
        <Alert className="mt-6">
          <span className="font-medium text-fg-2">The profile could not be read.</span> {loadError}
        </Alert>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-[360px_1fr]">
        <section className="rounded-[16px] border border-line bg-ink-850 p-4">
          <AvatarPicker
            title="Avatar"
            description="A face is generated from your name and the variant you choose."
            submitLabel="Preview avatar"
            onComplete={(value) => setPreview(value)}
          />
          <p className="mt-3 px-1 text-[11.5px] leading-snug text-fg-4">
            A preview only — the API stores a name, not an image, so an avatar is not saved.
          </p>
        </section>

        <section className="rounded-[16px] border border-line bg-ink-850 p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[13px] font-semibold text-fg">Profile</h2>
            {preview !== null && <Badge tone="violet">Preview</Badge>}
          </div>

          <div className="mt-4 flex flex-col gap-4">
            <Field
              label="Display name"
              value={shown}
              onChange={(event) => {
                setPreview(null);
                setName(event.target.value);
                setSaved(false);
              }}
              disabled={record === null}
              placeholder={record === null ? "Loading…" : "Your name"}
              maxLength={80}
              error={error ?? undefined}
              hint="Shown on commits, comments and reviews. Up to 80 characters."
            />
            <Field
              label="Email"
              type="email"
              value={record?.email ?? ""}
              readOnly
              disabled
              placeholder={record === null ? "Loading…" : undefined}
              hint="Read-only here: changing an address needs a verification step this server does not offer."
            />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
              <Button onClick={save} disabled={record === null || saving || !dirty || empty}>
                {saving ? "Saving…" : "Save profile"}
              </Button>
              {saved && <span className="text-[11.5px] leading-snug text-success">Saved.</span>}
              {!saved && record !== null && dirty && empty && (
                <span className="text-[11.5px] leading-snug text-fg-4">A display name cannot be empty.</span>
              )}
              {!saved && record !== null && !dirty && (
                <span className="text-[11.5px] leading-snug text-fg-4">Nothing to save.</span>
              )}
            </div>
          </div>
        </section>
      </div>

      <nav aria-label="More account settings" className="mt-6 overflow-hidden rounded-[16px] border border-line bg-ink-850">
        {ELSEWHERE.map(({ href, label, detail, icon: Icon }) => (
          <button
            key={href}
            type="button"
            onClick={() => navigate(href)}
            className="ring-focus group flex w-full items-center gap-3 border-b border-line px-4 py-3.5 text-left transition-colors last:border-b-0 hover:bg-white/[0.03]"
          >
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-white/[0.06] text-fg-3">
              <Icon size={15} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-fg">{label}</span>
              <span className="mt-0.5 block truncate text-[11.5px] text-fg-4">{detail}</span>
            </span>
            <ChevronRight
              aria-hidden
              size={14}
              className="shrink-0 text-fg-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
            />
          </button>
        ))}
      </nav>
    </div>
    </SettingsShell>
  );
};
