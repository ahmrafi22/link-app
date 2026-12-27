import type { ExtractResult } from "./extract";
import type { VaultItem } from "./store";

const RANK = { url_only: 0, metadata: 1, full: 2 } as const;

/**
 * What a fresh look at the page changes on a save. A fetch can come back empty
 * for a page that gave plenty before — a login wall, an expired post, a site
 * that blocks this phone — so it may fill in or replace, but never erase:
 * fields it found nothing for are left out of the patch altogether.
 */
export function patchFromResult(item: VaultItem, result: ExtractResult): Partial<VaultItem> {
  const patch: Partial<VaultItem> = {
    enrichedAt: new Date().toISOString(),
    enrichAttempts: 0,
  };
  if (!item.title && result.title) patch.title = result.title;
  if (result.description) patch.description = result.description;
  if (result.thumbnailUrl) patch.thumbnailUrl = result.thumbnailUrl;
  if (result.siteName) patch.siteName = result.siteName;
  if (result.meta && Object.keys(result.meta).length > 0) patch.meta = result.meta;
  if (!item.enrichmentLevel || RANK[result.level] >= RANK[item.enrichmentLevel]) {
    patch.enrichmentLevel = result.level;
  }
  return patch;
}
