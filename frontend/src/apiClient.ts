import { authFetch } from "./auth/session";
import { client } from "./client/client.gen";

/** The browser's IANA time zone ("Asia/Manila"), if it reports one. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

let configured = false;

/**
 * Send the signed-in session's token and the browser's time zone with every API request.
 * The server makes a new user's settings with the zone; after that the app offers it when
 * it differs from the saved one (`TimeZonePrompt`).
 */
export function configureApiClient(): void {
  if (configured) return;
  configured = true;
  client.setConfig({ fetch: authFetch });
  client.interceptors.request.use((request) => {
    const zone = browserTimeZone();
    if (zone) request.headers.set("X-Timezone", zone);
    return request;
  });
}
