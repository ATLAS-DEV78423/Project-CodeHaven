import { Lock } from "lucide-react";
import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";

export const Invite = () => (
  <AuthShell
    headline="You have been invited"
    promise="Someone wants you in their workspace. Sign in and the invitation is waiting."
    title="Join the workspace"
    subtitle="This link works once, and only for the address it was sent to."
  >
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex items-start gap-3 rounded-[10px] border border-line bg-ink-800 px-4 py-3.5">
        <span className="mt-px grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/6 text-fg-3">
          <Lock aria-hidden size={13} />
        </span>
        <p className="text-[12.5px] leading-relaxed text-fg-3">
          The workspace name is not shown until you are signed in. An unauthenticated preview could
          be used to confirm that a workspace exists, so the API does not offer one.
        </p>
      </div>

      <Button block onClick={() => (window.location.hash = "#/sign-up")}>
        Create an account
      </Button>
      <Button variant="secondary" block onClick={() => (window.location.hash = "#/sign-in")}>
        I already have an account
      </Button>

      <p className="text-center text-[12px] leading-relaxed text-fg-4">
        Invitations expire seven days after they are created, and an owner can revoke one at any
        time.
      </p>
    </div>
  </AuthShell>
);
