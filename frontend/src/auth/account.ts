import { createContext, useContext } from "react";

/**
 * Sign-in is on when the build has a Clerk publishable key and the local bypass is off.
 * Without it the app runs as the local developer, as the API does with its own bypass.
 */
export const CLERK_PUBLISHABLE_KEY: string | undefined =
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || undefined;
export const AUTH_BYPASS =
  import.meta.env.VITE_DEV_AUTH_BYPASS === "true" || !CLERK_PUBLISHABLE_KEY;

/** Who is using the app, for the profile menu and Settings › Account. */
export type Account = {
  /** "clerk" when signed in, "local" with the development bypass. */
  mode: "clerk" | "local";
  name: string;
  email: string | null;
  imageUrl: string | null;
  plan: "Free" | "Pro";
  /** Ends the session; null when there is nothing to sign out of. */
  signOut: (() => Promise<void>) | null;
};

export const LOCAL_ACCOUNT: Account = {
  mode: "local",
  name: "Local user",
  email: null,
  imageUrl: null,
  plan: "Free",
  signOut: null,
};

export const AccountContext = createContext<Account>(LOCAL_ACCOUNT);

export function useAccount(): Account {
  return useContext(AccountContext);
}

/** One or two letters for an avatar without a picture. */
export function initials(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "");
  return letters.join("") || "?";
}
