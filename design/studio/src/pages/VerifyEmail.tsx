import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { CodeInput } from "../ui/CodeInput.tsx";
import { Alert } from "../ui/Alert.tsx";
import { BlurFade } from "../components/magicui/blur-fade.tsx";
import { Resend } from "../ui/Resend.tsx";
import { navigate } from "../lib/router.ts";

export const VerifyEmail = () => (
  <AuthShell
    step={0}
    headline="Get Started with Us"
    promise="Complete these easy steps to register your account."
    title="Check your inbox"
    subtitle="We sent a six-digit code to your email address."
    footer={
      <>
        Wrong address?{" "}
        <a href="#/sign-up" className="font-medium text-fg underline-offset-4 hover:underline">
          Start again
        </a>
      </>
    }
  >
    <form
      className="mt-6 flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        navigate("/onboarding/workspace");
      }}
    >
      <CodeInput onComplete={() => undefined} />

      <BlurFade delay={0.1}>
        <Alert tone="info">
          A wrong, expired or already-used code gets the same answer, so this page never says
          whether an address has an account.
        </Alert>
      </BlurFade>

      <Button type="submit" block>
        Verify email
      </Button>

      <Resend />
    </form>
  </AuthShell>
);
