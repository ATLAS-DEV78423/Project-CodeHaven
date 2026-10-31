import { useEffect, useState } from "react";
import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { CodeInput } from "../ui/CodeInput.tsx";
import { Alert } from "../ui/Alert.tsx";
import { BlurFade } from "../components/magicui/blur-fade.tsx";
import { AnimatedCircularProgressBar } from "../components/magicui/animated-circular-progress-bar.tsx";
import { navigate } from "../lib/router.ts";

const COOLDOWN_SECONDS = 30;

/**
 * Resend, with the wait carried by words first. The ring is the second signal,
 * never the only one: the remaining seconds are in the button's accessible name.
 */
export const Resend = () => {
  const [remaining, setRemaining] = useState(COOLDOWN_SECONDS);

  useEffect(() => {
    if (remaining === 0) return;
    const timer = setTimeout(() => setRemaining((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [remaining]);

  const waiting = remaining > 0;

  return (
    <div className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-ink-800 px-3.5 py-2.5">
      <p className="text-[12px] text-fg-3">Didn&rsquo;t get it?</p>
      <span className="flex items-center gap-2">
        {waiting && (
          <span aria-hidden className="inline-flex">
            <AnimatedCircularProgressBar
              value={(remaining / COOLDOWN_SECONDS) * 100}
              gaugePrimaryColor="var(--color-violet-500)"
              gaugeSecondaryColor="var(--color-line)"
              className="size-6 text-[11px] [&>span]:hidden"
            />
          </span>
        )}
        <button
          type="button"
          disabled={waiting}
          aria-label={waiting ? `Send a new code in ${remaining} seconds` : "Send a new code"}
          className="ring-focus rounded-[6px] text-[12px] font-medium text-fg underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:text-fg-4 disabled:no-underline"
        >
          {waiting ? `Send a new code in ${remaining}s` : "Send a new code"}
        </button>
      </span>
    </div>
  );
};

export const VerifyEmail = () => (
  <AuthShell
    step={0}
    headline="Get Started with Us"
    promise="Complete these easy steps to register your account."
    title="Check your inbox"
    subtitle="We sent a six-digit code to your email address."
    footer={
      <>
        Wrong address?{" "}
        <a href="#/sign-up" className="font-medium text-fg underline-offset-4 hover:underline">
          Start again
        </a>
      </>
    }
  >
    <form
      className="mt-6 flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        navigate("/onboarding/workspace");
      }}
    >
      <CodeInput onComplete={() => undefined} />

      <BlurFade delay={0.1}>
        <Alert tone="info">
          A wrong, expired or already-used code gets the same answer, so this page never says
          whether an address has an account.
        </Alert>
      </BlurFade>

      <Button type="submit" block>
        Verify email
      </Button>

      <Resend />
    </form>
  </AuthShell>
);
