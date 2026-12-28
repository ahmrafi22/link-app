import { openLibrary } from "@/lib/auth";
import { findOrCreateCategory } from "@/lib/categories";
import { cap } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/** GET /api/categories — list with live item counts. */
export async function GET(req: Request) {
  const library = await openLibrary(req);
  if (library instanceof Response) return library;
  const { db } = library;
  const catsRes = await db("categories?select=id,name,description,color,is_ai_created&order=name.asc");
  const cats = (await catsRes.json().catch(() => null)) as
    | Array<{ id: string; name: string; description: string | null; color: string | null; is_ai_created: boolean }>
    | null;
  if (!catsRes.ok || !cats) {
    return Response.json({ error: "db_error" }, { status: 500 });
  }
  const countsRes = await db("items?category_id=not.is.null&state=neq.archived&select=category_id");
  const rows = (await countsRes.json().catch(() => null)) as Array<{ category_id: string }> | null;
  const counts = new Map<string, number>();
  for (const r of rows ?? []) counts.set(r.category_id, (counts.get(r.category_id) ?? 0) + 1);
  return Response.json({
    ok: true,
    categories: cats.map((c) => ({ ...c, count: counts.get(c.id) ?? 0 })),
  });
}

/** POST /api/categories — create a category manually, or get the one of that name. */
export async function POST(req: Request) {
  const library = await openLibrary(req);
  if (library instanceof Response) return library;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 40) {
    return Response.json({ error: "name_required_40_max" }, { status: 400 });
  }
  const result = await findOrCreateCategory(library, name, {
    description: cap(typeof body.description === "string" ? body.description : null, 200),
    color: cap(typeof body.color === "string" ? body.color : null, 20),
    is_ai_created: false,
  });
  if (!result) return Response.json({ error: "db_error" }, { status: 500 });
  return Response.json(
    { ok: true, category: result.category },
    { status: result.created ? 201 : 200 }
  );
}
