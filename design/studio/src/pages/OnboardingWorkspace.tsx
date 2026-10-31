import { useState } from "react";
import { AuthShell } from "../layouts/AuthShell.tsx";
import { Tree, type TreeViewElement } from "../components/magicui/file-tree.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Alert } from "../ui/Alert.tsx";
import { navigate } from "../lib/router.ts";

const slugify = (value: string): string =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

interface Remote {
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
}

/** `git@github.com:acme/api.git` and `https://github.com/acme/api` are the same remote. */
const parseRemote = (raw: string): Remote | null => {
  const trimmed = raw.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  if (trimmed === "") return null;
  const scp = /^[^@\s]+@([^:\s]+):(.+)$/.exec(trimmed);
  let url: URL;
  try {
    url = new URL(scp === null ? trimmed : `https://${scp[1]}/${scp[2]}`);
  } catch {
    return null;
  }
  const [owner, repo] = url.pathname.replace(/^\/+/, "").split("/");
  if (url.hostname === "" || owner === undefined || repo === undefined) return null;
  if (owner === "" || repo === "") return null;
  return { host: url.hostname, owner, repo };
};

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

export const OnboardingWorkspace = () => {
  const [name, setName] = useState("Acme API");
  const [remoteUrl, setRemoteUrl] = useState("git@github.com:acme/api.git");
  const slug = slugify(name);
  const remote = parseRemote(remoteUrl);

  return (
    <AuthShell
      step={1}
      headline="Get Started with Us"
      promise="Complete these easy steps to register your account."
      title="Create your workspace"
      subtitle="A workspace holds your sessions, lanes and shared memory."
      footer={
        <>
          You can invite teammates once this exists.{" "}
          <a href="#/dashboard" className="font-medium text-fg underline-offset-4 hover:underline">
            Skip for now
          </a>
        </>
      }
    >
      <form
        className="mt-5 flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          navigate("/onboarding/profile");
        }}
      >
        <Field
          label="Workspace name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="eg. Acme API"
          autoComplete="organization"
          required
        />

        <Field
          label="Workspace URL"
          value={slug}
          readOnly
          placeholder="acme-api"
          hint="Taken from the name. Teammates will see this in the editor."
          className="[&_input]:text-fg-3"
        />

        <Field
          label="Repository URL"
          type="url"
          value={remoteUrl}
          onChange={(event) => setRemoteUrl(event.target.value)}
          placeholder="https://github.com/acme/api.git"
          hint="Optional. CodeHaven canonicalises it, so two spellings of one remote match."
        />

        <section
          aria-label="Repository path preview"
          className="rounded-[10px] border border-line bg-ink-800"
        >
          <div className="flex items-baseline justify-between gap-3 border-b border-line px-3 py-2">
            <span className="text-[11px] font-medium uppercase tracking-[0.09em] text-fg-4">
              Stored path
            </span>
            <span className="truncate font-mono text-[11px] text-fg-3">
              {remote === null ? "—" : `${remote.host}/${remote.owner}/${remote.repo}`}
            </span>
          </div>
          {remote === null ? (
            <p className="px-3 py-4 text-[12px] leading-snug text-fg-4">
              Paste a repository URL and the path we will store appears here.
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

        <Alert tone="info">
          Creating a workspace does not switch this device into it. The device session is bound at
          sign-in, so your editor stays where it is.
        </Alert>

        <Button type="submit" block className="mt-1">
          Continue
        </Button>
      </form>
    </AuthShell>
  );
};
