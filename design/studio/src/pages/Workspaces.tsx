import { Building2 } from "lucide-react";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { Wordmark } from "../ui/Wordmark.tsx";
import { navigate } from "../lib/router.ts";

interface Membership {
  readonly id: string;
  readonly name: string;
  readonly role: "owner" | "editor";
  readonly members: number;
}

/** What `GET /v1/workspaces` answers for this account. Two rows, no invented third. */
const MEMBERSHIPS: readonly Membership[] = [
  { id: "acme", name: "Acme API", role: "owner", members: 4 },
  { id: "docs-pass", name: "docs-pass", role: "editor", members: 2 },
];

/**
 * The picker. It sits on the app background rather than in the IDE frame: a
 * person who has not picked a workspace has nothing to frame yet.
 */
export const Workspaces = () => (
  <div className="grid min-h-full w-full place-items-center bg-ink-950 px-4 py-10">
    <div className="card-shadow w-full max-w-[460px] rounded-[24px] border border-line bg-ink-900 p-6 sm:p-7">
      <Wordmark className="text-fg-2" />

      <h1 className="mt-6 text-[24px] font-semibold tracking-[-0.02em] text-fg">Choose a workspace</h1>
      <p className="mt-2 text-[13px] leading-relaxed text-fg-3">
        Picking a workspace binds this device to it. The device session is bound at sign-in, and this
        is the page where that binding lands.
      </p>

      <ul className="mt-5 flex flex-col gap-2">
        {MEMBERSHIPS.map((membership) => (
          <li key={membership.id}>
            <button
              type="button"
              onClick={() => navigate("/dashboard")}
              className="ring-focus group flex w-full items-center gap-3 rounded-[10px] border border-line bg-ink-800 px-3.5 py-3 text-left transition-colors duration-150 hover:border-line-2 hover:bg-ink-770"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[8px] bg-white/6 text-fg-4 transition-colors group-hover:text-fg-2">
                <Building2 aria-hidden size={15} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium text-fg">
                  {membership.name}
                </span>
                <span className="mt-0.5 block text-[11.5px] text-fg-4">
                  {membership.members} members
                </span>
              </span>
              <Badge tone={membership.role === "owner" ? "violet" : "neutral"}>{membership.role}</Badge>
            </button>
          </li>
        ))}
      </ul>

      <Button variant="secondary" block className="mt-4" onClick={() => navigate("/workspaces/new")}>
        Create a workspace
      </Button>

      <p className="mt-4 text-[11px] leading-relaxed text-fg-4">
        Picking posts to <span className="font-mono text-[11px]">POST /v1/workspaces/:id/select</span>{" "}
        and then lands you in the editor.
      </p>
    </div>
  </div>
);
