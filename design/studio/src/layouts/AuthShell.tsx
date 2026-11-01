import type { ReactNode } from "react";
import { motion } from "motion/react";
import { BorderBeam } from "../components/magicui/border-beam.tsx";
import { Stepper } from "../components/reactbits/Stepper.tsx";
import { prefersReducedMotion } from "../system/motion.ts";
import { Wordmark } from "../ui/Wordmark.tsx";

export interface AuthShellProps {
  /** Omitted when the journey is not one of the three onboarding steps. */
  readonly step?: number;
  readonly headline: string;
  readonly promise: string;
  readonly title: string;
  readonly subtitle: string;
  /** Opt in to the travelling edge light. Off everywhere it is not asked for. */
  readonly beam?: boolean;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}

/**
 * The split card from the reference: gradient panel carrying brand and progress,
 * quiet panel carrying the task. One component, every auth and onboarding page.
 *
 * There is no provider button. The account lives in this project's own API —
 * registration writes a row and mails a code — so a "continue with GitHub" link
 * would have nothing to continue to. An absent button is honest; a button that
 * cannot complete is not.
 */
export const AuthShell = ({
  step,
  headline,
  promise,
  title,
  subtitle,
  beam = false,
  children,
  footer,
}: AuthShellProps) => (
  <div className="min-h-full w-full bg-ink-950 px-4 py-6 sm:px-8 sm:py-10 lg:px-12 lg:py-12">
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.2, 0.6, 0.2, 1] }}
      className="card-shadow relative mx-auto flex w-full max-w-[1080px] overflow-hidden rounded-[24px] border border-white/[0.07] bg-ink-900 sm:min-h-[600px] lg:min-h-[calc(100vh-6rem)]"
    >
      <aside className="brand-panel relative hidden w-[55%] shrink-0 flex-col justify-center px-10 py-12 lg:flex">
        {/* The headline gets the panel's width, not the form column's: at 380px
            it wraps, and a wrapped headline is the defect this page shipped once. */}
        <div className="relative z-10 mx-auto w-full max-w-[480px] text-center text-white">
          <Wordmark className="justify-center" />
          <h1 className="mt-10 whitespace-nowrap text-[38px] font-semibold leading-[1.08] tracking-[-0.028em]">
            {headline}
          </h1>
          <p className="mx-auto mt-3 max-w-[280px] text-[13.5px] leading-relaxed text-white/75">
            {promise}
          </p>
          {step !== undefined && <Stepper current={step} className="mx-auto mt-9 max-w-[280px] text-left" />}
        </div>
      </aside>

      <main className="flex w-full flex-col justify-center px-6 py-10 sm:px-12 lg:w-[45%]">
        <div className="mx-auto w-full max-w-[380px]">
          {/* The stepper is the point of the panel; on narrow screens it moves here. */}
          {step !== undefined && <Stepper current={step} className="mb-8 lg:hidden" />}

          <h2 className="text-center text-[27px] font-semibold tracking-[-0.02em] text-fg">{title}</h2>
          <p className="mt-2 text-center text-[13px] leading-relaxed text-fg-3">{subtitle}</p>

          {children}

          {footer !== undefined && (
            <p className="mt-6 text-center text-[13px] text-fg-3">{footer}</p>
          )}
        </div>
      </main>

      {beam && (
        <BorderBeam
          duration={9}
          transition={prefersReducedMotion() ? { duration: 0, repeat: 0 } : undefined}
        />
      )}
    </motion.div>
  </div>
);
