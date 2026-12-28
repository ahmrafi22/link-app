import { signIn, signOut } from "@/lib/auth";
import { signInConfigured, supabaseConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * POST /api/session — sign in. Body: {idToken}, from Google's sign-in on the
 * phone. Returns the token for every other call, and who it is.
 */
export async function POST(req: Request) {
  if (!signInConfigured() || !supabaseConfigured()) {
    return Response.json(
      { error: "sign_in_not_configured", hint: "set FIREBASE_API_KEY, SUPABASE_URL, SUPABASE_SECRET_KEY" },
      { status: 503 }
    );
  }
  const body = (await req.json().catch(() => null)) as { idToken?: unknown } | null;
  const idToken = body?.idToken;
  if (typeof idToken !== "string" || !idToken || idToken.length > 8000) {
    return Response.json({ error: "id_token_required" }, { status: 400 });
  }
  const result = await signIn(idToken);
  if (result === "refused") return Response.json({ error: "sign_in_refused" }, { status: 403 });
  if (!result) return Response.json({ error: "sign_in_failed" }, { status: 503 });
  return Response.json({ ok: true, token: result.token, user: result.person }, { status: 201 });
}

/** DELETE /api/session — sign this phone out. */
export async function DELETE(req: Request) {
  if (!supabaseConfigured()) {
    return Response.json({ error: "supabase_not_configured" }, { status: 503 });
  }
  if (!(await signOut(req))) return Response.json({ error: "db_error" }, { status: 503 });
  return Response.json({ ok: true });
}
