/**
 * Columns sent to clients. Leaves out the server-only heavy ones (embedding,
 * extracted_text, search_tsv), which were most of the bytes in a feed pull.
 */
const ITEM_COLUMNS = [
  "id", "url", "url_hash", "kind", "platform", "raw_text", "title", "description",
  "thumbnail_url", "summary", "topics", "category_id", "category_confidence",
  "category_source", "status", "enrichment_level", "state", "duplicate_of",
  "seen_count", "created_at", "last_seen_at", "enriched_at", "meta",
  "image_context", "transcript",
].join(",");

/**
 * Run an items select with the slim column list. A database that is missing a
 * later migration rejects unknown columns with 400; fall back to `*` there.
 */
export async function selectItems(
  run: (columns: string) => Promise<Response>
): Promise<Response> {
  const res = await run(ITEM_COLUMNS);
  return res.status === 400 ? run("*") : res;
}
