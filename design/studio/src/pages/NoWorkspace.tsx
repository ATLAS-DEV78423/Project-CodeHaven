import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { FlowButton } from "../ui/FlowButton.tsx";
import { Alert } from "../ui/Alert.tsx";
import { navigate } from "../lib/router.ts";

export const NoWorkspace = () => (
  <AuthShell
    headline="One step left"
    promise="An account is not a workspace. Somebody has to let you into theirs, or you make your own."
    title="No workspace yet"
    subtitle="This account is signed in but is not a member of any workspace."
    footer={
      <>
        Signed in as someone else?{" "}
        <a href="/sign-in" className="font-medium text-fg underline-offset-4 hover:underline">
          Switch account
        </a>
      </>
    }
  >
    <div className="mt-6 flex flex-col gap-4">
      <Alert tone="info">
        Ask an owner for an invite. When they send one, open the link and you will land back here
        with the workspace attached.
      </Alert>

      <FlowButton block onClick={() => navigate("/onboarding/workspace")}>
        Create a workspace instead
      </FlowButton>
      <Button variant="secondary" block onClick={() => navigate("/signed-out")}>
        Sign out
      </Button>
    </div>
  </AuthShell>
);
