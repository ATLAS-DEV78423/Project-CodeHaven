import { useEffect, useState } from "react";
import { Mark } from "../ui/Wordmark.tsx";
import { navigate } from "../lib/router.ts";
import { currentUser } from "../lib/session.ts";

const BRANCHES = [
  ["Signed in, in a workspace", "→ that workspace"],
  ["Signed in, no membership", "→ ask an owner for an invite"],
  ["Not signed in", "→ sign in"],
] as const;

/**
 * The entry resolver. Every other route assumes a decision has been made; this is
 * where it is made, from the session cookie alone.
 *
 * The session is a pair of httpOnly cookies, so the answer is not readable from
 * the page — it is a request. That is the cost of the browser never holding a
 * token, and it is paid once, here.
 */
export const Entry = () => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    currentUser()
      .then((user) => {
        if (!live) return;
        navigate(user === null ? "/sign-in" : "/dashboard");
      })
      .catch(() => {
        // Offline is not signed out, and it is not an error page either: the
        // person can still choose to sign in, which is the only other branch.
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="grid min-h-screen place-items-center bg-ink-950 px-6">
      <div className="w-full max-w-[400px]">
        <div className="flex items-center justify-center gap-2 text-fg">
          <Mark />
          <span className="text-[15px] font-semibold tracking-[-0.01em]">CodeHaven</span>
        </div>

        <h1 className="mt-7 text-center text-[22px] font-semibold tracking-[-0.015em] text-fg">
          {failed ? "Could not check your session" : "Opening your workspace"}
        </h1>
        <p className="mx-auto mt-2 max-w-[34ch] text-center text-[13px] leading-relaxed text-fg-3">
          {failed
            ? "The server did not answer. You can try again, or sign in from scratch."
            : "Checking your session. If you are already signed in you will not be asked again."}
        </p>

        {failed ? (
          <div className="mt-6 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="ring-focus h-10 rounded-[8px] border border-line bg-ink-800 text-[13px] font-medium text-fg hover:border-line-2"
            >
              Try again
            </button>
            <a
              href="/sign-in"
              className="ring-focus grid h-10 place-items-center rounded-[8px] text-[13px] text-fg-3 hover:text-fg"
            >
              Sign in instead
            </a>
          </div>
        ) : (
          <div aria-hidden className="mt-6 h-[2px] w-full overflow-hidden rounded-full bg-ink-800">
            <span className="block h-full w-1/3 animate-pulse rounded-full bg-violet-500 motion-reduce:animate-none" />
          </div>
        )}
        <p className="sr-only" role="status">
          {failed ? "The session check failed" : "Resolving your session"}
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
          Decided from <span className="font-mono">GET /bff/auth/session</span> alone. Nothing here
          is stored.
        </p>
      </div>
    </div>
  );
};
