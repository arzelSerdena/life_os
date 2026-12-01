import { afterEach, describe, expect, it, vi } from "vitest";
import { authFetch, setTokenGetter } from "./session";

function stubFetch(statuses: number[]) {
  const seen: { auth: string | null; body: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      seen.push({ auth: request.headers.get("Authorization"), body: await request.text() });
      return new Response(null, { status: statuses[seen.length - 1] ?? 200 });
    }),
  );
  return seen;
}

const post = () =>
  new Request("http://localhost/api/tasks", { method: "POST", body: '{"title":"A"}' });

describe("authFetch", () => {
  afterEach(() => setTokenGetter(null));

  it("sends requests as they are without sign-in", async () => {
    const seen = stubFetch([200]);
    await authFetch(post());
    expect(seen).toEqual([{ auth: null, body: '{"title":"A"}' }]);
  });

  it("adds the session token to every request", async () => {
    const seen = stubFetch([200]);
    setTokenGetter(async () => "token-1");
    const response = await authFetch(post());
    expect(response.status).toBe(200);
    expect(seen).toEqual([{ auth: "Bearer token-1", body: '{"title":"A"}' }]);
  });

  it("retries a 401 once with a fresh token, body and all", async () => {
    const seen = stubFetch([401, 200]);
    const getter = vi.fn(async (options?: { skipCache?: boolean }) =>
      options?.skipCache ? "fresh" : "stale",
    );
    setTokenGetter(getter);
    const response = await authFetch(post());
    expect(response.status).toBe(200);
    expect(seen).toEqual([
      { auth: "Bearer stale", body: '{"title":"A"}' },
      { auth: "Bearer fresh", body: '{"title":"A"}' },
    ]);
  });

  it("gives up after one retry", async () => {
    const seen = stubFetch([401, 401]);
    setTokenGetter(async () => "token");
    expect((await authFetch(post())).status).toBe(401);
    expect(seen).toHaveLength(2);
  });

  it("doesn't retry when signed out", async () => {
    const seen = stubFetch([401]);
    setTokenGetter(async (options) => (options?.skipCache ? null : "token"));
    expect((await authFetch(post())).status).toBe(401);
    expect(seen).toHaveLength(1);
  });
});
