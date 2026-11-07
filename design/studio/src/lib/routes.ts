/**
 * Every surface, as data: path, label, group. No JSX and no imports, so both the
 * router (`App.tsx`) and the command palette can read it without a cycle —
 * `App -> pages -> IdeShell -> palette -> App` was the loop that forced the
 * palette to keep a second copy of this list.
 *
 * `App.tsx` attaches the component for each path and is type-checked for
 * completeness against `RoutePath`, so a route added here without a page is a
 * compile error rather than a blank screen.
 */
export const ROUTES = [
  { path: "/", label: "Entry resolver", group: "Front door" },
  { path: "/sign-up", label: "Sign up", group: "Front door" },
  { path: "/verify-email", label: "Verify email", group: "Front door" },
  { path: "/sign-in", label: "Sign in", group: "Front door" },
  { path: "/sign-in/code", label: "Sign in with a code", group: "Front door" },
  { path: "/sign-in/code/verify", label: "Enter your code", group: "Front door" },
  { path: "/forgot-password", label: "Forgot password", group: "Front door" },
  { path: "/reset-password", label: "Reset password", group: "Front door" },
  { path: "/invite/demo", label: "Invitation", group: "Front door" },
  { path: "/invite/demo/accept", label: "Accept invitation", group: "Front door" },
  { path: "/signed-out", label: "Signed out", group: "Front door" },
  { path: "/no-workspace", label: "No workspace", group: "Front door" },
  { path: "/onboarding/workspace", label: "Onboarding — step 2", group: "Onboarding" },
  { path: "/onboarding/profile", label: "Onboarding — step 3", group: "Onboarding" },
  { path: "/workspaces", label: "Choose a workspace", group: "Onboarding" },
  { path: "/workspaces/new", label: "Create a workspace", group: "Onboarding" },
  { path: "/workspaces/demo/repository", label: "Link a repository", group: "Onboarding" },
  { path: "/settings", label: "Workspace settings", group: "Settings" },
  { path: "/settings/members", label: "Members", group: "Settings" },
  { path: "/settings/invitations", label: "Invitations", group: "Settings" },
  { path: "/settings/repository", label: "Repository settings", group: "Settings" },
  { path: "/settings/audit", label: "Audit log", group: "Settings" },
  { path: "/account", label: "Account", group: "Account" },
  { path: "/account/password", label: "Change password", group: "Account" },
  { path: "/account/devices", label: "Devices", group: "Account" },
  { path: "/account/notifications", label: "Notifications", group: "Account" },
  { path: "/dashboard", label: "Workspace dashboard", group: "Editor" },
  { path: "/session", label: "Lane surface", group: "Editor" },
  { path: "/incoming-changes", label: "Incoming changes", group: "Editor" },
  { path: "/memory-queue", label: "Memory review", group: "Editor" },
  { path: "/collaborative-workspace", label: "Collaborative workspace", group: "Editor" },
  { path: "/not-found", label: "Not found", group: "Front door" },
] as const;

export type RoutePath = (typeof ROUTES)[number]["path"];

/** Groups are whatever the route table says they are: no second list to keep. */
export const GROUPS: readonly string[] = [...new Set(ROUTES.map((route) => route.group))];
