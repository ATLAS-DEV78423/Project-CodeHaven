import { useState } from "react";
import { AnimatedCircularProgressBar } from "../../components/magicui/animated-circular-progress-bar.tsx";
import { navigate } from "../../lib/router.ts";
import { Alert } from "../../ui/Alert.tsx";
import { Button } from "../../ui/Button.tsx";
import { PasswordField } from "../../ui/Field.tsx";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";

/** The same sentence sign up shows, so the two pages cannot disagree. */
const RULE = "Must be at least 8 characters.";

/** Length first, then how many character classes the password actually mixes. */
const strength = (value: string): number => {
  if (value.length === 0) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(value)).length;
  return Math.min(100, Math.round((Math.min(value.length, 16) / 16) * 60 + classes * 10));
};

const BANDS = [
  { under: 40, label: "Weak", token: "var(--color-danger)" },
  { under: 75, label: "Fair", token: "var(--color-warning)" },
  { under: 101, label: "Strong", token: "var(--color-success)" },
] as const;

export const Password = () => {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");

  const score = strength(next);
  const band = BANDS.find((entry) => score < entry.under) ?? BANDS[2];
  const mismatch = confirm.length > 0 && confirm !== next;
  const ready = current.length > 0 && next.length >= 8 && confirm === next;

  return (
    <SettingsShell section="password">
    <div className="mx-auto w-full max-w-[860px] px-6 py-10">
      <header>
        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Account</p>
        <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.01em] text-fg">Change your password</h1>
        <p className="mt-2 max-w-[56ch] text-[13px] leading-relaxed text-fg-3">
          One credential, every session. Read the line below before you type.
        </p>
      </header>

      <Alert className="mt-6">
        <span className="font-medium text-fg-2">Changing your password signs out every device.</span>{" "}
        The API rotates your refresh token the moment the change is saved, so every other session ends at
        once — and so does this one. You will need to sign in again everywhere, including here.
      </Alert>

      <form
        className="mt-6 grid gap-4 lg:grid-cols-[1fr_220px]"
        onSubmit={(event) => {
          event.preventDefault();
          navigate("/signed-out");
        }}
      >
        <section className="flex flex-col gap-4 rounded-[16px] border border-line bg-ink-850 p-5">
          <PasswordField
            label="Current password"
            placeholder="Enter your current password"
            autoComplete="current-password"
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
          />
          <PasswordField
            label="New password"
            placeholder="Enter a new password"
            hint={RULE}
            autoComplete="new-password"
            minLength={8}
            value={next}
            onChange={(event) => setNext(event.target.value)}
          />
          <PasswordField
            label="Confirm new password"
            placeholder="Repeat the new password"
            autoComplete="new-password"
            minLength={8}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            error={mismatch ? "The two passwords do not match." : undefined}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
            <Button type="submit" disabled={!ready}>
              Change password and sign out
            </Button>
            <span className="text-[11.5px] leading-snug text-fg-4">
              {ready ? "This ends every session, including this one." : "Fill all three fields to continue."}
            </span>
          </div>
        </section>

        <aside className="flex flex-col items-center gap-3 rounded-[16px] border border-line bg-ink-850 p-5">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-4">Strength</p>
          <AnimatedCircularProgressBar
            value={score}
            gaugePrimaryColor={band.token}
            gaugeSecondaryColor="var(--color-line)"
            className="size-28 text-lg"
          />
          <p className="text-[12.5px] font-medium" style={{ color: band.token }}>
            {band.label}
          </p>
          <p className="text-center text-[11.5px] leading-snug text-fg-4">{RULE} Length and a mix of character classes raise the ring.</p>
        </aside>
      </form>
    </div>
    </SettingsShell>
  );
};
