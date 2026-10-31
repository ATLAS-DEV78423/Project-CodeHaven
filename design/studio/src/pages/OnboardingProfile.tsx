import { useState } from "react";
import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { navigate } from "../lib/router.ts";

const initialsOf = (value: string): string =>
  value
    .split(/\s+/)
    .filter((part) => part !== "")
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

export const OnboardingProfile = () => {
  const [displayName, setDisplayName] = useState("John Doe");
  const initials = initialsOf(displayName) === "" ? "—" : initialsOf(displayName);

  return (
    <AuthShell
      step={2}
      headline="Get Started with Us"
      promise="Complete these easy steps to register your account."
      title="Set up your profile"
      subtitle="How teammates will see you inside a session."
      footer={
        <>
          Everything here is editable later in{" "}
          <a href="#/dashboard" className="font-medium text-fg underline-offset-4 hover:underline">
            settings
          </a>
          .
        </>
      }
    >
      <form
        className="mt-5 flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          navigate("/dashboard");
        }}
      >
        <div className="rounded-[10px] border border-line bg-ink-800 px-4 py-3.5">
          <div className="flex items-center gap-4">
            <span
              aria-hidden
              className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-violet-500/15 text-[17px] font-semibold text-violet-300"
            >
              {initials}
            </span>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium text-fg">
                {displayName === "" ? "Your name" : displayName}
              </p>
              <p className="mt-0.5 text-[12px] leading-snug text-fg-4">
                Initials only — the API has no avatar field, so there is no upload here.
              </p>
            </div>
          </div>
        </div>

        <Field
          label="Display name"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          placeholder="eg. John Doe"
          autoComplete="name"
          hint="Initials are drawn from this, live."
          required
        />

        <Field
          label="Role"
          placeholder="eg. Backend engineer"
          hint="Optional. Shown next to your name in the presence list."
        />

        <Button type="submit" block className="mt-1">
          Finish setup
        </Button>
      </form>
    </AuthShell>
  );
};
