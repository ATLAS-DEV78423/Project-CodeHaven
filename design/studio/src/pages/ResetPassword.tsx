import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { PasswordField } from "../ui/Field.tsx";
import { Alert } from "../ui/Alert.tsx";
import { navigate } from "../lib/router.ts";

export const ResetPassword = () => (
  <AuthShell
    headline="Set a new password"
    promise="A new password signs out every device, including any you have forgotten about."
    title="Choose a new password"
    subtitle="Make it at least eight characters."
    footer={
      <>
        Changed your mind?{" "}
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
        navigate("/sign-in");
      }}
    >
      <PasswordField
        label="New password"
        placeholder="Enter a new password"
        hint="Must be at least 8 characters."
        autoComplete="new-password"
        minLength={8}
        required
      />
      <PasswordField
        label="Confirm password"
        placeholder="Repeat the new password"
        autoComplete="new-password"
        minLength={8}
        required
      />

      <Alert tone="info">
        Every signed-in device is signed out when this succeeds, so nobody keeps a session you
        cannot see.
      </Alert>

      <Button type="submit" block>
        Update password
      </Button>
    </form>
  </AuthShell>
);
