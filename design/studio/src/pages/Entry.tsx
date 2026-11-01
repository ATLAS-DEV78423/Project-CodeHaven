import { Mark } from "../ui/Wordmark.tsx";

const BRANCHES = [
  ["Signed in, in a workspace", "→ that workspace"],
  ["Signed in, no membership", "→ ask an owner for an invite"],
  ["Not signed in", "→ sign in"],
] as const;

/**
 * The entry resolver. Every other route assumes a decision has been made; this is
 * where it is made, from `GET /v1/me` alone.
 *
 * It shows no form and no error, because it has nothing to ask and nothing has
 * failed yet. The three outcomes are printed rather than hidden: a person who
 * lands here and waits deserves to know what is being decided on their behalf.
 */
export const Entry = () => (
  <div className="grid min-h-screen place-items-center bg-ink-950 px-6">
    <div className="w-full max-w-[400px]">
      <div className="flex items-center justify-center gap-2 text-fg">
        <Mark />
        <span className="text-[15px] font-semibold tracking-[-0.01em]">CodeHaven</span>
      </div>

      <h1 className="mt-7 text-center text-[22px] font-semibold tracking-[-0.015em] text-fg">
        Opening your workspace
      </h1>
      <p className="mx-auto mt-2 max-w-[34ch] text-center text-[13px] leading-relaxed text-fg-3">
        Checking your session. If you are already signed in you will not be asked again.
      </p>

      <div
        aria-hidden
        className="mt-6 h-[2px] w-full overflow-hidden rounded-full bg-ink-800"
      >
        <span className="block h-full w-1/3 animate-pulse rounded-full bg-violet-500 motion-reduce:animate-none" />
      </div>
      <p className="sr-only" role="status">
        Resolving your session
      </p>

      <dl className="mt-8 divide-y divide-line rounded-[12px] border border-line bg-ink-900">
        {BRANCHES.map(([state, outcome]) => (
          <div key={state} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
            <dt className="text-[12px] text-fg-3">{state}</dt>
            <dd className="shrink-0 font-mono text-[11px] text-fg-4">{outcome}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-4 text-center text-[11px] leading-relaxed text-fg-4">
        Decided from <span className="font-mono">GET /v1/me</span> alone. Nothing here is stored.
      </p>
    </div>
  </div>
);
