import { useState } from "react";
import { useRoute, navigate } from "./lib/router.ts";
import { SignUp } from "./pages/SignUp.tsx";
import { VerifyEmail } from "./pages/VerifyEmail.tsx";
import { SignIn } from "./pages/SignIn.tsx";
import { ForgotPassword } from "./pages/ForgotPassword.tsx";
import { ResetPassword } from "./pages/ResetPassword.tsx";
import { Invite } from "./pages/Invite.tsx";
import { NoWorkspace } from "./pages/NoWorkspace.tsx";
import { SignedOut } from "./pages/SignedOut.tsx";
import { OnboardingWorkspace } from "./pages/OnboardingWorkspace.tsx";
import { OnboardingProfile } from "./pages/OnboardingProfile.tsx";
import { Dashboard } from "./pages/Dashboard.tsx";
import { Session } from "./pages/Session.tsx";
import { cn } from "./lib/cn.ts";

const PAGES = [
  { path: "/sign-up", label: "Sign up", group: "Front door", render: () => <SignUp /> },
  { path: "/verify-email", label: "Verify email", group: "Front door", render: () => <VerifyEmail /> },
  { path: "/sign-in", label: "Sign in", group: "Front door", render: () => <SignIn /> },
  { path: "/forgot-password", label: "Forgot password", group: "Front door", render: () => <ForgotPassword /> },
  { path: "/reset-password", label: "Reset password", group: "Front door", render: () => <ResetPassword /> },
  { path: "/invite/demo", label: "Invitation", group: "Front door", render: () => <Invite /> },
  { path: "/signed-out", label: "Signed out", group: "Front door", render: () => <SignedOut /> },
  { path: "/no-workspace", label: "No workspace", group: "Front door", render: () => <NoWorkspace /> },
  { path: "/onboarding/workspace", label: "Onboarding — step 2", group: "Onboarding", render: () => <OnboardingWorkspace /> },
  { path: "/onboarding/profile", label: "Onboarding — step 3", group: "Onboarding", render: () => <OnboardingProfile /> },
  { path: "/dashboard", label: "Workspace dashboard", group: "Editor", render: () => <Dashboard /> },
  { path: "/session", label: "Lane surface", group: "Editor", render: () => <Session /> },
] as const;

/** A review aid, not product chrome: jump to any page without editing the URL. */
const PageIndex = ({ current }: { readonly current: string }) => {
  const [open, setOpen] = useState(false);

  return (
    <div className="fixed right-0 top-1/2 z-50 flex -translate-y-1/2 flex-col items-end gap-2">
      {open && (
        <nav
          aria-label="All pages"
          className="pop-shadow mr-3 w-64 overflow-hidden rounded-[14px] border border-line bg-ink-850 p-1.5"
        >
          {["Front door", "Onboarding", "Editor"].map((group) => (
            <div key={group} className="mb-1 last:mb-0">
              <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-fg-4">
                {group}
              </p>
              {PAGES.filter((page) => page.group === group).map((page) => (
                <button
                  key={page.path}
                  type="button"
                  onClick={() => {
                    navigate(page.path);
                    setOpen(false);
                  }}
                  className={cn(
                    "ring-focus flex h-8 w-full items-center rounded-[6px] px-2 text-left text-[12px] transition-colors",
                    current === page.path
                      ? "bg-white/8 text-fg"
                      : "text-fg-3 hover:bg-white/5 hover:text-fg-2",
                  )}
                >
                  {page.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
      )}
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="ring-focus pop-shadow inline-flex h-9 items-center gap-2 rounded-l-[10px] border border-r-0 border-line bg-ink-850 px-3 text-[11.5px] text-fg-3 transition-colors hover:bg-ink-800 hover:text-fg"
      >
        <span className="h-[5px] w-[5px] rounded-full bg-violet-500" />
        {open ? "Close" : "All pages"}
      </button>
    </div>
  );
};

export const App = () => {
  const route = useRoute();
  const page = PAGES.find((entry) => entry.path === route) ?? PAGES[0];

  return (
    <>
      {page.render()}
      <PageIndex current={page.path} />
    </>
  );
};
