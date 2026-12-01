import { expect, test, vi } from "vitest";
import { scrub, scrubDeep, startMonitoring } from "./monitoring";

const JWT = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEifQ.c2lnbmF0dXJl";

test("scrubs tokens, feed links, signatures and notes", () => {
  const text = scrub(
    `Bearer ${JWT} /api/calendar/feed/abc123.ics?x=1 /f?sig=deadbeef {"notes": "my diary"}`,
  );
  expect(text).not.toContain(JWT);
  expect(text).not.toContain("abc123");
  expect(text).not.toContain("deadbeef");
  expect(text).not.toContain("my diary");
  expect(text).toContain("/feed/[redacted].ics");
});

test("scrubs every string in a nested report and leaves the rest", () => {
  const report = scrubDeep({ a: [{ b: `Bearer ${JWT}` }], level: "error", count: 3 });
  expect(JSON.stringify(report)).not.toContain(JWT);
  expect(report.level).toBe("error");
  expect(report.count).toBe(3);
});

test("stays off without a DSN, and never loads the SDK", async () => {
  const load = vi.fn();
  expect(await startMonitoring("", load)).toBe(false);
  expect(load).not.toHaveBeenCalled();
});

test("with a DSN it starts without personal data and drops the user", async () => {
  const init = vi.fn();
  const started = await startMonitoring(
    "https://key@o1.ingest.sentry.io/2",
    async () =>
      ({
        init,
        captureException: vi.fn(),
      }) as never,
  );
  expect(started).toBe(true);
  const options = init.mock.calls[0][0];
  expect(options.dataCollection).toMatchObject({
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
  });
  const event = options.beforeSend({ user: { id: "u1" }, message: `Bearer ${JWT}` });
  expect(event.user).toBeUndefined();
  expect(event.message).not.toContain(JWT);
});
