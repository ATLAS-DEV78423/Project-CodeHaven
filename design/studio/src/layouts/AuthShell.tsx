import type { ReactNode } from "react";
import { motion } from "motion/react";
import { BorderBeam } from "../components/magicui/border-beam.tsx";
import { Stepper } from "../components/reactbits/Stepper.tsx";
import { OAUTH_START } from "../lib/session.ts";
import { prefersReducedMotion } from "../system/motion.ts";
import { Wordmark } from "../ui/Wordmark.tsx";

const GithubGlyph = () => (
  <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.4 7.4 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>
);

/**
 * One provider, and it is a real link.
 *
 * `data-native` because the answer to this URL is a 302 to GitHub: the client
 * router would otherwise intercept it and nothing would leave the page.
 *
 * The link is the same whether or not the deployment has a provider configured.
 * That is deliberate: the page cannot ask, and a probe route existing only to
 * decide whether to draw a button is a second source of truth about a capability
 * the redirect already reports — an unconfigured server answers this click with
 * `/sign-in?error=oauth_unavailable`, which the page renders as a sentence.
 */
const Socials = () => (
  <a
    href={OAUTH_START}
    data-native
    className="ring-focus mt-6 inline-flex h-[46px] w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-ink-800 text-[13px] text-fg transition-colors hover:border-line-2 hover:bg-ink-770"
  >
    <GithubGlyph />
    Continue with GitHub
  </a>
);

const Divider = () => (
  <div className="my-5 flex items-center gap-3" aria-hidden>
    <span className="h-px flex-1 bg-line" />
    <span className="text-[12px] text-fg-4">Or</span>
    <span className="h-px flex-1 bg-line" />
  </div>
);

export interface AuthShellProps {
  /** Omitted when the journey is not one of the three onboarding steps. */
  readonly step?: number;
  readonly headline: string;
  readonly promise: string;
  readonly title: string;
  readonly subtitle: string;
  /** The provider row, on the pages where signing in through GitHub is offered. */
  readonly socials?: boolean;
  /** Opt in to the travelling edge light. Off everywhere it is not asked for. */
  readonly beam?: boolean;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}

/**
 * The split card from the reference: gradient panel carrying brand and progress,
 * quiet panel carrying the task. One component, every auth and onboarding page.
 *
 * The provider row exists because the account it lands in is this project's own:
 * GitHub proves the address, Supabase finishes the handshake, and the BFF mints
 * an `apps/api` session from that address (ADR-0010). There is still no Google
 * button — a provider that is not configured is not offered.
 */
export const AuthShell = ({
  step,
  headline,
  promise,
  title,
  subtitle,
  socials = false,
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

          {socials && (
            <>
              <Socials />
              <Divider />
            </>
          )}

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
