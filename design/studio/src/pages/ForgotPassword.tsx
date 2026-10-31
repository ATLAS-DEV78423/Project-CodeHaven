import { useState } from "react";
import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Alert } from "../ui/Alert.tsx";

export const ForgotPassword = () => {
  const [sent, setSent] = useState(false);

  return (
    <AuthShell
      headline="Reset your password"
      promise="We will send a link that sets a new one. Nothing changes until you use it."
      title="Forgot your password?"
      subtitle="Enter the address you signed up with."
      footer={
        <>
          Remembered it?{" "}
          <a href="#/sign-in" className="font-medium text-fg underline-offset-4 hover:underline">
            Back to log in
          </a>
        </>
      }
    >
      <form
        className="mt-6 flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setSent(true);
        }}
      >
        <Field
          label="Email"
          type="email"
          placeholder="Enter your email address"
          autoComplete="email"
          required
        />

        {sent ? (
          <Alert tone="success">
            If that address has an account, a reset link is on its way. The message is the same
            either way, so this page cannot be used to discover who has an account.
          </Alert>
        ) : (
          <Alert tone="info">
            The link expires in 30 minutes and can be used once.
          </Alert>
        )}

        <Button type="submit" block disabled={sent}>
          {sent ? "Link sent" : "Send reset link"}
        </Button>

        <p className="text-center text-[12px] leading-relaxed text-fg-4">
          Or sign in with a code instead —{" "}
          <a
            href="#/sign-in/code"
            className="ring-focus rounded-[4px] text-fg-3 underline-offset-4 hover:text-fg hover:underline"
          >
            no password needed
          </a>
          .
        </p>
      </form>
    </AuthShell>
  );
};
