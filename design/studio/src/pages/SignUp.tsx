import { AuthShell } from "../layouts/AuthShell.tsx";
import { ShimmerButton } from "../components/magicui/shimmer-button.tsx";
import { Field, PasswordField } from "../ui/Field.tsx";
import { navigate } from "../lib/router.ts";

export const SignUp = () => (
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
        <a href="#/sign-in" className="font-medium text-fg underline-offset-4 hover:underline">
          Log in
        </a>
      </>
    }
  >
    <form
      className="mt-5 flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        navigate("/verify-email");
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="First Name" placeholder="eg. John" autoComplete="given-name" required />
        <Field label="Last Name" placeholder="eg. Doe" autoComplete="family-name" required />
      </div>
      <Field
        label="Email"
        type="email"
        placeholder="Enter your email address"
        autoComplete="email"
        required
      />
      <PasswordField
        label="Password"
        placeholder="Enter your password"
        hint="Must be at least 8 characters."
        autoComplete="new-password"
        minLength={8}
        required
      />
      <ShimmerButton
        type="submit"
        background="var(--color-fg)"
        shimmerColor="var(--color-ink-950)"
        borderRadius="var(--radius-sm)"
        className="ring-focus mt-1 h-12 w-full border-transparent text-sm font-semibold text-ink-950"
      >
        Sign Up
      </ShimmerButton>
    </form>
  </AuthShell>
);
