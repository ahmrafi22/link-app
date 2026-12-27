import { sb, sbRows } from "./supabase";

/**
 * The row that stands for a link. Upkeep sets extra copies of a link aside, and
 * the phone may know the link by one of those until its next full sync.
 * null = the database didn't answer.
 */
export async function mainItemId(id: string): Promise<string | null> {
  const rows = await sbRows<{ state: string; duplicate_of: string | null }>(
    await sb(`items?id=eq.${id}&select=state,duplicate_of&limit=1`)
  );
  if (!rows) return null;
  return rows[0]?.state === "archived" ? (rows[0].duplicate_of ?? id) : id;
}
