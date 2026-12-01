import { SignIn, SignUp } from "@clerk/react";
import { useLocation } from "react-router";
import { APP_NAME } from "../../brand";

/**
 * The calm screen a signed-out visitor sees: the name, one line, and Clerk's form on the
 * canvas, nothing else. `/sign-up` shows the sign-up form; every other address signs in,
 * then returns to it.
 */
export function SignInPage() {
  const { pathname, search } = useLocation();
  const signingUp = pathname.startsWith("/sign-up");
  const returnTo = pathname.startsWith("/sign-in") ? "/" : `${pathname}${search}`;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-(--bg-canvas) px-4 py-10">
      <header className="flex flex-col items-center gap-1 text-center">
        <h1 className="type-page-title text-(--text-primary)">{APP_NAME}</h1>
        <p className="type-body text-(--text-secondary)">
          {signingUp ? "Make a calm home for your life’s plans." : "Welcome back."}
        </p>
      </header>
      {signingUp ? (
        <SignUp routing="hash" signInUrl="/sign-in" fallbackRedirectUrl="/" />
      ) : (
        <SignIn routing="hash" signUpUrl="/sign-up" fallbackRedirectUrl={returnTo} />
      )}
    </main>
  );
}
