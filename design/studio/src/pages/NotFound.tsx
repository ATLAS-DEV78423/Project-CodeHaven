import { Compass } from "lucide-react";
import { Button } from "../ui/Button.tsx";
import { FlowButton } from "../ui/FlowButton.tsx";
import { Mark } from "../ui/Wordmark.tsx";
import { navigate } from "../lib/router.ts";

/**
 * A path that is not a surface. The route table is the authority, so an unknown
 * path is not a near-miss to be guessed at — it is simply not here.
 *
 * `attempted` is passed by the router, which knows what was asked for. Without it
 * the page still reads correctly, so `/not-found` is also a listable route.
 */
export const NotFound = ({ attempted }: { readonly attempted?: string }) => (
  <div className="grid min-h-screen place-items-center bg-ink-950 px-6 py-10">
    <div className="w-full max-w-[440px] text-center">
      <div className="flex items-center justify-center gap-2 text-fg">
        <Mark />
        <span className="text-[15px] font-semibold tracking-[-0.01em]">CodeHaven</span>
      </div>

      <span className="mt-7 inline-grid h-9 w-9 place-items-center rounded-full border border-line bg-ink-850 text-fg-3">
        <Compass aria-hidden size={15} />
      </span>

      <h1 className="mt-4 text-[22px] font-semibold tracking-[-0.015em] text-fg">
        There is no page here
      </h1>
      <p className="mx-auto mt-2 max-w-[38ch] text-[13px] leading-relaxed text-fg-3">
        {attempted === undefined ? (
          "That address is not one of this app's routes."
        ) : (
          <>
            <span className="font-mono text-[12px] text-fg-2">{attempted}</span> is not one of this
            app&rsquo;s routes.
          </>
        )}
      </p>

      <div className="mt-6 flex flex-col gap-2.5">
        <FlowButton block onClick={() => navigate("/dashboard")}>
          Go to the dashboard
        </FlowButton>
        <Button variant="secondary" block onClick={() => navigate("/sign-in")}>
          Sign in
        </Button>
      </div>

      <p className="mt-4 text-[11px] leading-relaxed text-fg-4">
        If you followed a link from somewhere, it may be out of date. Nothing was lost — this page
        only means the address did not match.
      </p>
    </div>
  </div>
);
