import { useEffect, useState } from "react";
import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { Alert } from "../ui/Alert.tsx";
import { navigate } from "../lib/router.ts";
import { signOut } from "../lib/session.ts";

/**
 * Arriving here *is* the sign-out. The page claims this device holds no session,
 * so it revokes one rather than trusting whoever navigated to it: a link that
 * reached this page without signing out would otherwise make the claim false.
 */
export const SignedOut = () => {
  const [done, setDone] = useState(false);

  useEffect(() => {
    let live = true;
    // `signOut` never throws: the server is the authority on the cookie, but the
    // person is owed the signed-out page even if the request fails.
    void signOut().then(() => {
      if (live) setDone(true);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <AuthShell
      headline="See you soon"
      promise="This device no longer holds a session. Your workspace is untouched."
      title="You are signed out"
      subtitle="The refresh token on this device was revoked."
    >
      <div className="mt-6 flex flex-col gap-4">
        <Alert tone={done ? "success" : "info"}>
          {done
            ? "Signing out revokes this device only. Other devices stay signed in until they expire or you revoke them from settings."
            : "Revoking this device's session…"}
        </Alert>
        <Button block onClick={() => navigate("/sign-in")}>
          Sign in again
        </Button>
      </div>
    </AuthShell>
  );
};
