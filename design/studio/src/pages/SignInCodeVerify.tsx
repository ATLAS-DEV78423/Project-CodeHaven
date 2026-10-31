import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { CodeInput } from "../ui/CodeInput.tsx";
import { Alert } from "../ui/Alert.tsx";
import { navigate } from "../lib/router.ts";
// The same control the verify page uses, imported rather than copied so the
// cooldown and its accessible name cannot drift between the two code pages.
import { Resend } from "./VerifyEmail.tsx";

export const SignInCodeVerify = () => (
  <AuthShell
    headline="No password needed"
    promise="A code in your inbox signs this device in, and nothing else."
    title="Enter your code"
    subtitle="We sent a six-digit code to your email. It works once, then it is spent."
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
        navigate("/dashboard");
      }}
    >
      <CodeInput onComplete={() => undefined} />

      <Alert tone="info">
        A code that is wrong, expired or already used gets one answer, so this page never says
        whether an address has an account.
      </Alert>

      <Button type="submit" block>
        Verify and sign in
      </Button>

      <Resend />
    </form>
  </AuthShell>
);
