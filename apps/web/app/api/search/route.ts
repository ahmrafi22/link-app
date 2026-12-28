import { openLibrary } from "@/lib/auth";
import { embedQuery, matchesByMeaning } from "@/lib/meaning";
import { sbRows } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const STATES = ["inbox", "saved", "follow_up", "archived"];

type Match = { id: string; title: string | null; platform: string | null; score: number };
type Detail = {
  id: string;
  state: string;
  categories: { name: string } | null;
  embedding?: unknown;
};

/**
 * GET /api/search?q=&state= — hybrid search per PLAN.md: Postgres FTS +
 * pgvector cosine fused by the match_items() RPC (RRF), best first. Each match
 * says what it is `by`: "words", "meaning" or "both".
 *
 * The RPC fills up with the nearest saves however far away they are, so those
 * that only came along for that are dropped (lib/meaning.ts). Without an AI key,
 * or when the AI doesn't answer, only words count.
 */
export async function GET(req: Request) {
  const library = await openLibrary(req);
  if (library instanceof Response) return library;
  const { db } = library;
  const params = new URL(req.url).searchParams;
  const q = (params.get("q") ?? "").trim().slice(0, 300);
  const state = params.get("state");
  if (!q) return Response.json({ ok: true, items: [], mode: "empty_query" });

  const embedding = await embedQuery(q);
  const found = await sbRows<Match>(
    await db("rpc/match_items", {
      method: "POST",
      body: JSON.stringify({
        query_text: q,
        query_embedding: embedding, // null → only the FTS branch contributes
        match_count: 30,
        filter_state: state && STATES.includes(state) ? state : null,
      }),
    })
  );
  if (!found) return Response.json({ error: "db_error" }, { status: 500 });
  const mode = embedding ? "hybrid" : "fulltext";
  if (found.length === 0) return Response.json({ ok: true, mode, items: [] });

  const these = `id=in.(${found.map((r) => `"${r.id}"`).join(",")})`;
  const [details, worded] = await Promise.all([
    db(`items?select=id,state,categories(name)${embedding ? ",embedding" : ""}&${these}`).then(
      (res) => sbRows<Detail>(res)
    ),
    embedding
      ? db(`items?select=id&${these}&search_tsv=wfts(english).${encodeURIComponent(q)}`).then(
          (res) => sbRows<{ id: string }>(res)
        )
      : null,
  ]);
  const detailOf = new Map(details?.map((d) => [d.id, d]));
  const byMeaning = embedding
    ? await matchesByMeaning(
        library,
        embedding,
        (details ?? []).map((d) => ({ id: d.id, embedding: d.embedding }))
      )
    : new Map<string, number>();
  // no answer to who has the words: then nobody is dropped for not having them
  const byWords = worded ? new Set(worded.map((r) => r.id)) : null;

  const items = found.flatMap((row) => {
    const detail = detailOf.get(row.id);
    // archived saves only show up when asked for
    if (detail?.state === "archived" && state !== "archived") return [];
    const words = byWords?.has(row.id) ?? true;
    const similarity = byMeaning.get(row.id) ?? null;
    if (!words && similarity === null) return [];
    return [
      {
        ...row,
        category_name: detail?.categories?.name ?? null,
        by: words && similarity !== null ? "both" : words ? "words" : "meaning",
        similarity,
      },
    ];
  });
  return Response.json({ ok: true, mode, items });
}
