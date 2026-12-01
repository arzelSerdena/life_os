/**
 * Crash reports to Sentry, only in builds made with `VITE_SENTRY_DSN`. The SDK loads after
 * the app starts (`import()`), so it never weighs on the first load, and reports carry no
 * user details, cookies, headers, bodies or query strings. Every string left in a report is
 * scrubbed the way the server scrubs its logs (`app/log_scrub.py`).
 */

type Sentry = typeof import("@sentry/react");

const REDACTED = "[redacted]";

const PATTERNS: [RegExp, string][] = [
  [/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, REDACTED],
  [/(bearer\s+)[^\s,;'"]+/gi, `$1${REDACTED}`],
  [/(\/feed\/)[^/\s?#'"]+?(\.ics)/g, `$1${REDACTED}$2`],
  [
    /([?&](?:sig|token|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)=)[^&\s'"]+/gi,
    `$1${REDACTED}`,
  ],
  [/(["']notes["']\s*:\s*)(["'])(?:\.|(?!\2)[\s\S])*\2/g, `$1$2${REDACTED}$2`],
];

export function scrub(text: string): string {
  return PATTERNS.reduce(
    (value, [pattern, replacement]) => value.replace(pattern, replacement),
    text,
  );
}

/** Scrubs every string in a report, keys included, wherever it sits. */
export function scrubDeep<T>(value: T): T {
  if (typeof value === "string") return scrub(value) as T;
  if (Array.isArray(value)) return value.map(scrubDeep) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [scrub(key), scrubDeep(inner)]),
    ) as T;
  }
  return value;
}

let sentry: Sentry | null = null;

export async function startMonitoring(
  dsn = import.meta.env.VITE_SENTRY_DSN,
  load: () => Promise<Sentry> = () => import("@sentry/react"),
): Promise<boolean> {
  if (!dsn) return false;
  const loaded = await load();
  loaded.init({
    dsn,
    environment: import.meta.env.MODE,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    beforeSend: (event) => {
      delete event.user;
      return scrubDeep(event);
    },
    beforeBreadcrumb: (breadcrumb) => scrubDeep(breadcrumb),
  });
  sentry = loaded;
  return true;
}

/** Reports an error the app caught itself (an error boundary), when reporting is on. */
export function reportError(error: unknown, componentStack?: string | null): void {
  sentry?.captureException(error, componentStack ? { extra: { componentStack } } : undefined);
}
