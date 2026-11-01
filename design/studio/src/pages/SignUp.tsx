import { useState, type FormEvent } from "react";
import { AuthShell } from "../layouts/AuthShell.tsx";
import { ShimmerButton } from "../components/magicui/shimmer-button.tsx";
import { Field, PasswordField } from "../ui/Field.tsx";
import { Alert } from "../ui/Alert.tsx";
import { navigate } from "../lib/router.ts";
import { describe, signUp } from "../lib/session.ts";

const PASSWORD_MIN = 8;

export const SignUp = () => {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) return;
    if (password.length < PASSWORD_MIN) {
      // Checked here as well as on the server, so the answer is immediate and the
      // message sits next to the field rather than in a box below the button.
      setError(`Use at least ${PASSWORD_MIN} characters.`);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const outcome = await signUp({ email, password, firstName, lastName });
      if (outcome === "signed_in") {
        // Confirmation is off for this project, so the session already exists.
        navigate("/");
        return;
      }
      // The address travels in the URL so the verification page can resend to it
      // and survive a reload. It is not a secret; it is the person's own address.
      navigate(`/verify-email?email=${encodeURIComponent(email)}`);
    } catch (thrown) {
      setError(describe(thrown));
      setPending(false);
    }
  };

  return (
    <AuthShell
      step={0}
      beam
      headline="Get Started with Us"
      promise="Complete these easy steps to register your account."
      title="Sign Up Account"
      subtitle="Enter your personal data to create your account."
      socials
      footer={
        <>
          Already have an account?{" "}
          <a href="/sign-in" className="font-medium text-fg underline-offset-4 hover:underline">
            Log in
          </a>
        </>
      }
    >
      <form className="mt-5 flex flex-col gap-4" onSubmit={submit} noValidate>
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="First Name"
            placeholder="eg. John"
            autoComplete="given-name"
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
            required
          />
          <Field
            label="Last Name"
            placeholder="eg. Doe"
            autoComplete="family-name"
            value={lastName}
            onChange={(event) => setLastName(event.target.value)}
            required
          />
        </div>
        <Field
          label="Email"
          type="email"
          placeholder="Enter your email address"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <PasswordField
          label="Password"
          placeholder="Enter your password"
          hint="Must be at least 8 characters."
          autoComplete="new-password"
          minLength={PASSWORD_MIN}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />

        {error !== null && <Alert tone="error">{error}</Alert>}

        <ShimmerButton
          type="submit"
          disabled={pending}
          background="var(--color-fg)"
          shimmerColor="var(--color-ink-950)"
          borderRadius="var(--radius-sm)"
          className="ring-focus mt-1 h-12 w-full border-transparent text-sm font-semibold text-ink-950 disabled:opacity-45"
        >
          {pending ? "Creating your account…" : "Sign Up"}
        </ShimmerButton>
      </form>
    </AuthShell>
  );
};
