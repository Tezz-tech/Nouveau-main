/**
 * API client. The access token lives only in memory (never localStorage); the refresh token is an
 * httpOnly cookie the browser sends by itself. Refreshes are single-flight: the server treats a
 * second use of the same refresh token as theft and ends the session, so concurrent 401s must
 * share one refresh call.
 */
/**
 * Where the API is. Empty means the same site (a proxy or rewrite sends /api to the server, which
 * keeps the sign-in cookie first-party). Set VITE_API_URL only if the API is on another domain.
 */
const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
export const apiUrl = (path) => `${BASE}/api${path}`;

let accessToken = null;
let refreshing = null;
const listeners = new Set();

let impersonation = null;
/** While an admin views a customer (read-only), this token is used instead of their own. */
export const setImpersonation = (token) => {
  impersonation = token;
  listeners.forEach((fn) => fn(getAccessToken()));
};
export const isImpersonating = () => Boolean(impersonation);
export const getAccessToken = () => impersonation ?? accessToken;
export const setAccessToken = (t) => {
  accessToken = t;
  listeners.forEach((fn) => fn(t));
};
/** Subscribe to token changes (the socket reconnects with a fresh token). */
export const onTokenChange = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

async function raw(method, path, body, token) {
  const res = await fetch(apiUrl(path), {
    method,
    credentials: 'include',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/** Exchange the refresh cookie for a new access token. Returns the user, or null if signed out. */
export function refreshSession() {
  refreshing ??= raw('POST', '/auth/refresh')
    .then((d) => {
      setAccessToken(d.accessToken);
      return d.user;
    })
    .catch(() => {
      setAccessToken(null);
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function api(method, path, body) {
  try {
    return await raw(method, path, body, getAccessToken());
  } catch (err) {
    if (
      err.status === 401 &&
      ['invalid_token', 'unauthenticated'].includes(err.code) &&
      path !== '/auth/refresh'
    ) {
      // An impersonation token cannot be refreshed: it simply ends.
      if (impersonation) {
        setImpersonation(null);
        throw err;
      }
      if (await refreshSession()) return raw(method, path, body, accessToken);
    }
    throw err;
  }
}

/** Download a file the API generates (CSV, JSON) with the signed-in token. */
export async function download(path, filename) {
  const res = await fetch(apiUrl(path), {
    credentials: 'include',
    headers: getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {},
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, body);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const get = (p) => api('GET', p);
export const post = (p, b) => api('POST', p, b);
export const put = (p, b) => api('PUT', p, b);
export const patch = (p, b) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);
