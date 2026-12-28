import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";

import { getAccount, libraryFolder, own } from "./account";
import { detectPlatform, linkKey } from "./link";
import { reconcile } from "./reconcile";
import { joinTwins, later, relink } from "./twins";
import {
  addMissing,
  clearVaultFile,
  readVaultFile,
  writeVaultFile,
  type TextFiles,
} from "./vault-file";

/**
 * Where saves lived up to v0.6.1. AsyncStorage on Android is one SQLite file
 * capped at 6 MB, and a value over about 2 MB can be written but not read back.
 * Still used on web, which has no files.
 */
const STORAGE_KEY = "linkvault.items.v1";

export type VaultItem = {
  id: string;
  kind: "link" | "text";
  /** Original URL as received (links only). */
  url: string | null;
  /** linkKey of the URL: equal for every form of the same link (links only). */
  urlKey: string | null;
  title: string | null;
  /** Caption / extra text shared along with the link, or the note body. */
  rawText: string | null;
  platform: string | null;
  createdAt: string;
  lastSeenAt: string;
  seenCount: number;
  /** On-device extraction results (plan: hybrid device-assisted model). */
  description: string | null;
  /** og:image / platform thumbnail — by URL only, no object storage. */
  thumbnailUrl: string | null;
  siteName: string | null;
  /** Platform-specific bits (subreddit, score, author, stars…). */
  meta: Record<string, string | number> | null;
  /** full = platform fetch · metadata = OG tags · url_only = nothing worked */
  enrichmentLevel: "full" | "metadata" | "url_only" | null;
  enrichedAt: string | null;
  enrichAttempts: number;
  favorite: boolean;
  /** Server row id once the item has been uploaded (Phase ② sync). */
  serverId: string | null;
  /** Last successful upload time; null = still in the outbox. */
  syncedAt: string | null;
  /** Server pipeline status (pending/ready/failed) — drives the retry UI. */
  serverStatus: string | null;
  /** AI-assigned category (denormalized from the server's categories table). */
  categoryId: string | null;
  categoryName: string | null;
  /** AI summary + topics (Phase ④, synced from the server). */
  summary: string | null;
  topics: string[] | null;
  /** What the vision pass saw inside the item's thumbnail (Phase ⑥). */
  imageContext: string | null;
  /** Spoken content (Phase ⑦ — platform captions / IG audio ASR, synced). */
  transcript: string | null;
};

const URL_REGEX = /https?:\/\/[^\s<>"')\]]+/i;

export type ShareInput = {
  webUrl?: string | null;
  text?: string | null;
  title?: string | null;
  /** When it was shared, if that was before now (ISO). */
  sharedAt?: string | null;
};

export type AddResult = {
  item: VaultItem;
  duplicate: boolean;
};

/** Parse a share payload (url and/or text) into a vault item. */
export function parseShareInput(input: ShareInput): {
  kind: "link" | "text";
  url: string | null;
  urlKey: string | null;
  title: string | null;
  rawText: string | null;
  platform: string | null;
} | null {
  const text = input.text?.trim() || null;
  let url = input.webUrl?.trim() || null;
  if (!url && text) {
    const match = text.match(URL_REGEX);
    if (match) url = match[0].replace(/[.,;:!?)\]]+$/, "");
  }
  if (!url && !text) return null;

  if (url) {
    // rawText only carries signal when it says more than the URL itself
    const caption = text && text !== url ? text : null;
    const raw = caption;
    return {
      kind: "link",
      url,
      urlKey: linkKey(url) ?? url,
      title: input.title?.trim() || null,
      rawText: raw,
      platform: detectPlatform(url),
    };
  }
  return {
    kind: "text",
    url: null,
    urlKey: null,
    title: null,
    rawText: text,
    platform: null,
  };
}

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function filesIn(folder: string): TextFiles {
  const file = (name: string) => new File(Paths.document, folder, name);
  return {
    exists: (name) => file(name).exists,
    read: (name) => file(name).text(),
    write: (name, text) => {
      const dir = new Directory(Paths.document, folder);
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      file(name).write(text);
    },
    move: (from, to) => file(from).move(file(to), { overwrite: true }),
    remove: (name) => file(name).delete(),
  };
}

const files = filesIn(libraryFolder);
/** Saves from before there were accounts, for the first one to sign in. */
const unclaimed = filesIn("vault");

/** Fill in fields added after a save was stored. */
function backfill(item: Partial<VaultItem>): VaultItem {
  return {
    description: null,
    thumbnailUrl: null,
    siteName: null,
    meta: null,
    enrichmentLevel: null,
    enrichedAt: null,
    enrichAttempts: 0,
    favorite: false,
    serverId: null,
    syncedAt: null,
    serverStatus: null,
    categoryId: null,
    categoryName: null,
    summary: null,
    topics: null,
    imageContext: null,
    transcript: null,
    ...item,
  } as VaultItem;
}

export type StorageProblem =
  /** Some stored saves can't be read. They are kept, not overwritten. */
  | "unreadable"
  /** The last change is in memory only: the phone refused the write. */
  | "unsaved";

let problem: StorageProblem | null = null;
const problemListeners = new Set<() => void>();

function setProblem(next: StorageProblem | null): void {
  if (problem === next) return;
  problem = next;
  problemListeners.forEach((notify) => notify());
}

export function getStorageProblem(): StorageProblem | null {
  return problem;
}

/** Something the user should know about their saves, if anything. */
export function useStorageProblem(): StorageProblem | null {
  return useSyncExternalStore(
    (notify) => {
      problemListeners.add(notify);
      return () => problemListeners.delete(notify);
    },
    getStorageProblem,
    getStorageProblem
  );
}

/** Raise it when lib/link.ts changes, and stored saves are gone over once more. */
const LINK_RULES = "1";
const LINK_RULES_KEY = own("linkvault.linkrules.v1");

/**
 * Bring saves made under older rules in line with today's: the right platform,
 * a link key that recognizes every form of the link, one save per link.
 */
async function refile(items: VaultItem[]): Promise<VaultItem[]> {
  try {
    if ((await AsyncStorage.getItem(LINK_RULES_KEY)) === LINK_RULES) return items;
  } catch {
    return items;
  }
  const next = sortItems(joinTwins(items.map(relink)));
  try {
    if (Platform.OS === "web") await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else if (next.length > 0) await writeVaultFile(files, next);
    // some saves couldn't be read: they still need this when they can be
    if (problem !== "unreadable") await AsyncStorage.setItem(LINK_RULES_KEY, LINK_RULES);
  } catch {
    // not on disk: done again on the next start
  }
  return next;
}

/** The saves as of the last load or save, shared by every screen. */
let current: VaultItem[] | null = null;
let loading: Promise<VaultItem[]> | null = null;

async function readFrom(folder: TextFiles): Promise<VaultItem[]> {
  const stored = await readVaultFile<Partial<VaultItem>>(folder);
  if (stored.damaged) setProblem("unreadable");
  return (stored.items ?? []).map(backfill);
}

/** The old location. After the move it is empty, and this costs one lookup. */
async function readOld(): Promise<VaultItem[] | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const old: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(old) ? (old as Partial<VaultItem>[]).map(backfill) : null;
  } catch {
    // too big for Android to read back, or corrupted: leave it where it is, so
    // nothing is lost for good, and try again on the next start
    setProblem("unreadable");
    return null;
  }
}

/** A save as if it had just been made here: whatever server knew it, this one doesn't. */
const unsent = (item: VaultItem): VaultItem => ({
  ...item,
  serverId: null,
  syncedAt: null,
  serverStatus: null,
  categoryId: null,
});

async function readStored(): Promise<VaultItem[]> {
  const old = await readOld();
  if (Platform.OS === "web") return sortItems(old ?? []);

  const items = await readFrom(files);
  const waiting = getAccount() ? await readFrom(unclaimed) : [];
  if (!old && waiting.length === 0) return items;

  const ids = new Set(items.map((i) => i.id));
  const next = sortItems(
    getAccount()
      ? joinTwins([
          ...items,
          ...addMissing(waiting, old ?? []).filter((i) => !ids.has(i.id)).map(unsent),
        ])
      : addMissing(items, old ?? [])
  );
  try {
    await writeVaultFile(files, next);
    // only once the file holds them
    if (old) await AsyncStorage.removeItem(STORAGE_KEY);
    if (waiting.length > 0) clearVaultFile(unclaimed);
  } catch {
    setProblem("unsaved");
  }
  return next;
}

/** Every save, newest first. Reads storage once per app start. */
export function loadItems(): Promise<VaultItem[]> {
  if (current) return Promise.resolve(current);
  loading ??= readStored()
    .then(refile)
    .then((stored) => (current ??= stored));
  return loading;
}

let unwritten = false;
let writing: Promise<void> | null = null;

async function writeUntilClean(): Promise<void> {
  try {
    while (unwritten && current) {
      unwritten = false;
      try {
        if (Platform.OS === "web") {
          await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(current));
        } else {
          await writeVaultFile(files, current);
        }
        if (problem === "unsaved") setProblem(null);
      } catch {
        setProblem("unsaved");
      }
    }
  } finally {
    writing = null;
  }
}

/**
 * Keep a full list — also used by the sync engine outside useVault. Resolves
 * once it is on disk. Changes made during a write are folded into the next one,
 * so a burst of them costs two writes, not one each.
 */
export async function saveItems(items: VaultItem[]): Promise<void> {
  if (!current) {
    // a save made before storage was read must join what is there, not replace it
    // (or another one made while waiting)
    const stored = await loadItems();
    items = sortItems(addMissing(items, current ?? stored));
  }
  current = items;
  unwritten = true;
  writing ??= writeUntilClean();
  await writing;
}

/** Is every change so far on disk? Gives one the disk refused another try. */
export async function changesStored(): Promise<boolean> {
  await writing;
  if (problem === "unsaved" && current) await saveItems(current);
  return !unwritten && problem !== "unsaved";
}

export function sortItems(items: VaultItem[]): VaultItem[] {
  return [...items].sort(
    (a, b) =>
      new Date(b.lastSeenAt || b.createdAt).getTime() -
      new Date(a.lastSeenAt || a.createdAt).getTime()
  );
}

/** To the second: the server and the share receiver keep no fractions. */
function sameMoment(a: string, b: string): boolean {
  return Math.floor(Date.parse(a) / 1000) === Math.floor(Date.parse(b) / 1000);
}

/** The save this very share already made: read twice, or back from the server. */
function alreadyMade(item: VaultItem, sharedAt: string, words: string | null): boolean {
  if (item.kind === "link") {
    return sameMoment(item.createdAt, sharedAt) || sameMoment(item.lastSeenAt, sharedAt);
  }
  // one of the two may carry the other app's title in front
  return (
    sameMoment(item.createdAt, sharedAt) &&
    !!item.rawText &&
    !!words &&
    (item.rawText.endsWith(words) || words.endsWith(item.rawText))
  );
}

export function saveShareInput(
  existing: VaultItem[],
  input: ShareInput
): { items: VaultItem[]; result: AddResult | null } {
  const parsed = parseShareInput(input);
  if (!parsed) return { items: existing, result: null };

  const now = new Date().toISOString();
  // a share made offline belongs at the time it was made, not when it got here
  const at = input.sharedAt && Date.parse(input.sharedAt) <= Date.now() ? input.sharedAt : now;
  if (parsed.urlKey) {
    const idx = existing.findIndex((i) => i.urlKey === parsed.urlKey);
    if (idx !== -1) {
      const dupe = existing[idx];
      if (input.sharedAt && alreadyMade(dupe, input.sharedAt, null)) {
        return { items: existing, result: { item: dupe, duplicate: true } };
      }
      const merged: VaultItem = {
        ...dupe,
        seenCount: dupe.seenCount + 1,
        lastSeenAt: later(dupe.lastSeenAt, at),
        // fill in title/caption the first share didn't have
        title: dupe.title ?? parsed.title,
        rawText: dupe.rawText ?? parsed.rawText,
      };
      const items = [...existing];
      items[idx] = merged;
      return { items: sortItems(items), result: { item: merged, duplicate: true } };
    }
  }

  const { sharedAt } = input;
  const note =
    parsed.kind === "text" && sharedAt
      ? existing.find((i) => i.kind === "text" && alreadyMade(i, sharedAt, parsed.rawText))
      : undefined;
  if (note) return { items: existing, result: { item: note, duplicate: true } };

  const item: VaultItem = {
    id: makeId(),
    ...parsed,
    description: null,
    thumbnailUrl: null,
    siteName: null,
    meta: null,
    enrichmentLevel: null,
    enrichedAt: null,
    enrichAttempts: 0,
    favorite: false,
    serverId: null,
    syncedAt: null,
    serverStatus: null,
    categoryId: null,
    categoryName: null,
    summary: null,
    topics: null,
    imageContext: null,
    transcript: null,
    createdAt: at,
    lastSeenAt: at,
    seenCount: 1,
  };
  return { items: sortItems([item, ...existing]), result: { item, duplicate: false } };
}

export function removeItem(items: VaultItem[], id: string): VaultItem[] {
  return items.filter((i) => i.id !== id);
}

/** These sites put opaque ids in their URLs, so the last path segment is noise. */
const UNTITLED_LABEL: Record<string, string> = {
  x: "Post on X",
  instagram: "Instagram post",
  facebook: "Facebook post",
  threads: "Threads post",
  youtube: "YouTube video",
  tiktok: "TikTok video",
  pinterest: "Pinterest pin",
  linkedin: "LinkedIn post",
};

export function itemDisplayTitle(item: VaultItem): string {
  if (item.title) return item.title;
  const caption = item.rawText?.split("\n").find((l) => l.trim() && l.trim() !== item.url);
  if (caption) return caption.trim();
  if (item.platform && UNTITLED_LABEL[item.platform]) return UNTITLED_LABEL[item.platform];
  if (item.url) {
    try {
      const u = new URL(item.url);
      const seg = u.pathname.split("/").filter(Boolean).pop();
      if (seg) return decodeURIComponent(seg.replace(/[-_]+/g, " ")).slice(0, 80);
      return u.hostname.replace(/^www\./, "");
    } catch {
      return item.url.slice(0, 80);
    }
  }
  return "Untitled note";
}

/** Just the host of an item's URL, or null for notes. */
export function domainOf(item: VaultItem): string | null {
  if (!item.url) return null;
  try {
    return new URL(item.url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Hook wiring the vault list to storage. */
export function useVault() {
  const [items, setItems] = useState<VaultItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const itemsRef = useRef<VaultItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadItems().then((stored) => {
      if (cancelled) return;
      itemsRef.current = stored;
      setItems(stored);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // changes build on the shared list, not this screen's copy of it: another
  // screen may have changed something since this one last looked
  const latest = useCallback(() => current ?? itemsRef.current, []);

  const commit = useCallback((next: VaultItem[]) => {
    itemsRef.current = next;
    setItems(next);
    void saveItems(next);
  }, []);

  const add = useCallback(
    (input: ShareInput): AddResult | null => {
      const before = latest();
      const { items: next, result } = saveShareInput(before, input);
      if (result && next !== before) commit(next);
      return result;
    },
    [commit, latest]
  );

  const remove = useCallback(
    (id: string) => {
      commit(removeItem(latest(), id));
    },
    [commit, latest]
  );

  /** Batch-patch items (enrichment results, favorites) in one persist. */
  const updateMany = useCallback(
    (patches: Array<{ id: string; patch: Partial<VaultItem> }>) => {
      if (patches.length === 0) return;
      const byId = new Map(patches.map((p) => [p.id, p.patch]));
      commit(
        latest().map((item) => {
          const patch = byId.get(item.id);
          return patch ? { ...item, ...patch } : item;
        })
      );
    },
    [commit, latest]
  );

  const toggleFavorite = useCallback(
    (id: string) => {
      commit(
        latest().map((item) =>
          item.id === id ? { ...item, favorite: !item.favorite } : item
        )
      );
    },
    [commit, latest]
  );

  /** Take over a sync's result, keeping whatever changed since it started. */
  const applySync = useCallback(
    (base: VaultItem[], synced: VaultItem[]) => {
      const { items: next, orphans } = reconcile(base, synced, latest());
      commit(sortItems(next));
      return orphans;
    },
    [commit, latest]
  );

  /** Catch up with changes made on other screens (e.g. a sync in Settings). */
  const reload = useCallback(async () => {
    const stored = await loadItems();
    itemsRef.current = stored;
    setItems(stored);
  }, []);

  return { items, loaded, add, remove, updateMany, toggleFavorite, applySync, reload, itemsRef };
}
