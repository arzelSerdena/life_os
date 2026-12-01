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
 * Send the browser's time zone with every API request. The server makes a new user's
 * settings with it, and adopts it while their saved zone is still the UTC default.
 */
export function configureApiClient(): void {
  if (configured) return;
  configured = true;
  client.interceptors.request.use((request) => {
    const zone = browserTimeZone();
    if (zone) request.headers.set("X-Timezone", zone);
    return request;
  });
}
