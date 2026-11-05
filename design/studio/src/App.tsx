import type { ReactElement } from "react";
import { useRoute } from "./lib/router.ts";
import { ROUTES, type RoutePath } from "./lib/routes.ts";
import { Entry } from "./pages/Entry.tsx";
import { SignUp } from "./pages/SignUp.tsx";
import { VerifyEmail } from "./pages/VerifyEmail.tsx";
import { SignIn } from "./pages/SignIn.tsx";
import { SignInCode } from "./pages/SignInCode.tsx";
import { SignInCodeVerify } from "./pages/SignInCodeVerify.tsx";
import { ForgotPassword } from "./pages/ForgotPassword.tsx";
import { ResetPassword } from "./pages/ResetPassword.tsx";
import { Invite } from "./pages/Invite.tsx";
import { InviteAccept } from "./pages/InviteAccept.tsx";
import { NotFound } from "./pages/NotFound.tsx";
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
import { CollaborativeWorkspace } from "./pages/CollaborativeWorkspace.tsx";

/**
 * `Record<RoutePath, ...>` is the point: adding a path to `lib/routes.ts` without a
 * page here does not compile. The alternative — a route that renders nothing — is
 * the failure mode this table exists to prevent.
 */
const RENDER: Record<RoutePath, () => ReactElement> = {
  "/": () => <Entry />,
  "/sign-up": () => <SignUp />,
  "/verify-email": () => <VerifyEmail />,
  "/sign-in": () => <SignIn />,
  "/sign-in/code": () => <SignInCode />,
  "/sign-in/code/verify": () => <SignInCodeVerify />,
  "/forgot-password": () => <ForgotPassword />,
  "/reset-password": () => <ResetPassword />,
  "/invite/demo": () => <Invite />,
  "/invite/demo/accept": () => <InviteAccept />,
  "/signed-out": () => <SignedOut />,
  "/no-workspace": () => <NoWorkspace />,
  "/onboarding/workspace": () => <OnboardingWorkspace />,
  "/onboarding/profile": () => <OnboardingProfile />,
  "/workspaces": () => <Workspaces />,
  "/workspaces/new": () => <WorkspaceNew />,
  "/workspaces/demo/repository": () => <WorkspaceRepository />,
  "/settings": () => <Settings />,
  "/settings/members": () => <Members />,
  "/settings/invitations": () => <Invitations />,
  "/settings/repository": () => <SettingsRepository />,
  "/settings/audit": () => <Audit />,
  "/account": () => <Account />,
  "/account/password": () => <AccountPassword />,
  "/account/devices": () => <Devices />,
  "/account/notifications": () => <Notifications />,
  "/dashboard": () => <Dashboard shape />,
  "/session": () => <Session />,
  "/incoming-changes": () => <IncomingChanges />,
  "/memory-queue": () => <MemoryQueue />,
  "/collaborative-workspace": () => <CollaborativeWorkspace />,
  "/not-found": () => <NotFound />,
};

export const App = () => {
  const route = useRoute();
  const match = ROUTES.find((entry) => entry.path === route);

  // An unknown path is not a near-miss to be guessed at. Before this, anything
  // unrecognised rendered sign-up — a 404 that looked like a working page.
  if (match === undefined) return <NotFound attempted={route} />;
  return RENDER[match.path]();
};
