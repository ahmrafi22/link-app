import { SUPABASE_KEY, SUPABASE_URL } from "./env";

/**
 * Thin PostgREST client over fetch — the service-role key bypasses RLS,
 * so every call must stay server-side (route handlers only).
 *
 * It sees everybody's rows. Anything done for a person goes through ownedBy().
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

/** Tables whose rows belong to somebody. */
const OWNED = ["items", "categories", "feedback_events"];

/** The database as one person may see it. */
export type Library = { owner: string; db: typeof sb };

/**
 * `sb` for one person: every read, change and deletion is limited to their rows,
 * and every new row and function call says it is theirs. No caller has to
 * remember to, and a table without owners can't be asked for by mistake.
 */
export function ownedBy(owner: string): Library {
  const db: typeof sb = (path, init = {}, timeoutMs) => {
    const table = path.split("?")[0];
    const isCall = table.startsWith("rpc/");
    if (!isCall && !OWNED.includes(table)) throw new Error(`${table} has no owners`);
    if (isCall || init.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      body[isCall ? "owner" : "owner_id"] = owner;
      return sb(path, { ...init, body: JSON.stringify(body) }, timeoutMs);
    }
    const mine = `owner_id=eq.${encodeURIComponent(owner)}`;
    return sb(`${path}${path.includes("?") ? "&" : "?"}${mine}`, init, timeoutMs);
  };
  return { owner, db };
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
