import { useState, type FormEvent } from "react";
import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { CodeInput } from "../ui/CodeInput.tsx";
import { Alert } from "../ui/Alert.tsx";
import { BlurFade } from "../components/magicui/blur-fade.tsx";
import { Resend } from "../ui/Resend.tsx";
import { navigate } from "../lib/router.ts";
import { describe, queryParam, resendConfirmation, verifyEmail } from "../lib/session.ts";

export const VerifyEmail = () => {
  // Set by sign-up. Absent when the page is opened directly — then the code has
  // nowhere to be checked against and the form says so instead of guessing.
  const [email] = useState(() => queryParam("email") ?? "");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) return;
    if (email === "") {
      setError("Start again from sign up — this page does not know which address to confirm.");
      return;
    }
    if (code.length !== 6) {
      setError("Enter all six digits.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      await verifyEmail(email, code);
      // Confirming signs the person in, so the next question is the workspace one.
      navigate("/onboarding/workspace");
    } catch (thrown) {
      setError(describe(thrown));
      setPending(false);
    }
  };

  return (
    <AuthShell
      step={0}
      headline="Get Started with Us"
      promise="Complete these easy steps to register your account."
      title="Check your inbox"
      subtitle={
        email === ""
          ? "We sent a six-digit code to your email address."
          : `We sent a six-digit code to ${email}.`
      }
      footer={
        <>
          Wrong address?{" "}
          <a href="/sign-up" className="font-medium text-fg underline-offset-4 hover:underline">
            Start again
          </a>
        </>
      }
    >
      <form className="mt-6 flex flex-col gap-4" onSubmit={submit} noValidate>
        <CodeInput onComplete={setCode} invalid={error !== null} />

        <BlurFade delay={0.1}>
          {sent ? (
            <Alert tone="success">Sent. It can take a minute to arrive.</Alert>
          ) : (
            <Alert tone="info">
              A wrong, expired or already-used code gets the same answer, so this page never says
              whether an address has an account.
            </Alert>
          )}
        </BlurFade>

        {error !== null && <Alert tone="error">{error}</Alert>}

        <Button type="submit" block disabled={pending}>
          {pending ? "Verifying…" : "Verify email"}
        </Button>

        <Resend
          onResend={() => {
            if (email === "") {
              setError("Start again from sign up — this page does not know which address to resend to.");
              return;
            }
            setSent(false);
            resendConfirmation(email).then(
              () => setSent(true),
              (thrown: unknown) => setError(describe(thrown)),
            );
          }}
        />
      </form>
    </AuthShell>
  );
};
