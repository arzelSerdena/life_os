/**
 * The signed-in session's token, for the API client.
 *
 * Clerk's session tokens live 60 seconds, so every request asks for one (Clerk caches it
 * and refreshes it ahead of expiry). If the API still answers 401 (the token expired in
 * flight, or the clock drifted), the request is sent once more with a freshly minted token.
 * Without sign-in (the local bypass), no getter is set and requests go out as they are.
 */

export type TokenGetter = (options?: { skipCache?: boolean }) => Promise<string | null>;

let tokenGetter: TokenGetter | null = null;

export function setTokenGetter(getter: TokenGetter | null): void {
  tokenGetter = getter;
}

function withToken(request: Request, token: string | null): Request {
  if (token) request.headers.set("Authorization", `Bearer ${token}`);
  return request;
}

/** `fetch` for the API client: adds the session token, and retries a 401 once. */
export async function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const getter = tokenGetter;
  if (!getter) return fetch(input, init);
  const request = new Request(input, init);
  // Cloned before sending: a sent request's body can't be read again.
  const retry = request.clone();
  const response = await fetch(withToken(request, await getter()));
  if (response.status !== 401) return response;
  const fresh = await getter({ skipCache: true });
  if (!fresh) return response;
  return fetch(withToken(retry, fresh));
}
