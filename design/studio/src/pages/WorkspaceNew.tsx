import { useState } from "react";
import { Alert } from "../ui/Alert.tsx";
import { FlowButton } from "../ui/FlowButton.tsx";
import { Field } from "../ui/Field.tsx";
import { Wordmark } from "../ui/Wordmark.tsx";
import { navigate } from "../lib/router.ts";
import { slugify } from "../lib/remote.ts";
import { createWorkspace, selectWorkspace } from "../lib/api.ts";
import { SessionError } from "../lib/http.ts";

export const createAndSelectWorkspace = async (name: string): Promise<void> => {
  const { workspaceId } = await createWorkspace(name);
  await selectWorkspace(workspaceId);
};

export const submitWorkspaceCreation = async (name: string): Promise<void> => {
  await createAndSelectWorkspace(name);
  navigate("/dashboard");
};

/**
 * Creation is a form on the app background, not a framed editor page: there is
 * still no workspace to put in a frame.
 */
export const WorkspaceNew = () => {
  const [name, setName] = useState("Acme API");
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState("");
  const slug = slugify(name);

  return (
    <div className="grid min-h-full w-full place-items-center bg-ink-950 px-4 py-10">
      <div className="card-shadow w-full max-w-[460px] rounded-[24px] border border-line bg-ink-900 p-6 sm:p-7">
        <Wordmark className="text-fg-2" />

        <h1 className="mt-6 text-[24px] font-semibold tracking-[-0.02em] text-fg">Create a workspace</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-3">
          A workspace holds its members, its repository and the sessions they share.
        </p>

        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() === "" || pending) return;
            setPending(true);
            setRefusal("");
            void submitWorkspaceCreation(name.trim())
              .catch((error: unknown) => {
                setRefusal(error instanceof SessionError ? error.message : "Workspace creation was refused.");
              })
              .finally(() => setPending(false));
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
            hint="Taken from the name. The slug is what the URL carries and what teammates see."
            className="[&_input]:text-fg-3"
          />

          <Alert tone="info">
            Creating a workspace does not switch this device into it. The device session is bound at
            sign-in, so your editor stays where it is.
          </Alert>

          <FlowButton type="submit" block className="mt-1" disabled={pending || name.trim() === ""}>
            {pending ? "Creating workspace…" : "Create workspace"}
          </FlowButton>
        </form>

        {refusal !== "" && <p role="alert" className="mt-3 text-[12px] text-danger">{refusal}</p>}

        <p className="mt-4 text-[11px] leading-relaxed text-fg-4">
          Creates a workspace through the server, then selects it for this browser session.
        </p>
      </div>
    </div>
  );
};
