import { useState } from "react";
import { Tree, type TreeViewElement } from "../components/magicui/file-tree.tsx";
import { Button } from "../ui/Button.tsx";
import { FlowButton } from "../ui/FlowButton.tsx";
import { Field } from "../ui/Field.tsx";
import { Wordmark } from "../ui/Wordmark.tsx";
import { navigate } from "../lib/router.ts";
import { type Remote, canonicalRemote, parseRemote } from "../lib/remote.ts";

/** Only the segments the canonicaliser stores. No invented files. */
const previewOf = (remote: Remote): TreeViewElement[] => [
  {
    id: "host",
    name: remote.host,
    type: "folder",
    children: [
      {
        id: "owner",
        name: remote.owner,
        type: "folder",
        children: [{ id: "repo", name: remote.repo, type: "file", isSelectable: false }],
      },
    ],
  },
];

export interface WorkspaceRepositoryProps {
  /** A link can arrive with the remote already in hand; the default is the one on file. */
  readonly initialRemote?: string;
}

export const WorkspaceRepository = ({
  initialRemote = "git@github.com:acme/api.git",
}: WorkspaceRepositoryProps) => {
  const [remoteUrl, setRemoteUrl] = useState(initialRemote);
  const remote = parseRemote(remoteUrl);
  const canonical = remote === null ? null : canonicalRemote(remote);
  const localAbsolutePath = /^\//.test(remoteUrl) || /^[a-z]:[\\/]/i.test(remoteUrl) || /^\\/.test(remoteUrl);

  return (
    <div className="grid min-h-full w-full place-items-center bg-ink-950 px-4 py-10">
      <div className="card-shadow w-full max-w-[500px] rounded-[24px] border border-line bg-ink-900 p-6 sm:p-7">
        <Wordmark className="text-fg-2" />

        <h1 className="mt-6 text-[24px] font-semibold tracking-[-0.02em] text-fg">Link a repository</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-3">
          This browser form previews a repository link. The link is confirmed from the editor's local
          checkout, where its branch and head can be checked.
        </p>

        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            navigate("/dashboard");
          }}
        >
          <Field
            label="Repository URL"
            type="url"
            value={remoteUrl}
            onChange={(event) => setRemoteUrl(event.target.value)}
            placeholder="https://github.com/acme/api.git"
            hint="Optional. Two spellings of one remote are stored as one — ssh and https agree."
          />

          <section
            aria-label="Repository path preview"
            className="rounded-[10px] border border-line bg-ink-800"
          >
            <div className="flex items-baseline justify-between gap-3 border-b border-line px-3 py-2">
              <span className="text-[11px] font-medium uppercase tracking-[0.09em] text-fg-4">
                Preview path
              </span>
              <code className="min-w-0 truncate font-mono text-[11px] text-fg-3">
                {localAbsolutePath ? "Local path (not stored)" : canonical ?? "—"}
              </code>
            </div>
            {remote === null ? (
              <p className="px-3 py-4 text-[12px] leading-snug text-fg-4">
                Paste a repository URL — <span className="font-mono">host/owner/repo</span> — to preview
                its canonical path.
              </p>
            ) : (
              <div className="h-[112px] py-1">
                <Tree
                  elements={previewOf(remote)}
                  initialExpandedItems={["host", "owner"]}
                  indicator
                />
              </div>
            )}
          </section>

          <FlowButton type="submit" block>
            Preview repository link
          </FlowButton>
          <Button variant="secondary" block onClick={() => navigate("/dashboard")}>
            Do this later
          </Button>
        </form>

        <p className="mt-4 text-[11px] leading-relaxed text-fg-4">
          Preview only. The editor confirms a repository link from its local checkout before it is
          stored.
        </p>
      </div>
    </div>
  );
};
