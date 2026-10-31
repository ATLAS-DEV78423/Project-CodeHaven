import { useState } from "react";
import { useRoute, navigate } from "./lib/router.ts";
import { SignUp } from "./pages/SignUp.tsx";
import { VerifyEmail } from "./pages/VerifyEmail.tsx";
import { SignIn } from "./pages/SignIn.tsx";
import { SignInCode } from "./pages/SignInCode.tsx";
import { SignInCodeVerify } from "./pages/SignInCodeVerify.tsx";
import { ForgotPassword } from "./pages/ForgotPassword.tsx";
import { ResetPassword } from "./pages/ResetPassword.tsx";
import { Invite } from "./pages/Invite.tsx";
import { NoWorkspace } from "./pages/NoWorkspace.tsx";
import { SignedOut } from "./pages/SignedOut.tsx";
import { OnboardingWorkspace } from "./pages/OnboardingWorkspace.tsx";
import { OnboardingProfile } from "./pages/OnboardingProfile.tsx";
import { Workspaces } from "./pages/Workspaces.tsx";
import { WorkspaceNew } from "./pages/WorkspaceNew.tsx";
import { WorkspaceRepository } from "./pages/WorkspaceRepository.tsx";
import { Settings } from "./pages/settings/Settings.tsx";
import { Members } from "./pages/settings/Members.tsx";
import { Invitations } from "./pages/settings/Invitations.tsx";
import { SettingsRepository } from "./pages/settings/SettingsRepository.tsx";
import { Audit } from "./pages/settings/Audit.tsx";
import { Account } from "./pages/account/Account.tsx";
import { AccountPassword } from "./pages/account/AccountPassword.tsx";
import { Devices } from "./pages/account/Devices.tsx";
import { Notifications } from "./pages/account/Notifications.tsx";
import { Dashboard } from "./pages/Dashboard.tsx";
import { Session } from "./pages/Session.tsx";
import { IncomingChanges } from "./pages/IncomingChanges.tsx";
import { MemoryQueue } from "./pages/MemoryQueue.tsx";
import { cn } from "./lib/cn.ts";

const PAGES = [
  { path: "/sign-up", label: "Sign up", group: "Front door", render: () => <SignUp /> },
  { path: "/verify-email", label: "Verify email", group: "Front door", render: () => <VerifyEmail /> },
  { path: "/sign-in", label: "Sign in", group: "Front door", render: () => <SignIn /> },
  { path: "/sign-in/code", label: "Sign in with a code", group: "Front door", render: () => <SignInCode /> },
  {
    path: "/sign-in/code/verify",
    label: "Enter your code",
    group: "Front door",
    render: () => <SignInCodeVerify />,
  },
  { path: "/forgot-password", label: "Forgot password", group: "Front door", render: () => <ForgotPassword /> },
  { path: "/reset-password", label: "Reset password", group: "Front door", render: () => <ResetPassword /> },
  { path: "/invite/demo", label: "Invitation", group: "Front door", render: () => <Invite /> },
  { path: "/signed-out", label: "Signed out", group: "Front door", render: () => <SignedOut /> },
  { path: "/no-workspace", label: "No workspace", group: "Front door", render: () => <NoWorkspace /> },
  { path: "/onboarding/workspace", label: "Onboarding — step 2", group: "Onboarding", render: () => <OnboardingWorkspace /> },
  { path: "/onboarding/profile", label: "Onboarding — step 3", group: "Onboarding", render: () => <OnboardingProfile /> },
  { path: "/workspaces", label: "Choose a workspace", group: "Onboarding", render: () => <Workspaces /> },
  { path: "/workspaces/new", label: "Create a workspace", group: "Onboarding", render: () => <WorkspaceNew /> },
  {
    path: "/workspaces/demo/repository",
    label: "Link a repository",
    group: "Onboarding",
    render: () => <WorkspaceRepository />,
  },
  { path: "/settings", label: "Workspace settings", group: "Settings", render: () => <Settings /> },
  { path: "/settings/members", label: "Members", group: "Settings", render: () => <Members /> },
  { path: "/settings/invitations", label: "Invitations", group: "Settings", render: () => <Invitations /> },
  { path: "/settings/repository", label: "Repository settings", group: "Settings", render: () => <SettingsRepository /> },
  { path: "/settings/audit", label: "Audit log", group: "Settings", render: () => <Audit /> },
  { path: "/account", label: "Account", group: "Account", render: () => <Account /> },
  { path: "/account/password", label: "Change password", group: "Account", render: () => <AccountPassword /> },
  { path: "/account/devices", label: "Devices", group: "Account", render: () => <Devices /> },
  { path: "/account/notifications", label: "Notifications", group: "Account", render: () => <Notifications /> },
  { path: "/dashboard", label: "Workspace dashboard", group: "Editor", render: () => <Dashboard /> },
  { path: "/session", label: "Lane surface", group: "Editor", render: () => <Session /> },
  { path: "/incoming-changes", label: "Incoming changes", group: "Editor", render: () => <IncomingChanges /> },
  { path: "/memory-queue", label: "Memory review", group: "Editor", render: () => <MemoryQueue /> },
] as const;

/** Groups are whatever the route table says they are: no second list to keep. */
const GROUPS: readonly string[] = [...new Set(PAGES.map((page) => page.group))];

/** A review aid, not product chrome: jump to any page without editing the URL. */
const PageIndex = ({ current }: { readonly current: string }) => {
  const [open, setOpen] = useState(false);

  return (
    <div className="fixed right-0 top-1/2 z-50 flex -translate-y-1/2 flex-col items-end gap-2">
      {open && (
        <nav
          aria-label="All pages"
          className="pop-shadow mr-3 max-h-[80vh] w-64 overflow-y-auto rounded-[14px] border border-line bg-ink-850 p-1.5"
        >
          {GROUPS.map((group) => (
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
