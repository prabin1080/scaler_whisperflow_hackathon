// fetch wrapper: every failure becomes an ApiError with a user-facing message.

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public retryable: boolean,
    public status = 0,
  ) {
    super(message);
  }
}

export const OFFLINE_MESSAGE = "You're offline. Your recording is saved on this device and will upload when you're back online.";

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(rest.headers ?? {}) },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch {
    throw new ApiError("NETWORK_OFFLINE", typeof navigator !== "undefined" && !navigator.onLine ? OFFLINE_MESSAGE : "We couldn't reach the server. Check your connection; we'll retry.", true);
  }
  if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/unlock")) {
    // Full reload on purpose: this runs outside React, and the gate cookie must be re-read.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/unlock?next=${encodeURIComponent(window.location.pathname)}`;
  }
  const body = (await res.json().catch(() => null)) as ({ error?: { code: string; message: string; retryable: boolean } } & T) | null;
  if (!res.ok) {
    const e = body?.error;
    throw new ApiError(e?.code ?? "INTERNAL", e?.message ?? `Something went wrong (${res.status}). Please try again.`, e?.retryable ?? res.status >= 500, res.status);
  }
  return body as T;
}
