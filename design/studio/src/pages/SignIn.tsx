import { useState, type FormEvent } from "react";
import { AuthShell } from "../layouts/AuthShell.tsx";
import { Button } from "../ui/Button.tsx";
import { Field, PasswordField } from "../ui/Field.tsx";
import { Alert } from "../ui/Alert.tsx";
import { navigate } from "../lib/router.ts";
import { describe, oauthError, queryParam, signIn } from "../lib/session.ts";

export const SignIn = () => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // A provider that failed lands back here with `?error=`, so the page has to be
  // able to say why — otherwise a cancelled GitHub sign-in looks like a dead link.
  const [providerError] = useState(() => {
    const code = queryParam("error");
    return code === null ? null : oauthError(code);
  });
  const [error, setError] = useState<string | null>(providerError);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      await signIn(email, password);
      // Not `/dashboard` directly: `/` is the resolver, and it is the only place
      // that decides between a workspace, no membership, and signed out.
      navigate("/");
    } catch (thrown) {
      setError(describe(thrown));
      setPending(false);
    }
  };

  return (
    <AuthShell
      headline="Welcome Back"
      promise="Your sessions, lanes and shared memory are waiting."
      title="Sign In"
      subtitle="Enter your credentials to continue."
      socials
      footer={
        <>
          Don&rsquo;t have an account?{" "}
          <a href="/sign-up" className="font-medium text-fg underline-offset-4 hover:underline">
            Sign up
          </a>
        </>
      }
    >
      <form className="mt-5 flex flex-col gap-4" onSubmit={submit} noValidate>
        <Field
          label="Email"
          type="email"
          placeholder="Enter your email address"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <PasswordField
          label="Password"
          placeholder="Enter your password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />

        <div className="-mt-1 flex justify-end">
          <a
            href="/forgot-password"
            className="text-[12px] text-fg-3 underline-offset-4 hover:text-fg hover:underline"
          >
            Forgot password?
          </a>
        </div>

        {error !== null && <Alert tone="error">{error}</Alert>}

        <Button type="submit" block disabled={pending}>
          {pending ? "Signing in…" : "Sign In"}
        </Button>

        <p className="text-center text-[12px] leading-relaxed text-fg-4">
          Prefer a code?{" "}
          <a
            href="/sign-in/code"
            className="ring-focus rounded-[4px] text-fg-3 underline-offset-4 hover:text-fg hover:underline"
          >
            Email me a sign-in code
          </a>
        </p>
      </form>
    </AuthShell>
  );
};
