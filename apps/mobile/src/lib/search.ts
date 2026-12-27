import type { VaultItem } from "./store";

/** Lowercased search fields per item, cached on the item's own object
 * reference — rebuilt only when the item object is replaced by the store. */
const fieldCache = new WeakMap<VaultItem, { title: string; all: string[] }>();

function fieldsOf(item: VaultItem): { title: string; all: string[] } {
  let f = fieldCache.get(item);
  if (!f) {
    const all = [
      item.title,
      item.url,
      item.rawText,
      item.description,
      item.siteName,
      item.platform,
      item.summary,
      item.categoryName,
      ...(item.topics ?? []),
    ]
      .filter((v): v is string => !!v)
      .map((v) => v.toLowerCase());
    f = { title: (item.title ?? item.rawText ?? "").toLowerCase(), all };
    fieldCache.set(item, f);
  }
  return f;
}

/**
 * Items matching every word of the query, each word in any field — so
 * "tokyo youtube" finds the YouTube save about Tokyo. null = no query.
 *
 * `bestFirst` moves title matches ahead of the rest; order is otherwise kept.
 */
export function searchItems(
  items: VaultItem[],
  query: string,
  { bestFirst = false }: { bestFirst?: boolean } = {}
): VaultItem[] | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const inTitle: VaultItem[] = [];
  const elsewhere: VaultItem[] = [];
  for (const item of items) {
    const f = fieldsOf(item);
    if (!words.every((w) => f.all.some((v) => v.includes(w)))) continue;
    if (bestFirst && !words.every((w) => f.title.includes(w))) elsewhere.push(item);
    else inTitle.push(item);
  }
  return elsewhere.length ? inTitle.concat(elsewhere) : inTitle;
}
