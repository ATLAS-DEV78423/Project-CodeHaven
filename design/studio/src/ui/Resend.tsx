import { useEffect, useState } from "react";
import { AnimatedCircularProgressBar } from "../components/magicui/animated-circular-progress-bar.tsx";

const COOLDOWN_SECONDS = 30;

/**
 * Resend, with the wait carried by words first. The ring is the second signal,
 * never the only one: the remaining seconds are in the button's accessible name.
 *
 * Lives here rather than in a page because two pages render it — verify-email and
 * the passwordless code step — and two copies would let the cooldown and its
 * accessible name drift apart.
 */
export interface ResendProps {
  /** Called when the person asks for another email. Absent in the design preview. */
  readonly onResend?: () => void;
}

export const Resend = ({ onResend }: ResendProps) => {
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
          onClick={() => {
            // The wait restarts on the click, not on the response: a provider that
            // is slow must not hand out a second email while the first is in flight.
            setRemaining(COOLDOWN_SECONDS);
            onResend?.();
          }}
          aria-label={waiting ? `Send a new code in ${remaining} seconds` : "Send a new code"}
          className="ring-focus rounded-[6px] text-[12px] font-medium text-fg underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:text-fg-4 disabled:no-underline"
        >
          {waiting ? `Send a new code in ${remaining}s` : "Send a new code"}
        </button>
      </span>
    </div>
  );
};
