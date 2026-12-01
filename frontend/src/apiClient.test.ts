import { afterEach, describe, expect, it, vi } from "vitest";
import { browserTimeZone, configureApiClient } from "./apiClient";
import { getSettings } from "./client/sdk.gen";

describe("configureApiClient", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends the browser's time zone with every request", async () => {
    const fetchMock = vi.fn(async (_request: Request) => Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      timeZone: "Asia/Manila",
    } as Intl.ResolvedDateTimeFormatOptions);

    configureApiClient();
    configureApiClient(); // only one interceptor, however often it is called
    await getSettings();

    const request = fetchMock.mock.calls[0]?.[0];
    expect(request?.headers.get("X-Timezone")).toBe("Asia/Manila");
  });

  it("reports no zone when the browser can't say", () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(() => {
      throw new Error("no Intl");
    });

    expect(browserTimeZone()).toBeUndefined();
  });
});
