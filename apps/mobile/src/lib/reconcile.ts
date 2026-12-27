import type { VaultItem } from "./store";
import { joinTwins, later } from "./twins";

/** What changed on an item between two versions of it. */
function changesBetween(before: VaultItem, after: VaultItem): Partial<VaultItem> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(after) as (keyof VaultItem)[]) {
    if (after[key] !== before[key]) out[key] = after[key];
  }
  return out as Partial<VaultItem>;
}

/**
 * A sync takes seconds, and the user doesn't wait for it. Bring its result
 * together with whatever happened to the list in the meantime.
 *
 *   base    the list the sync was given
 *   synced  what it made of that list
 *   now     the list as it is when the sync is done
 *
 * Whatever the user did since `base` wins: links added stay, deleted ones stay
 * deleted, edits are laid over the synced version. The rest comes from the sync.
 *
 * `orphans` were deleted here while on their way up, so the server has them and
 * nobody has told it otherwise; the caller must queue their deletion, or the
 * next sync brings them back.
 */
export function reconcile(
  base: VaultItem[],
  synced: VaultItem[],
  now: VaultItem[]
): { items: VaultItem[]; orphans: VaultItem[] } {
  if (now === base) return { items: synced, orphans: [] };

  const baseById = new Map(base.map((i) => [i.id, i]));
  const nowById = new Map(now.map((i) => [i.id, i]));
  const items: VaultItem[] = [];
  const orphans: VaultItem[] = [];
  const kept = new Set<string>();

  for (const item of synced) {
    const before = baseById.get(item.id);
    const current = nowById.get(item.id);
    if (before && !current) {
      if (item.serverId && !before.serverId) orphans.push(item);
      continue;
    }
    let result = item;
    if (current && before && current !== before) {
      result = {
        ...item,
        ...changesBetween(before, current),
        // these two only ever grow, on either side
        seenCount: Math.max(item.seenCount, current.seenCount),
        lastSeenAt: later(item.lastSeenAt, current.lastSeenAt),
        // an upload that just landed is not undone by an edit
        serverId: item.serverId ?? current.serverId,
        syncedAt: item.syncedAt ?? current.syncedAt,
      };
    } else if (current && !before) {
      // two syncs overlapped and both brought it in
      result = { ...item, favorite: current.favorite };
    }
    kept.add(result.id);
    items.push(result);
  }

  for (const added of now) {
    if (!baseById.has(added.id) && !kept.has(added.id)) items.push(added);
  }
  // a link added here may have come down from the server as well: one save, not two
  return { items: joinTwins(items), orphans };
}
