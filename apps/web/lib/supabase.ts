import { SUPABASE_KEY, SUPABASE_URL } from "./env";

/**
 * Thin PostgREST client over fetch — the service-role key bypasses RLS,
 * so every call must stay server-side (route handlers only).
 */
export async function sb(path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((err: unknown) =>
    // paused project / DNS failure / timeout: callers already handle !res.ok,
    // so report it that way instead of throwing an unhandled 500
    Response.json(
      { message: `database unreachable: ${err instanceof Error ? err.message : "network error"}` },
      { status: 503 }
    )
  );
}

/** Rows from a PostgREST response, or null when the request failed. */
export async function sbRows<T>(res: Response): Promise<T[] | null> {
  const body: unknown = await res.json().catch(() => null);
  return res.ok && Array.isArray(body) ? (body as T[]) : null;
}

export function sbErrorMessage(res: Response, body: unknown): string {
  const msg =
    body && typeof body === "object" && "message" in body
      ? String((body as { message: unknown }).message)
      : `HTTP ${res.status}`;
  return msg;
}
