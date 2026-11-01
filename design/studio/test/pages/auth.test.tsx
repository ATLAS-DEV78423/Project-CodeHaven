import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { SignIn } from "../../src/pages/SignIn.tsx";
import { SignUp } from "../../src/pages/SignUp.tsx";
import { SignInCode } from "../../src/pages/SignInCode.tsx";
import { SignInCodeVerify } from "../../src/pages/SignInCodeVerify.tsx";
import { VerifyEmail } from "../../src/pages/VerifyEmail.tsx";
import { Invite } from "../../src/pages/Invite.tsx";
import { ForgotPassword } from "../../src/pages/ForgotPassword.tsx";
import { ResetPassword } from "../../src/pages/ResetPassword.tsx";
import { SignedOut } from "../../src/pages/SignedOut.tsx";
import { NoWorkspace } from "../../src/pages/NoWorkspace.tsx";

const digits = (html: string): number => html.match(/Digit \d of 6/g)?.length ?? 0;

describe("the auth routes", () => {
  it("offers password reset and the passwordless route from sign in", () => {
    const html = renderToHtml(<SignIn />);
    expect(html).toContain("/forgot-password");
    expect(html).toContain("/sign-in/code");
  });

  it("offers no provider button at all", () => {
    // The account lives in this project's own API now: registration writes a row
    // and mails a six-digit code, and nothing exchanges a GitHub token for a
    // session. A button here would be a link to a route that cannot complete —
    // the same lie as the Google button that had no handler, only longer-lived.
    for (const html of [renderToHtml(<SignIn />), renderToHtml(<SignUp />)]) {
      expect(html).not.toContain("Continue with GitHub");
      expect(html).not.toContain("oauth/start");
      expect(html).not.toContain("Google");
    }
  });

  it("gives the verification field six labelled digits", () => {
    expect(digits(renderToHtml(<VerifyEmail />))).toBe(6);
  });

  it("gives the passwordless field six labelled digits", () => {
    expect(digits(renderToHtml(<SignInCodeVerify />))).toBe(6);
  });

  it("does not name the workspace before sign in, because the API cannot", () => {
    const html = renderToHtml(<Invite />);
    expect(html).toContain("You have been invited");
    expect(html).not.toContain("Acme API");
    expect(html).not.toMatch(/joined|workspace name is/i);
  });

  it("never says whether an address has an account", () => {
    expect(renderToHtml(<ForgotPassword />)).not.toMatch(/no account|not registered|does not exist/i);
  });

  it("keeps the passwordless journey out of the three-step rail", () => {
    expect(renderToHtml(<SignInCode />)).not.toContain("Onboarding progress");
    expect(renderToHtml(<SignInCodeVerify />)).not.toContain("Onboarding progress");
  });

  it("puts the resend cooldown in the accessible name, not only in the ring", () => {
    const html = renderToHtml(<VerifyEmail />);
    expect(html).toMatch(/Send a new code in 30 seconds/);
    expect(html).toMatch(/disabled/);
  });

  it("puts the same cooldown on the passwordless verify page", () => {
    expect(renderToHtml(<SignInCodeVerify />)).toMatch(/Send a new code in 30 seconds/);
  });

  it("asks for an address before sending a passwordless code", () => {
    const html = renderToHtml(<SignInCode />);
    expect(html).toContain("Send code");
    expect(html).toContain('type="email"');
  });

  it("names what each quiet page did and what happens next", () => {
    expect(renderToHtml(<ResetPassword />)).toContain("Update password");
    expect(renderToHtml(<SignedOut />)).toContain("Sign in again");
    expect(renderToHtml(<NoWorkspace />)).toContain("Create a workspace");
  });
});
