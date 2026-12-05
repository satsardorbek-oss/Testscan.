/**
 * In-memory Bearer token store and authenticated fetch wrapper.
 * Keeps auth tokens strictly in JS memory (never in localStorage or sessionStorage).
 */

let accessToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  accessToken = token;
}

export function getAuthToken(): string | null {
  return accessToken;
}

export function setOnUnauthorized(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

export async function authFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const headers = new Headers(init?.headers ?? {});
  if (accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }

  const res = await fetch(input, {
    ...init,
    credentials: init?.credentials ?? 'include',
    headers,
  });

  if (res.status === 401 && onUnauthorizedHandler) {
    accessToken = null;
    onUnauthorizedHandler();
  }

  return res;
}
