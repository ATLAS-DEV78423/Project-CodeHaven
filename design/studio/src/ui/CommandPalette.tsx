import { Command } from "cmdk";
import { useEffect } from "react";
import { navigate } from "../lib/router.ts";
import { GROUPS, ROUTES } from "../lib/routes.ts";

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
            No page matches that. Clear the field to see all {ROUTES.length} pages.
          </Command.Empty>
          {GROUPS.map((group) => (
            <Command.Group
              key={group}
              heading={group}
              className="mb-1 last:mb-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.08em] [&_[cmdk-group-heading]]:text-fg-4"
            >
              {ROUTES.filter((route) => route.group === group).map(({ path, label }) => (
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
