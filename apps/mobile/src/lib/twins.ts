import { detectPlatform, linkKey } from "./link";
import type { VaultItem } from "./store";

export const later = (a: string, b: string) => (Date.parse(a) >= Date.parse(b) ? a : b);

/** A save with its platform and link key worked out again from its link. */
export function relink(item: VaultItem): VaultItem {
  if (item.kind !== "link" || !item.url) return item;
  const platform = detectPlatform(item.url) ?? item.platform;
  const urlKey = linkKey(item.url) ?? item.url;
  if (platform === item.platform && urlKey === item.urlKey) return item;
  const next = { ...item, platform, urlKey };
  // now that the platform is known, its own way of reading the page may find more
  if (platform !== item.platform && item.enrichmentLevel !== "full") {
    next.enrichedAt = null;
    next.enrichAttempts = 0;
  }
  return next;
}

const LEVELS = [null, "url_only", "metadata", "full"];
const isEmpty = (v: unknown) => v == null || (Array.isArray(v) && v.length === 0);

/** Two saves of one link as one: nothing either of them knew is lost. */
function joinTwin(a: VaultItem, b: VaultItem): VaultItem {
  // the first time it was saved leads, as it does on the server
  const [main, other] = Date.parse(b.createdAt) < Date.parse(a.createdAt) ? [b, a] : [a, b];
  const joined: Record<string, unknown> = { ...main };
  for (const [key, value] of Object.entries(other)) {
    if (isEmpty(joined[key])) joined[key] = value;
  }
  // the server row an upload or a pull has just confirmed counts it already
  const sameRow = !!main.serverId && main.serverId === other.serverId;
  const better =
    LEVELS.indexOf(other.enrichmentLevel) > LEVELS.indexOf(main.enrichmentLevel) ? other : main;
  return {
    ...(joined as VaultItem),
    enrichmentLevel: better.enrichmentLevel,
    enrichedAt: better.enrichedAt,
    favorite: main.favorite || other.favorite,
    lastSeenAt: later(main.lastSeenAt, other.lastSeenAt),
    seenCount: sameRow
      ? Math.max(main.seenCount, other.seenCount)
      : main.seenCount + other.seenCount,
  };
}

/** One save per link; the rest of the list stays as it is. */
export function joinTwins(items: VaultItem[]): VaultItem[] {
  const at = new Map<string, number>();
  const out: VaultItem[] = [];
  for (const item of items) {
    const i = item.urlKey ? at.get(item.urlKey) : undefined;
    if (i !== undefined) {
      out[i] = joinTwin(out[i], item);
      continue;
    }
    if (item.urlKey) at.set(item.urlKey, out.length);
    out.push(item);
  }
  return out;
}
