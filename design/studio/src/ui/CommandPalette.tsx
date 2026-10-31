import { Command } from "cmdk";
import { useEffect } from "react";
import { navigate } from "../lib/router.ts";

/**
 * The route table, in the order `App.tsx` registers it. It is repeated here because
 * `App.tsx` does not export `PAGES` and this file may not import the route module:
 * the day `PAGES` is exported, this array is deleted and the import replaces it.
 */
const PAGES: ReadonlyArray<readonly [path: string, label: string, group: string]> = [
  ["/sign-up", "Sign up", "Front door"],
  ["/verify-email", "Verify email", "Front door"],
  ["/sign-in", "Sign in", "Front door"],
  ["/sign-in/code", "Sign in with a code", "Front door"],
  ["/sign-in/code/verify", "Enter your code", "Front door"],
  ["/forgot-password", "Forgot password", "Front door"],
  ["/reset-password", "Reset password", "Front door"],
  ["/invite/demo", "Invitation", "Front door"],
  ["/signed-out", "Signed out", "Front door"],
  ["/no-workspace", "No workspace", "Front door"],
  ["/onboarding/workspace", "Onboarding — step 2", "Onboarding"],
  ["/onboarding/profile", "Onboarding — step 3", "Onboarding"],
  ["/workspaces", "Choose a workspace", "Onboarding"],
  ["/workspaces/new", "Create a workspace", "Onboarding"],
  ["/workspaces/demo/repository", "Link a repository", "Onboarding"],
  ["/settings", "Workspace settings", "Settings"],
  ["/settings/members", "Members", "Settings"],
  ["/settings/invitations", "Invitations", "Settings"],
  ["/settings/repository", "Repository settings", "Settings"],
  ["/settings/audit", "Audit log", "Settings"],
  ["/account", "Account", "Account"],
  ["/account/password", "Change password", "Account"],
  ["/account/devices", "Devices", "Account"],
  ["/account/notifications", "Notifications", "Account"],
  ["/dashboard", "Workspace dashboard", "Editor"],
  ["/session", "Lane surface", "Editor"],
  ["/incoming-changes", "Incoming changes", "Editor"],
  ["/memory-queue", "Memory review", "Editor"],
];

/** Groups are whatever the route list says they are: no second list to keep. */
const GROUPS: readonly string[] = [...new Set(PAGES.map(([, , group]) => group))];

const ITEM =
  "ring-focus flex h-8 cursor-default select-none items-center gap-3 rounded-[6px] px-2 text-[12.5px] text-fg-3 data-[selected=true]:bg-white/8 data-[selected=true]:text-fg";

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** Every page, as a command. This is the review aid the floating tab used to be. */
export const CommandPalette = ({ open, onOpenChange }: CommandPaletteProps) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close the command palette"
        onClick={() => onOpenChange(false)}
        className="absolute inset-0 cursor-default bg-ink-950/70"
      />
      <Command
        label="Command palette"
        className="pop-shadow relative w-full max-w-[520px] overflow-hidden rounded-[14px] border border-line bg-ink-850"
      >
        <Command.Input
          autoFocus
          placeholder="Jump to a page"
          className="h-11 w-full border-b border-line bg-transparent px-3.5 text-[13px] text-fg outline-none placeholder:text-fg-4"
        />
        <Command.List className="max-h-[52vh] overflow-y-auto p-1.5">
          <Command.Empty className="px-3 py-6 text-center text-[12.5px] leading-relaxed text-fg-3">
            No page matches that. Clear the field to see all {PAGES.length} pages.
          </Command.Empty>
          {GROUPS.map((group) => (
            <Command.Group
              key={group}
              heading={group}
              className="mb-1 last:mb-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.08em] [&_[cmdk-group-heading]]:text-fg-4"
            >
              {PAGES.filter(([, , entryGroup]) => entryGroup === group).map(([path, label]) => (
                <Command.Item
                  key={path}
                  value={label}
                  onSelect={() => {
                    navigate(path);
                    onOpenChange(false);
                  }}
                  className={ITEM}
                >
                  <span className="truncate">{label}</span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] text-fg-4">{path}</span>
                </Command.Item>
              ))}
            </Command.Group>
          ))}
        </Command.List>
      </Command>
    </div>
  );
};
