import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { Field, PasswordField } from "../ui/Field.tsx";
import { navigate } from "../lib/router.ts";

export const SignIn = () => (
  <AuthShell
    headline="Welcome Back"
    promise="Your sessions, lanes and shared memory are waiting."
    title="Sign In"
    subtitle="Enter your credentials to continue."
    socials
    footer={
      <>
        Don&rsquo;t have an account?{" "}
        <a href="#/sign-up" className="font-medium text-fg underline-offset-4 hover:underline">
          Sign up
        </a>
      </>
    }
  >
    <form
      className="mt-5 flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        navigate("/dashboard");
      }}
    >
      <Field
        label="Email"
        type="email"
        placeholder="Enter your email address"
        autoComplete="email"
        required
      />
      <PasswordField
        label="Password"
        placeholder="Enter your password"
        autoComplete="current-password"
        required
      />

      <div className="-mt-1 flex justify-end">
        <a
          href="#/forgot-password"
          className="text-[12px] text-fg-3 underline-offset-4 hover:text-fg hover:underline"
        >
          Forgot password?
        </a>
      </div>

      <Button type="submit" block>
        Sign In
      </Button>

      <p className="text-center text-[12px] leading-relaxed text-fg-4">
        Prefer a code?{" "}
        <button
          type="button"
          className="ring-focus rounded-[4px] text-fg-3 underline-offset-4 hover:text-fg hover:underline"
        >
          Email me a sign-in code
        </button>
      </p>
    </form>
  </AuthShell>
);
