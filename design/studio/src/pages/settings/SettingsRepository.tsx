import { GitBranch, Link2 } from "lucide-react";
import { SettingsShell } from "../../layouts/SettingsShell.tsx";
import { Badge } from "../../ui/Badge.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/Field.tsx";
import { Tree, type TreeViewElement } from "../../components/magicui/file-tree.tsx";

/** The canonical form is `host/path`; the API refuses anything else on the wire. */
const CANONICAL = "github.com/acme/api";

const PATH_TREE: TreeViewElement[] = [
  {
    id: "host",
    name: "github.com",
    type: "folder",
    children: [
      {
        id: "owner",
        name: "acme",
        type: "folder",
        children: [{ id: "repo", name: "api", type: "file" }],
      },
    ],
  },
];

const FACTS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "Default branch", value: "main" },
  { label: "Confirmed", value: "Oct 28, by John Doe" },
  { label: "Confirmed head", value: "9f2c1ad" },
];

export const SettingsRepository = () => (
  <SettingsShell section="repository">
    <div className="mx-auto w-full max-w-[1000px] px-5 py-6 sm:px-7 sm:py-7">
      <header>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Repository</h1>
        <p className="mt-1.5 text-[12.5px] text-fg-3">
          The one repository every checkout in acme-api has to match. Changing it is owner-only.
        </p>
      </header>

      <div className="mt-5 grid gap-3 lg:grid-cols-[1fr_1fr]">
        <section className="rounded-[16px] border border-line bg-ink-850 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold text-fg">Linked now</h2>
            <Badge tone="success">Confirmed</Badge>
          </div>
          <p className="mt-2 flex items-center gap-1.5 font-mono text-[12px] text-fg-2">
            <GitBranch aria-hidden size={12} className="text-fg-4" />
            {CANONICAL}
          </p>
          <div className="mt-3 h-[124px] rounded-[8px] border border-line bg-ink-900 py-1.5">
            <Tree
              elements={PATH_TREE}
              initialExpandedItems={["host", "owner"]}
              initialSelectedId="repo"
              indicator
            />
          </div>
          <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
            {FACTS.map((fact) => (
              <div key={fact.label}>
                <dt className="text-[11px] uppercase tracking-[0.07em] text-fg-4">{fact.label}</dt>
                <dd className="text-[12px] text-fg-2">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="rounded-[16px] border border-line bg-ink-850 p-4">
          <h2 className="text-[13px] font-semibold text-fg">Re-link</h2>
          <p className="mt-1 text-[11.5px] leading-relaxed text-fg-4">
            The field takes the canonical form, <code className="font-mono text-[11px]">host/path</code>.
            A raw remote is refused before it is stored, so a URL carrying a credential never lands in the
            record.
          </p>
          <div className="mt-3 flex flex-col gap-3">
            <Field
              label="Canonical remote"
              defaultValue={CANONICAL}
              hint="What the canonicaliser will store, not what you pasted."
            />
            <Field label="Default branch" defaultValue="main" hint="A plain git ref name." />
            <label className="flex items-start gap-2.5 rounded-[8px] border border-line bg-ink-900 px-3 py-2.5">
              <input
                type="checkbox"
                name="replace"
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
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button size="md" icon={<Link2 size={13} />}>
              Re-link repository
            </Button>
          </div>
        </section>
      </div>

      <p className="mt-4 text-[11px] leading-relaxed text-fg-4">
        Reads are open to every member — they are the people whose checkouts have to match. The write needs{" "}
        <code className="font-mono text-[11px]">POST /v1/workspaces/:id/repository</code> and the{" "}
        <code className="font-mono text-[11px]">workspace.update</code> action, which only the owner
        holds.
      </p>
    </div>
  </SettingsShell>
);
