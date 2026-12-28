import { sbRows, type Library } from "./supabase";

export type Category = { id: string; name: string; description: string | null };

export async function listCategories({ db }: Library): Promise<Category[] | null> {
  return sbRows<Category>(await db("categories?select=id,name,description&order=name.asc"));
}

/** "DIY & Crafts", "diy and crafts" and "DIY-Crafts " are one category. */
const plain = (name: string) =>
  name
    .toLowerCase()
    .replace(/&|\band\b/g, " ")
    .replace(/[^\p{L}\p{N}+#]+/gu, "");

export function findCategory<T extends { name: string }>(list: T[], name: string): T | null {
  const wanted = plain(name);
  return (
    list.find((c) => c.name === name) ??
    (wanted ? list.find((c) => plain(c.name) === wanted) : undefined) ??
    null
  );
}

/**
 * The category with this name, made if there is none. Looks at the list as it is
 * now, and again if someone else made it a moment earlier. null = database error.
 */
export async function findOrCreateCategory(
  library: Library,
  name: string,
  fields: { description?: string | null; color?: string | null; is_ai_created: boolean }
): Promise<{ category: Category; created: boolean } | null> {
  const before = await listCategories(library);
  if (!before) return null;
  const known = findCategory(before, name);
  if (known) return { category: known, created: false };

  const made = await sbRows<Category>(
    await library.db("categories?on_conflict=owner_id,name", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify({ name, ...fields }),
    })
  );
  if (!made) return null;
  if (made[0]) return { category: made[0], created: true };
  const now = findCategory((await listCategories(library)) ?? [], name);
  return now && { category: now, created: false };
}
