import { createHash, randomBytes } from "node:crypto";

import { FIREBASE_API_KEY, supabaseConfigured } from "./env";
import { ownedBy, sb, sbRows, type Library } from "./supabase";

/**
 * Signing in with Google, the only way in.
 *
 * The phone gets an ID token from Google and trades it here, once, for a token
 * of our own. Firebase checks Google's token and says who it is; its user list
 * is the list of accounts. Ours is random, lives on that phone until it signs
 * out, and works for the share job too, which runs without the app. The database
 * only has its hash.
 */

export type Person = { id: string; name: string | null; email: string | null; photo: string | null };

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

const tokenOf = (req: Request) =>
  /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? null;

const notConfigured = () => Response.json({ error: "supabase_not_configured" }, { status: 503 });

/**
 * The library of whoever is asking, or the response that turns them away. Only
 * a token nobody has gets a 401, which signs the phone out: a database that
 * doesn't answer says nothing about the token.
 */
export async function openLibrary(req: Request): Promise<Library | Response> {
  if (!supabaseConfigured()) return notConfigured();
  const token = tokenOf(req);
  if (token) {
    const found = await sbRows<{ user_id: string }>(
      await sb(`sessions?token_hash=eq.${hashOf(token)}&select=user_id&limit=1`)
    );
    if (!found) return Response.json({ error: "db_error" }, { status: 503 });
    if (found[0]) return ownedBy(found[0].user_id);
  }
  return Response.json({ error: "unauthorized", hint: "sign in with Google" }, { status: 401 });
}

/** Who Google's ID token belongs to; "refused" if Firebase doesn't accept it. */
async function askFirebase(idToken: string): Promise<Person | "refused" | null> {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${FIREBASE_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        postBody: new URLSearchParams({ id_token: idToken, providerId: "google.com" }).toString(),
        requestUri: "http://localhost",
        returnSecureToken: true,
      }),
      signal: AbortSignal.timeout(10_000),
    }
  ).catch(() => null);
  const body = (await res?.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res || !body) return null;
  if (!res.ok) {
    const code = String((body.error as { message?: unknown } | undefined)?.message ?? "");
    // everything else is about this project's setup, not about who is asking
    return /^(INVALID_IDP_RESPONSE|USER_DISABLED)/.test(code) ? "refused" : null;
  }
  const text = (key: string) => (typeof body[key] === "string" && body[key] ? body[key] : null);
  const id = text("localId");
  if (!id || body.providerId !== "google.com") return "refused";
  return { id, name: text("displayName"), email: text("email"), photo: text("photoUrl") };
}

/** A new token for whoever the ID token belongs to. null = it didn't work this time. */
export async function signIn(
  idToken: string
): Promise<{ token: string; person: Person } | "refused" | null> {
  const person = await askFirebase(idToken);
  if (!person || person === "refused") return person;

  const known = await sb("users?on_conflict=id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({
      id: person.id,
      name: person.name,
      email: person.email,
      photo_url: person.photo,
      last_sign_in_at: new Date().toISOString(),
    }),
  });
  if (!known.ok) return null;
  const token = randomBytes(32).toString("base64url");
  const kept = await sb("sessions", {
    method: "POST",
    body: JSON.stringify({ token_hash: hashOf(token), user_id: person.id }),
  });
  return kept.ok ? { token, person } : null;
}

/** Forget the token this request came with. */
export async function signOut(req: Request): Promise<boolean> {
  const token = tokenOf(req);
  if (!token) return true;
  return (await sb(`sessions?token_hash=eq.${hashOf(token)}`, { method: "DELETE" })).ok;
}
