import { useEffect, useState } from "react";
import { GitBranch, Link2 } from "lucide-react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Alert } from "../../ui/Alert.tsx";
import { Badge } from "../../ui/Badge.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/Field.tsx";
import { Tree, type TreeViewElement } from "../../components/magicui/file-tree.tsx";
import {
  readRepository,
  resolveWorkspace,
  updateRepository,
  type ActiveWorkspace,
  type WorkspaceRepository,
} from "../../lib/api.ts";
import { describe } from "../../lib/session.ts";

const when = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" });
};

/** The canonical string is `host/path`; the preview nests its segments. */
const nest = (segments: readonly string[], parent: string): TreeViewElement[] => {
  const [head, ...rest] = segments;
  if (head === undefined) return [];
  const id = `${parent}/${head}`;
  return [
    {
      id,
      name: head,
      type: rest.length === 0 ? "file" : "folder",
      children: nest(rest, id),
    },
  ];
};

const treeOf = (remoteUrl: string): TreeViewElement[] => {
  const [host = remoteUrl, ...path] = remoteUrl.split("/");
  return [{ id: "host", name: host, type: "folder", children: nest(path, "host") }];
};

const folderIds = (elements: readonly TreeViewElement[]): string[] =>
  elements.flatMap((element) =>
    element.type === "folder" ? [element.id, ...folderIds(element.children ?? [])] : [],
  );

const factsOf = (
  repository: WorkspaceRepository,
): ReadonlyArray<{ readonly label: string; readonly value: string }> => [
  { label: "Default branch", value: repository.defaultBranch },
  ...(repository.confirmedAt === undefined
    ? []
    : [
        {
          label: "Confirmed",
          value:
            repository.confirmedBy === undefined
              ? when(repository.confirmedAt)
              : `${when(repository.confirmedAt)} by ${repository.confirmedBy}`,
        },
      ]),
  ...(repository.confirmedHead === undefined
    ? []
    : [{ label: "Confirmed head", value: repository.confirmedHead }]),
];

/**
 * What the workspace is linked to, as `GET /v1/workspaces/:id/repository`
 * reported it.
 *
 * Exported because the page waits on a read a server render cannot perform, so
 * this is the half a fixture can pin. `undefined` is "not read yet" and claims
 * nothing; `null` is the route's own answer for "never linked".
 */
export const RepositoryCard = ({
  repository,
}: {
  readonly repository: WorkspaceRepository | null | undefined;
}) => {
  const tree = repository === undefined || repository === null ? [] : treeOf(repository.remoteUrl);
  const facts = repository === undefined || repository === null ? [] : factsOf(repository);
  const badge =
    repository === undefined ? null : repository !== null && repository.confirmedAt !== undefined ? (
      <Badge tone="success">Confirmed</Badge>
    ) : (
      <Badge>{repository === null ? "Not linked" : "Linked"}</Badge>
    );

  return (
    <section className="rounded-[16px] border border-line bg-ink-850 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-fg">Linked now</h2>
        {badge}
      </div>

      {repository === undefined ? (
        <p className="mt-2 text-[12px] leading-relaxed text-fg-4">Loading the repository…</p>
      ) : repository === null ? (
        <p className="mt-2 text-[12px] leading-relaxed text-fg-4">
          No repository is linked to this workspace yet.
        </p>
      ) : (
        <>
          <p className="mt-2 flex items-center gap-1.5 font-mono text-[12px] text-fg-2">
            <GitBranch aria-hidden size={12} className="text-fg-4" />
            {repository.remoteUrl}
          </p>
          <div className="mt-3 h-[124px] rounded-[8px] border border-line bg-ink-900 py-1.5">
            <Tree elements={tree} initialExpandedItems={folderIds(tree)} indicator />
          </div>
          <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
            {facts.map((fact) => (
              <div key={fact.label}>
                <dt className="text-[11px] uppercase tracking-[0.07em] text-fg-4">{fact.label}</dt>
                <dd className="break-all text-[12px] text-fg-2">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
};

/**
 * The repository page.
 *
 * The link is read first and the form is filled from it; a save posts the same
 * fields back through `updateRepository` and the record is reset from the
 * server's answer, which is the authority on what was stored. The control says
 * "Confirmed" only when the read reports a `confirmedAt` — a row written
 * outside the confirmation route has a link but no confirmation.
 */
export const SettingsRepository = () => {
  const [active, setActive] = useState<ActiveWorkspace | null>(null);
  const [repository, setRepository] = useState<WorkspaceRepository | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [remoteUrl, setRemoteUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [replace, setReplace] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    resolveWorkspace()
      .then(async (workspace) => {
        if (!live) return;
        setActive(workspace);
        if (workspace === null) {
          setLoaded(true);
          return;
        }
        const answer = await readRepository(workspace.workspaceId);
        if (!live) return;
        setRepository(answer.repository);
        setRemoteUrl(answer.repository?.remoteUrl ?? "");
        setBranch(answer.repository?.defaultBranch ?? "");
        setLoaded(true);
      })
      .catch((reason: unknown) => {
        if (!live) return;
        setLoadError(describe(reason));
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const save = async (): Promise<void> => {
    if (active === null) return;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const answer = await updateRepository(active.workspaceId, {
        remoteUrl: remoteUrl.trim(),
        defaultBranch: branch.trim(),
        // This page holds no checkout, so it confirms no head. `null` is the
        // wire's word for that, and the server stores it as the provenance.
        headCommit: null,
        replace,
      });
      setRepository(answer.repository);
      setRemoteUrl(answer.repository.remoteUrl);
      setBranch(answer.repository.defaultBranch);
      setSaved(true);
    } catch (reason) {
      setSaveError(describe(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsShell section="repository">
      <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
        <header>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Repository</h1>
          <p className="mt-1.5 text-[12.5px] text-fg-3">
            The one repository every checkout in {active?.name ?? "this workspace"} has to match. Changing
            it is owner-only.
          </p>
        </header>

        {loadError !== null && (
          <Alert tone="error" className="mt-4">
            <span className="font-medium text-fg-2">The repository could not be read.</span> {loadError}
          </Alert>
        )}

        <div className="mt-5 grid gap-3 lg:grid-cols-[1fr_1fr]">
          <RepositoryCard repository={loaded ? repository : undefined} />

          <section className="rounded-[16px] border border-line bg-ink-850 p-4">
            <h2 className="text-[13px] font-semibold text-fg">Re-link</h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-fg-4">
              The field takes the canonical form, <code className="font-mono text-[11px]">host/path</code>.
              A raw remote is refused before it is stored, so a URL carrying a credential never lands in
              the record.
            </p>
            <div className="mt-3 flex flex-col gap-3">
              <Field
                label="Canonical remote"
                value={remoteUrl}
                disabled={!loaded}
                onChange={(event) => {
                  setRemoteUrl(event.target.value);
                  setSaved(false);
                }}
                hint="What the canonicaliser will store, not what you pasted."
              />
              <Field
                label="Default branch"
                value={branch}
                disabled={!loaded}
                onChange={(event) => {
                  setBranch(event.target.value);
                  setSaved(false);
                }}
                hint="A plain git ref name."
              />
              <label className="flex items-start gap-2.5 rounded-[8px] border border-line bg-ink-900 px-3 py-2.5">
                <input
                  type="checkbox"
                  name="replace"
                  checked={replace}
                  onChange={(event) => setReplace(event.target.checked)}
                  className="ring-focus mt-0.5 h-3.5 w-3.5 shrink-0 accent-violet-500"
                />
                <span className="text-[11.5px] leading-relaxed text-fg-3">
                  <span className="font-medium text-fg-2">Replace the existing link.</span> A different
                  identity is refused with <code className="font-mono text-[11px]">409</code> unless the
                  request sets <code className="font-mono text-[11px]">replace</code>; the confirmation
                  records who changed it and at which head.
                </span>
              </label>
            </div>

            {saveError !== null && (
              <Alert tone="error" className="mt-3">
                <span className="font-medium text-fg-2">The repository was not changed.</span> {saveError}
              </Alert>
            )}

            <div className="mt-3 flex items-center justify-end gap-2">
              {saved && <span className="text-[11.5px] leading-snug text-success">Saved.</span>}
              <Button
                size="md"
                icon={<Link2 size={13} />}
                disabled={!loaded || active === null || saving}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : "Re-link repository"}
              </Button>
            </div>
          </section>
        </div>

        <p className="mt-4 text-[11px] leading-relaxed text-fg-4">
          Reads are open to every member — they are the people whose checkouts have to match. The write
          needs <code className="font-mono text-[11px]">POST /v1/workspaces/:id/repository</code> and the{" "}
          <code className="font-mono text-[11px]">workspace.update</code> action, which only the owner
          holds.
        </p>
      </div>
    </SettingsShell>
  );
};
