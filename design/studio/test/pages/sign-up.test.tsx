import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { SignUp } from "../../src/pages/SignUp.tsx";
import { AuthShell } from "../../src/layouts/AuthShell.tsx";

describe("sign up", () => {
  const html = renderToHtml(<SignUp />);

  it("carries the reference's headline and promise", () => {
    expect(html).toContain("Get Started with Us");
    expect(html).toContain("Complete these easy steps to register your account.");
  });

  it("keeps the headline on one line, the defect this page exists to prevent", () => {
    expect(html).toMatch(/<h1[^>]*whitespace-nowrap/);
  });

  it("marks the first step as current and the others as not", () => {
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("Sign up your account");
    expect(html).toContain("Set up your workspace");
  });

  it("labels every field, so no input is placeholder-only", () => {
    for (const label of ["First Name", "Last Name", "Email", "Password"]) {
      expect(html).toContain(`>${label}<`);
    }
  });

  it("says the password rule rather than leaving it to the browser", () => {
    // Twelve is the API's minimum, not a preference: a form that accepts ten
    // characters and is then refused by the server wastes the person's typing.
    expect(html).toContain("Must be at least 12 characters.");
    expect(html).toContain('minLength="12"');
  });

  it("makes the vendored shimmer the submit control, not a button that cannot submit", () => {
    expect(html).toMatch(/<button[^>]*data-vendored[^>]*type="submit"/);
    expect(html).toContain("Sign Up");
  });

  it("traces the card edge with the beam", () => {
    expect(html).toContain("offset-path");
  });
});

describe("the shell the other auth pages share", () => {
  const bare = renderToHtml(
    <AuthShell headline="Welcome Back" promise="Pick up where you left off." title="Sign In" subtitle="Enter your details.">
      <p>form</p>
    </AuthShell>,
  );

  it("draws no beam unless the page asks for one", () => {
    expect(bare).not.toContain("offset-path");
  });
});
