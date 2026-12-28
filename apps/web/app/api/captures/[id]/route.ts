import { openLibrary } from "@/lib/auth";
import { sbErrorMessage } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/** DELETE /api/captures/:id — remove one item (phone delete sync). */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const library = await openLibrary(req);
  if (library instanceof Response) return library;
  const { db } = library;
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ error: "invalid_id" }, { status: 400 });
  }

  const res = await db(`items?id=eq.${id}`, { method: "DELETE" });
  if (!res.ok) {
    return Response.json(
      { error: "db_error", detail: sbErrorMessage(res, await res.json().catch(() => null)) },
      { status: 500 }
    );
  }
  return Response.json({ ok: true });
}
