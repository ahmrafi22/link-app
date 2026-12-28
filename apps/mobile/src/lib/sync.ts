import AsyncStorage from "@react-native-async-storage/async-storage";

import { own } from "./account";
import {
  deleteCapture,
  getApiConfig,
  getCaptures,
  postCapture,
  type ApiConfig,
  type ApiItem,
} from "./api";
import { detectPlatform, linkKey } from "./link";
import { sortItems, type VaultItem } from "./store";
import { joinTwins } from "./twins";

/**
 * Local-first sync (Phase ②). AsyncStorage stays the working cache; the
 * server becomes the durable store once someone has signed in:
 *
 *  - uploads: local items with no `serverId` POST to /api/captures — the
 *    server dedupes on url_hash, so retries are always safe;
 *  - pulls: GET /api/captures merges server rows in (server wins for
 *    enrichment content it has, local keeps id/favorite/local-only meta);
 *  - deletes: removing a synced item records a pending delete, which is
 *    replayed (DELETE /api/captures/:id) and then tombstoned so pulls
 *    never resurrect it.
 *
 * Failures leave state untouched — everything retries on the next
 * open/foreground/sync. Favorites stay device-local by design.
 *
 * Looking for news is cheap: the server answers "unchanged" to a feed this
 * phone has, and then nothing is merged, stored or drawn again.
 */

const TOMBSTONE_KEY = own("linkvault.tombstones.v1");
const PENDING_DELETE_KEY = own("linkvault.pendingdeletes.v1");
const LAST_PULL_KEY = own("linkvault.lastpull.v1");
/** Tag of the newest feed page whose saves are all stored here. */
const FEED_TAG_KEY = own("linkvault.feedtag.v1");
/** Set once this phone has been through every page of the feed. */
const WHOLE_FEED_KEY = own("linkvault.wholefeed.v1");
/** Uploads still worth finishing after the user has left the app. */
const UPLOADS_AFTER_LEAVING = 5;
/** Background wakes skip GET /captures unless this old (or forcePull). */
const PULL_COOLDOWN_MS = 3 * 60_000;

type Tombstone = { serverId: string; at: string };

export type SyncOptions = {
  /** Settings "Sync now" / user action / a new share — always pull. */
  forcePull?: boolean;
  /** Pull every page, not only the newest saves. */
  wholeFeed?: boolean;
  /** The user has left: finish what they just did, start nothing else. */
  hasLeft?: () => boolean;
};

async function readFlag(key: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Call once what a sync brought is on disk; until then it is asked for again. */
export async function rememberFeed(seen: SeenFeed | null): Promise<void> {
  if (!seen) return;
  try {
    if (seen.tag) await AsyncStorage.setItem(FEED_TAG_KEY, seen.tag);
    if (seen.whole) await AsyncStorage.setItem(WHOLE_FEED_KEY, "1");
  } catch {
    // downloads it once more next time
  }
}

async function readJsonList<T>(key: string): Promise<T[]> {
  try {
    const raw = await AsyncStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

async function writeJsonList(key: string, value: unknown[]): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // best-effort
  }
}

/** Record that a (synced) item was deleted locally; called from delete flows. */
export async function noteItemDeleted(item: VaultItem): Promise<void> {
  if (!item.serverId) return;
  const pending = await readJsonList<string>(PENDING_DELETE_KEY);
  if (!pending.includes(item.serverId)) {
    pending.push(item.serverId);
    await writeJsonList(PENDING_DELETE_KEY, pending);
  }
}

const LEVEL_RANK: Record<string, number> = {
  full: 3,
  metadata: 2,
  url_only: 1,
};

function serverLevelRank(level: string): number {
  if (level === "full_device" || level === "full_server") return 3;
  if (level === "metadata") return 2;
  if (level === "url_only") return 1;
  return 0;
}

function toCapturePayload(item: VaultItem) {
  const hasExtraction = Boolean(item.title || item.description || item.thumbnailUrl);
  return {
    url: item.url ?? undefined,
    text: item.rawText ?? undefined,
    title: item.title ?? undefined,
    capturedAt: item.createdAt,
    clientExtracted: hasExtraction
      ? {
          title: item.title,
          description: item.description,
          image: item.thumbnailUrl,
          source: "device",
        }
      : undefined,
  };
}

/** Server row → a fresh local item (used when pulling unknown links). */
function itemFromApiItem(a: ApiItem): VaultItem {
  const now = new Date().toISOString();
  return {
    id: a.id,
    serverId: a.id,
    syncedAt: now,
    kind: a.kind === "text" ? "text" : "link",
    url: a.url,
    urlKey: a.url && (linkKey(a.url) ?? a.url),
    title: a.title,
    rawText: a.raw_text,
    platform: detectPlatform(a.url) ?? a.platform,
    description: a.description,
    thumbnailUrl: a.thumbnail_url,
    siteName: null,
    meta: null,
    enrichmentLevel:
      serverLevelRank(a.enrichment_level) >= 3
        ? "full"
        : a.enrichment_level === "metadata"
          ? "metadata"
          : a.enrichment_level === "url_only"
            ? "url_only"
            : null,
    enrichedAt: null,
    enrichAttempts: 0,
    favorite: false,
    serverStatus: a.status ?? null,
    summary: a.summary ?? null,
    topics: Array.isArray(a.topics) ? a.topics : null,
    imageContext: a.image_context ?? null,
    transcript: a.transcript ?? null,
    categoryId: a.categories?.id ?? null,
    categoryName: a.categories?.name ?? null,
    createdAt: a.created_at,
    lastSeenAt: a.last_seen_at ?? a.created_at,
    seenCount: a.seen_count,
  };
}

/** Merge a server row into a matched local item — server wins for content
 * it has, local keeps identity, favorite and better enrichment. Also used
 * by the item-detail retry button to apply a fresh server row. The same object
 * comes back when the row says nothing new. */
export function mergeServerIntoLocal(local: VaultItem, a: ApiItem): VaultItem {
  const serverRank = serverLevelRank(a.enrichment_level);
  const localRank = local.enrichmentLevel ? (LEVEL_RANK[local.enrichmentLevel] ?? 0) : 0;
  const lastSeenCandidates = [local.lastSeenAt, a.last_seen_at ?? a.created_at]
    .filter(Boolean)
    .sort()
    .reverse();
  const merged: VaultItem = {
    ...local,
    serverId: a.id,
    serverStatus: a.status ?? local.serverStatus,
    seenCount: Math.max(local.seenCount, a.seen_count),
    lastSeenAt: lastSeenCandidates[0] ?? local.lastSeenAt,
    title: a.title ?? local.title,
    rawText: local.rawText ?? a.raw_text,
    description: local.description ?? a.description,
    thumbnailUrl: local.thumbnailUrl ?? a.thumbnail_url,
    platform: local.platform ?? a.platform,
    // null means it has none (any more); only a reply without it says nothing
    categoryId: a.categories === undefined ? local.categoryId : (a.categories?.id ?? null),
    categoryName: a.categories === undefined ? local.categoryName : (a.categories?.name ?? null),
    summary: a.summary ?? local.summary,
    topics: Array.isArray(a.topics) && a.topics.length > 0 ? a.topics : local.topics,
    imageContext: a.image_context ?? local.imageContext,
    transcript: a.transcript ?? local.transcript,
    enrichmentLevel:
      localRank >= serverRank
        ? local.enrichmentLevel
        : serverRank >= 3
          ? "full"
          : serverRank === 2
            ? "metadata"
            : serverRank === 1
              ? "url_only"
              : local.enrichmentLevel,
  };
  if (sameTopics(merged.topics, local.topics)) merged.topics = local.topics;
  const news = (Object.keys(merged) as (keyof VaultItem)[]).some((k) => merged[k] !== local[k]);
  return news ? { ...merged, syncedAt: new Date().toISOString() } : local;
}

function sameTopics(a: string[] | null, b: string[] | null): boolean {
  return a === b || (!!a && !!b && a.length === b.length && a.every((t, i) => t === b[i]));
}

const FEED_PAGE = 200;

/** A feed as it was when it was pulled; see rememberFeed. */
export type SeenFeed = { tag: string | null; whole: boolean };

type Feed = {
  items: ApiItem[];
  /** No page failed. */
  complete: boolean;
  /** Nothing came, because nothing changed since the page named `known`. */
  unchanged: boolean;
  seen: SeenFeed;
};

/** The newest page of the feed, or all of them. */
async function pullFeed(
  config: ApiConfig,
  whole: boolean,
  known: string | null
): Promise<Feed> {
  // by id: a save made between two pages shifts the next one by a row
  const rows = new Map<string, ApiItem>();
  const seen: SeenFeed = { tag: null, whole };
  let offset: number | null = 0;
  while (offset !== null) {
    const page = await getCaptures(config, FEED_PAGE, offset, whole ? null : known);
    if (!page.ok) return { items: [...rows.values()], complete: false, unchanged: false, seen };
    if (offset === 0) seen.tag = page.tag;
    if (page.unchanged) return { items: [], complete: true, unchanged: true, seen };
    for (const row of page.items) rows.set(row.id, row);
    offset = whole && page.nextOffset !== null && page.nextOffset > offset ? page.nextOffset : null;
  }
  return { items: [...rows.values()], complete: true, unchanged: false, seen };
}

/** `next`, or `current` itself when it holds the very same saves in order. */
function unlessSame(current: VaultItem[], next: VaultItem[]): VaultItem[] {
  const same = current.length === next.length && current.every((item, i) => item === next[i]);
  return same ? current : next;
}

export type SyncResult =
  | { skipped: true; reason: "signed-out" }
  | {
      /** The list that went in, that very one, if nothing changed. */
      next: VaultItem[];
      uploaded: number;
      pulled: number;
      deleted: number;
      failed: number;
      /** The feed was pulled, so whatever the server had is in `next`. */
      fresh: boolean;
      /** For rememberFeed, once `next` is stored. */
      seen: SeenFeed | null;
    };

/**
 * Sync round. Pure with respect to the list: takes the current items,
 * returns the next list. That list is as old as the sync is long, so the caller
 * never stores it as is: it goes through reconcile (useVault applySync / Settings).
 *
 * Background path uses pull cooldown so AppState wakes don't download the
 * feed every time; uploads + pending deletes still run.
 */
export async function syncVault(
  current: VaultItem[],
  opts: SyncOptions = {}
): Promise<SyncResult> {
  const config = getApiConfig();
  if (!config) return { skipped: true, reason: "signed-out" };

  // 1) replay pending deletes first, so a pull can't resurrect them
  let deleted = 0;
  const pending = await readJsonList<string>(PENDING_DELETE_KEY);
  const newTombs: Tombstone[] = [];
  for (const serverId of pending) {
    if (await deleteCapture(config, serverId)) {
      newTombs.push({ serverId, at: new Date().toISOString() });
      deleted += 1;
    }
  }
  if (newTombs.length > 0) {
    // read again: something may have been deleted while these were replayed
    const done = new Set(newTombs.map((t) => t.serverId));
    const queued = await readJsonList<string>(PENDING_DELETE_KEY);
    await writeJsonList(PENDING_DELETE_KEY, queued.filter((id) => !done.has(id)));
  }
  if (newTombs.length > 0) {
    const tombs = await readJsonList<Tombstone>(TOMBSTONE_KEY);
    tombs.push(...newTombs);
    // keep tombstone list bounded — 90 days / 500 entries
    const cutoff = Date.now() - 90 * 86400_000;
    const pruned = tombs
      .filter((t) => Date.parse(t.at) >= cutoff)
      .slice(-500);
    await writeJsonList(TOMBSTONE_KEY, pruned);
  }

  const now = new Date().toISOString();
  const uploadPatches = new Map<string, { serverId: string; syncedAt: string }>();

  // 2) upload the outbox — items that have never reached the server
  let failed = 0;
  let sinceLeaving = 0;
  for (const item of current) {
    if (item.serverId) continue;
    if (opts.hasLeft?.() && ++sinceLeaving > UPLOADS_AFTER_LEAVING) break;
    const r = await postCapture(config, toCapturePayload(item));
    if (r.ok) {
      uploadPatches.set(item.id, { serverId: r.id, syncedAt: now });
    } else {
      failed += 1;
    }
  }

  const working: VaultItem[] =
    uploadPatches.size === 0
      ? current
      : current.map((item) => {
          const p = uploadPatches.get(item.id);
          return p ? { ...item, serverId: p.serverId, syncedAt: p.syncedAt } : item;
        });

  // 3) pull — skipped on background wakes inside the cooldown window
  let shouldPull = Boolean(opts.forcePull);
  if (!shouldPull) {
    try {
      const raw = await AsyncStorage.getItem(LAST_PULL_KEY);
      const last = raw ? Number(raw) : 0;
      shouldPull = !last || Date.now() - last >= PULL_COOLDOWN_MS;
    } catch {
      shouldPull = true;
    }
  }

  if (!shouldPull || opts.hasLeft?.()) {
    return {
      next: working,
      uploaded: uploadPatches.size,
      pulled: 0,
      deleted,
      failed,
      fresh: false,
      seen: null,
    };
  }

  let pulled = 0;
  // every page the first time, so that search and the folders know all there is
  const whole =
    Boolean(opts.wholeFeed) || current.length === 0 || !(await readFlag(WHOLE_FEED_KEY));
  // an upload has yet to hear what the server made of it
  const known = uploadPatches.size === 0 ? await readFlag(FEED_TAG_KEY) : null;
  const pull = await pullFeed(config, whole, known);
  if (!pull.complete) failed += 1;
  if (pull.complete || pull.items.length > 0) {
    try {
      if (pull.complete) await AsyncStorage.setItem(LAST_PULL_KEY, String(Date.now()));
    } catch {
      // best-effort
    }
    if (pull.unchanged) {
      return {
        next: working,
        uploaded: uploadPatches.size,
        pulled: 0,
        deleted,
        failed,
        fresh: true,
        seen: null,
      };
    }
    const tombs = await readJsonList<Tombstone>(TOMBSTONE_KEY);
    const queued = await readJsonList<string>(PENDING_DELETE_KEY);
    const gone = new Set<string>([...tombs.map((t) => t.serverId), ...queued]);
    const byServer = new Map<string, VaultItem>();
    const byUrl = new Map<string, VaultItem>();
    for (const item of working) {
      if (item.serverId) byServer.set(item.serverId, item);
      if (item.urlKey) byUrl.set(item.urlKey, item);
    }
    const mergedByLocalId = new Map<string, VaultItem>();
    const imported: VaultItem[] = [];
    for (const a of pull.items) {
      if (gone.has(a.id)) continue;
      const existing =
        byServer.get(a.id) ?? (a.url ? byUrl.get(linkKey(a.url) ?? a.url) : undefined);
      if (existing) {
        const merged = mergeServerIntoLocal(existing, a);
        mergedByLocalId.set(existing.id, merged);
        byServer.set(a.id, merged);
        if (merged.urlKey) byUrl.set(merged.urlKey, merged);
      } else {
        imported.push(itemFromApiItem(a));
        pulled += 1;
      }
    }
    const next = working.map((item) => mergedByLocalId.get(item.id) ?? item);
    return {
      next: unlessSame(current, sortItems(joinTwins([...next, ...imported]))),
      uploaded: uploadPatches.size,
      pulled,
      deleted,
      failed,
      fresh: pull.complete,
      seen: pull.complete ? pull.seen : null,
    };
  }

  // pull failed — uploads (if any) still landed; keep them
  return {
    next: working,
    uploaded: uploadPatches.size,
    pulled: 0,
    deleted,
    failed,
    fresh: false,
    seen: null,
  };
}
