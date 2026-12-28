import { openLibrary } from "@/lib/auth";
import { selectItems } from "@/lib/columns";
import { enrichItem } from "@/lib/enrich";
import { runContentPasses } from "@/lib/pipeline";
import { sbErrorMessage, sbRows } from "@/lib/supabase";

export const dynamic = "force-dynamic";
// text/metadata waterfall is bounded (~3 fetch steps × 6 s); the IG audio
// path (mp4 download + ffmpeg + ASR) can run 2–3 minutes on a manual retry
export const maxDuration = 300;

/**
 * POST /api/captures/:id/retry — forced re-enrichment of one item (the
 * phone's retry button on server-failed items). Bypasses the negative
 * fetch_cache window; returns the fresh row so the client can patch locally.
 */
export async function POST(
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

  // the passes below go by id alone, so whose it is gets settled here
  const mine = await sbRows(await db(`items?id=eq.${id}&select=id&limit=1`));
  if (!mine) return Response.json({ error: "db_error" }, { status: 500 });
  if (!mine.length) return Response.json({ error: "not_found" }, { status: 404 });

  let result: { level: string; status: string } | null;
  try {
    result = await enrichItem(id, { force: true });
  } catch {
    return Response.json({ error: "enrich_failed" }, { status: 500 });
  }
  if (!result) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  // transcript, vision and AI ride along on a manual retry
  await runContentPasses(id, { force: true });

  const res = await selectItems((columns) =>
    db(`items?id=eq.${id}&select=${columns},categories(id,name,color)&limit=1`)
  );
  const rows = (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
  if (!res.ok || !rows?.length) {
    return Response.json(
      { error: "db_error", detail: sbErrorMessage(res, rows) },
      { status: 500 }
    );
  }
  return Response.json({ ok: true, result, item: rows[0] });
}
