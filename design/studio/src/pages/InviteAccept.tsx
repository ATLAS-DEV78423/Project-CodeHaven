import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { FlowButton } from "../ui/FlowButton.tsx";
import { Mark } from "../ui/Wordmark.tsx";
import { navigate } from "../lib/router.ts";

/**
 * The accept step (spec §3 #10). It is a second state of the invitation, not a
 * second invitation: the landing page could not name the workspace because
 * `POST /v1/invitations/preview` authenticates first. Here the person is signed
 * in, so the preview can answer — and this page is where that answer belongs.
 */
export const InviteAccept = () => (
  <div className="grid min-h-screen place-items-center bg-ink-950 px-6 py-10">
    <div className="w-full max-w-[460px]">
      <div className="flex items-center justify-center gap-2 text-fg">
        <Mark />
        <span className="text-[15px] font-semibold tracking-[-0.01em]">CodeHaven</span>
      </div>

      <div className="mt-7 rounded-[16px] border border-line bg-ink-900 p-5">
        <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-fg-4">Invitation</p>
        <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.015em] text-fg">
          Join Acme API
        </h1>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-3">
          Priya Raman invited <span className="text-fg-2">dev@codehaven.dev</span> to join as a
          member. This is the workspace name the landing page could not show you, because a
          forwarded link should not be able to answer it on its own.
        </p>

        <dl className="mt-4 divide-y divide-line rounded-[10px] border border-line bg-ink-850">
          <div className="flex items-baseline justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-[12px] text-fg-3">Workspace</dt>
            <dd className="text-[12px] text-fg-2">Acme API</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-[12px] text-fg-3">Your role</dt>
            <dd>
              <Badge tone="violet">Member</Badge>
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-[12px] text-fg-3">Expires</dt>
            <dd className="font-mono text-[11px] text-fg-4">in 5 days</dd>
          </div>
        </dl>

        <div className="mt-5 flex flex-col gap-2.5">
          <FlowButton block onClick={() => navigate("/dashboard")}>
            Accept and open Acme API
          </FlowButton>
          <Button variant="secondary" block onClick={() => navigate("/no-workspace")}>
            Not now
          </Button>
        </div>

        <p className="mt-4 text-[11.5px] leading-relaxed text-fg-4">
          Accepting uses the invitation once and adds you to the workspace. Declining leaves the
          invitation open until it expires, so this link still works if you change your mind.
        </p>
      </div>
    </div>
  </div>
);
