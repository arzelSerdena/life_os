import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { getSettingsOptions } from "../../client/@tanstack/react-query.gen";

// Only a new account ever sees the dialog, so its code (and the time zone list) loads then.
const WelcomeDialog = lazy(() =>
  import("./WelcomeDialog").then((module) => ({ default: module.WelcomeDialog })),
);

/** Shows the welcome dialog once, to a new account (settings with no `onboarded_at`). */
export function WelcomeHost() {
  const settings = useQuery(getSettingsOptions());
  if (!settings.data || settings.data.onboarded_at !== null) return null;
  return (
    <Suspense fallback={null}>
      <WelcomeDialog savedZone={settings.data.timezone} />
    </Suspense>
  );
}
