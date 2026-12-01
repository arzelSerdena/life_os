import { ClerkProvider, useAuth, useClerk, useUser } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router";
import { SignInPage } from "../features/auth/SignInPage";
import {
  type Account,
  AccountContext,
  AUTH_BYPASS,
  CLERK_PUBLISHABLE_KEY,
  LOCAL_ACCOUNT,
} from "./account";
import { setTokenGetter } from "./session";

/** Clerk's sign-in, styled with the app's tokens: brand purple, the app's font and radii. */
const APPEARANCE = {
  variables: {
    colorPrimary: "var(--color-brand-700)",
    fontFamily: "var(--font-sans)",
    borderRadius: "8px",
  },
};

/**
 * Signs the user in before the app shows. With the local bypass (no Clerk key, or
 * `VITE_DEV_AUTH_BYPASS=true`), the app runs as the local developer, as before sign-in.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  if (AUTH_BYPASS || !CLERK_PUBLISHABLE_KEY) {
    return <AccountContext.Provider value={LOCAL_ACCOUNT}>{children}</AccountContext.Provider>;
  }
  return (
    <ClerkProvider
      publishableKey={CLERK_PUBLISHABLE_KEY}
      routerPush={(to) => navigate(to)}
      routerReplace={(to) => navigate(to, { replace: true })}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
      afterSignOutUrl="/sign-in"
      appearance={APPEARANCE}
    >
      <SignedInGate>{children}</SignedInGate>
    </ClerkProvider>
  );
}

function SignedInGate({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const { user } = useUser();
  const clerk = useClerk();
  const queryClient = useQueryClient();

  // Set while rendering, so the first queries the app makes already carry the token.
  setTokenGetter(isSignedIn ? getToken : null);

  // Another user's cached data must never show: drop it whenever the user changes.
  const lastUser = useRef(userId);
  useEffect(() => {
    if (lastUser.current !== userId) {
      lastUser.current = userId;
      queryClient.clear();
    }
  }, [userId, queryClient]);

  const account = useMemo<Account>(
    () => ({
      mode: "clerk",
      name: user?.fullName || user?.username || user?.primaryEmailAddress?.emailAddress || "You",
      email: user?.primaryEmailAddress?.emailAddress ?? null,
      imageUrl: user?.hasImage ? user.imageUrl : null,
      plan: "Free",
      signOut: () => clerk.signOut(),
    }),
    [user, clerk],
  );

  if (!isLoaded) return null;
  if (!isSignedIn) return <SignInPage />;
  return <AccountContext.Provider value={account}>{children}</AccountContext.Provider>;
}
