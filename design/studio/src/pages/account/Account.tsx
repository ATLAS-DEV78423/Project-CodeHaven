import { useState } from "react";
import { Bell, ChevronRight, KeyRound, MonitorSmartphone } from "lucide-react";
import AvatarPicker, { type AvatarValue } from "../../components/kokonut/avatar-picker.tsx";
import { navigate } from "../../lib/router.ts";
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

export const Account = () => {
  const [preview, setPreview] = useState<AvatarValue | null>(null);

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

      <Alert className="mt-6">
        <span className="font-medium text-fg-2">Profile updates have no route.</span>{" "}
        <code className="font-mono text-[11.5px] text-fg-2">PATCH /v1/account</code> does not exist yet, so
        every field below and the save button are disabled. Nothing you type leaves this page.
      </Alert>

      <div className="mt-6 grid gap-4 lg:grid-cols-[360px_1fr]">
        <section className="rounded-[16px] border border-line bg-ink-850 p-4">
          <AvatarPicker
            title="Avatar"
            description="A face is generated from your name and the variant you choose."
            submitLabel="Preview avatar"
            onComplete={(value) => setPreview(value)}
          />
          <p className="mt-3 px-1 text-[11.5px] leading-snug text-fg-4">
            Preview only — applying an avatar here does not save it.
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
              value={preview !== null && preview.displayName !== "" ? preview.displayName : "Dev"}
              readOnly
              disabled
              hint="Shown on commits, comments and reviews."
            />
            <Field
              label="Email"
              type="email"
              value="dev@codehaven.dev"
              readOnly
              disabled
              hint="Changing it needs a verification step, which has no route either."
            />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
              <Button disabled>Save profile</Button>
              <span className="text-[11.5px] leading-snug text-fg-4">
                Disabled — there is no <code className="font-mono text-fg-3">PATCH /v1/account</code> route.
              </span>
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
