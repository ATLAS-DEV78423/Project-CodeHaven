import { useEffect, useState } from "react";
import { Building2 } from "lucide-react";
import { Alert } from "../ui/Alert.tsx";
import { Badge } from "../ui/Badge.tsx";
import { Button } from "../ui/Button.tsx";
import { Wordmark } from "../ui/Wordmark.tsx";
import { navigate } from "../lib/router.ts";
import {
  readMembers,
  readWorkspaces,
  selectWorkspace,
  type WorkspaceRole,
  type WorkspaceSummary,
} from "../lib/api.ts";
import { describe } from "../lib/session.ts";

/** A membership plus the one number `GET /v1/workspaces` does not carry. */
export interface Membership extends WorkspaceSummary {
  readonly members: number;
}

const ROLE_TONE: Record<WorkspaceRole, "violet" | "neutral"> = {
  owner: "violet",
  editor: "neutral",
  commenter: "neutral",
  viewer: "neutral",
};

/**
 * One row of the picker.
 *
 * Exported because the page waits on a read a server render cannot perform, so
 * this is the half a fixture can pin: the name, the role the server sent and
 * the real roster size.
 */
export const WorkspaceRow = ({
  membership,
  selecting,
  onSelect,
}: {
  readonly membership: Membership;
  readonly selecting: boolean;
  readonly onSelect: () => void;
}) => (
  <li>
    <button
      type="button"
      disabled={selecting}
      onClick={onSelect}
      className="ring-focus group flex w-full items-center gap-3 rounded-[10px] border border-line bg-ink-800 px-3.5 py-3 text-left transition-colors duration-150 hover:border-line-2 hover:bg-ink-770 disabled:cursor-wait disabled:opacity-60"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[8px] bg-white/6 text-fg-4 transition-colors group-hover:text-fg-2">
        <Building2 aria-hidden size={15} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium text-fg">{membership.name}</span>
        <span className="mt-0.5 block text-[11.5px] text-fg-4">
          {membership.members} {membership.members === 1 ? "member" : "members"}
          {selecting && " · selecting…"}
        </span>
      </span>
      <Badge tone={ROLE_TONE[membership.role]}>{membership.role}</Badge>
    </button>
  </li>
);

/**
 * The picker. It sits on the app background rather than in the IDE frame: a
 * person who has not picked a workspace has nothing to frame yet.
 *
 * The list is `GET /v1/workspaces`, which carries identity, label and the
 * caller's role but no member count — so each row's count is one roster read.
 * The list is short, and a made-up number would be worse than one more call.
 */
export const Workspaces = () => {
  const [memberships, setMemberships] = useState<readonly Membership[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);
  const [selectError, setSelectError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    readWorkspaces()
      .then(async (answer) => {
        const rows = await Promise.all(
          answer.workspaces.map(async (workspace) => ({
            ...workspace,
            members: (await readMembers(workspace.workspaceId)).members.length,
          })),
        );
        if (live) setMemberships(rows);
      })
      .catch((reason: unknown) => {
        if (live) setLoadError(describe(reason));
      });
    return () => {
      live = false;
    };
  }, []);

  const select = async (workspaceId: string): Promise<void> => {
    setSelecting(workspaceId);
    setSelectError(null);
    try {
      await selectWorkspace(workspaceId);
      // Only a recorded selection lands in the editor: a refusal below stays on
      // this page with the reason.
      navigate("/dashboard");
    } catch (reason) {
      setSelectError(describe(reason));
    } finally {
      setSelecting(null);
    }
  };

  return (
    <div className="grid min-h-full w-full place-items-center bg-ink-950 px-4 py-10">
      <div className="card-shadow w-full max-w-[460px] rounded-[24px] border border-line bg-ink-900 p-6 sm:p-7">
        <Wordmark className="text-fg-2" />

        <h1 className="mt-6 text-[24px] font-semibold tracking-[-0.02em] text-fg">Choose a workspace</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-3">
          Picking a workspace binds this device to it. The device session is bound at sign-in, and this
          is the page where that binding lands.
        </p>

        {loadError !== null && (
          <Alert tone="error" className="mt-4">
            <span className="font-medium text-fg-2">Your workspaces could not be read.</span> {loadError}
          </Alert>
        )}

        {selectError !== null && (
          <Alert tone="error" className="mt-4">
            <span className="font-medium text-fg-2">That workspace could not be selected.</span>{" "}
            {selectError}
          </Alert>
        )}

        {memberships === null ? (
          <p className="mt-5 text-[12px] leading-relaxed text-fg-4">Loading your workspaces…</p>
        ) : memberships.length === 0 ? (
          <p className="mt-5 rounded-[10px] border border-line bg-ink-800 px-3.5 py-3 text-[11.5px] leading-relaxed text-fg-3">
            You are not a member of any workspace yet. Creating one is the way in.
          </p>
        ) : (
          <ul className="mt-5 flex flex-col gap-2">
            {memberships.map((membership) => (
              <WorkspaceRow
                key={membership.workspaceId}
                membership={membership}
                selecting={selecting === membership.workspaceId}
                onSelect={() => void select(membership.workspaceId)}
              />
            ))}
          </ul>
        )}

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
};
