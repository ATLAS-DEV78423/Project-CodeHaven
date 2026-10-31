import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Alert } from "../ui/Alert.tsx";
import { navigate } from "../lib/router.ts";

/**
 * Passwordless sign in. No `step`: this is not one of the three onboarding
 * steps, so the rail would claim progress the person has not made.
 */
export const SignInCode = () => (
  <AuthShell
    headline="Sign in with a code"
    promise="Nothing to remember, and no password stored on this device."
    title="Email me a code"
    subtitle="We send six digits. They expire in ten minutes and work once."
    footer={
      <>
        Prefer a password?{" "}
        <a href="#/sign-in" className="font-medium text-fg underline-offset-4 hover:underline">
          Sign in with one
        </a>
      </>
    }
  >
    <form
      className="mt-6 flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        navigate("/sign-in/code/verify");
      }}
    >
      <Field
        label="Email"
        type="email"
        placeholder="Enter your email address"
        autoComplete="email"
        required
      />

      <Alert tone="info">
        The code goes to that address and nowhere else. If it does not arrive, check the spelling
        before asking for another.
      </Alert>

      <Button type="submit" block>
        Send code
      </Button>
    </form>
  </AuthShell>
);
