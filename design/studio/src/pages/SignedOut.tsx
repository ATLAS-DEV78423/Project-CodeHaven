import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { Alert } from "../ui/Alert.tsx";
import { navigate } from "../lib/router.ts";

export const SignedOut = () => (
  <AuthShell
    headline="See you soon"
    promise="This device no longer holds a session. Your workspace is untouched."
    title="You are signed out"
    subtitle="The refresh token on this device was revoked."
  >
    <div className="mt-6 flex flex-col gap-4">
      <Alert tone="success">
        Signing out revokes this device only. Other devices stay signed in until they expire or you
        revoke them from settings.
      </Alert>
      <Button block onClick={() => navigate("/sign-in")}>
        Sign in again
      </Button>
    </div>
  </AuthShell>
);
