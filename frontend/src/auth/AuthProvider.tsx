import { lazy, type ReactNode, Suspense } from "react";
import { AccountContext, AUTH_BYPASS, CLERK_PUBLISHABLE_KEY, LOCAL_ACCOUNT } from "./account";

// Clerk is a large download; only builds with a Clerk key fetch it.
const ClerkAuth = lazy(() =>
  import("./ClerkAuth").then((module) => ({ default: module.ClerkAuth })),
);

/**
 * Signs the user in before the app shows. With the local bypass (no Clerk key, or
 * `VITE_DEV_AUTH_BYPASS=true`), the app runs as the local developer, as before sign-in.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  if (AUTH_BYPASS || !CLERK_PUBLISHABLE_KEY) {
    return <AccountContext.Provider value={LOCAL_ACCOUNT}>{children}</AccountContext.Provider>;
  }
  return (
    <Suspense fallback={null}>
      <ClerkAuth publishableKey={CLERK_PUBLISHABLE_KEY}>{children}</ClerkAuth>
    </Suspense>
  );
}
