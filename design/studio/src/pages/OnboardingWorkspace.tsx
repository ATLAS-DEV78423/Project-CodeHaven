import { useState } from "react";
import { AuthShell } from "../layouts/AuthShell.tsx";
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

export const OnboardingWorkspace = () => {
  const [name, setName] = useState("Acme API");
  const slug = slugify(name);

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
          placeholder="https://github.com/acme/api.git"
          hint="Optional. CodeHaven canonicalises it, so two spellings of one remote match."
        />

        <Alert tone="info">
          Creating a workspace does not switch this device into it. You will be asked to select it
          on the next screen.
        </Alert>

        <Button type="submit" block className="mt-1">
          Continue
        </Button>
      </form>
    </AuthShell>
  );
};
