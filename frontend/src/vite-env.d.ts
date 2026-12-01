/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Clerk's publishable key; without it the app runs as the local developer. */
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string;
  /** "true" skips sign-in even with a Clerk key (local development). */
  readonly VITE_DEV_AUTH_BYPASS?: string;
  /** Sentry DSN for crash reports (`src/monitoring.ts`); none means no reports. */
  readonly VITE_SENTRY_DSN?: string;
}
