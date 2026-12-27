import AsyncStorage from "@react-native-async-storage/async-storage";

import type { VaultItem } from "./store";
import { isKnownPlatform } from "./theme";

/**
 * Folder model, two ways to slice the vault (user choice on Home):
 *  - "platform"  — one folder per platform (X, Instagram, YouTube…)
 *  - "category"  — one folder per AI category (`cat:<name>` keys) plus an
 *                  Uncategorized folder; real categories arrive with the
 *                  backend AI layer, until then it groups uncategorized items
 * Starred / Notes exist in both modes.
 *
 * In platform mode an ordinary website earns its own folder at its second
 * save; until then it sits in Websites, so one-off links don't bury the rest.
 */
export type FolderMode = "platform" | "category";

const CAT_PREFIX = "cat:";
const CAT_NONE = "cat:_none";

export const FOLDER_LABELS: Record<string, string> = {
  all: "All",
  starred: "Starred",
  note: "Notes",
  x: "X",
  instagram: "Instagram",
  facebook: "Facebook",
  youtube: "YouTube",
  reddit: "Reddit",
  tiktok: "TikTok",
  threads: "Threads",
  pinterest: "Pinterest",
  linkedin: "LinkedIn",
  github: "GitHub",
  link: "Websites",
};

const MODE_KEY = "linkvault.foldermode.v1";

/** "Travel" and "travel" are one folder. */
const sameCategory = (name: string) => name.trim().toLowerCase();

/** The spelling most of the folder's saves use. */
function usualName(items: VaultItem[]): string {
  const uses = new Map<string, number>();
  for (const i of items) uses.set(i.categoryName!, (uses.get(i.categoryName!) ?? 0) + 1);
  return [...uses].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

export async function loadFolderMode(): Promise<FolderMode | null> {
  try {
    const v = await AsyncStorage.getItem(MODE_KEY);
    return v === "platform" || v === "category" ? v : null;
  } catch {
    return null;
  }
}

export function saveFolderMode(mode: FolderMode): void {
  AsyncStorage.setItem(MODE_KEY, mode).catch(() => {});
}

/** Before the user picks: categories once there are enough to browse by. */
export function defaultFolderMode(items: VaultItem[]): FolderMode {
  const names = new Set(items.flatMap((i) => (i.categoryName ? sameCategory(i.categoryName) : [])));
  return names.size >= 2 ? "category" : "platform";
}

/** Platform folder of every link: its platform, its site, or Websites. */
function platformKeys(items: VaultItem[]): Map<string, string> {
  const perSite = new Map<string, number>();
  for (const i of items) {
    if (i.kind === "link" && i.platform) {
      perSite.set(i.platform, (perSite.get(i.platform) ?? 0) + 1);
    }
  }
  const keys = new Map<string, string>();
  for (const i of items) {
    if (i.kind !== "link") continue;
    const p = i.platform;
    const own = p && (isKnownPlatform(p) || (perSite.get(p) ?? 0) > 1);
    keys.set(i.id, own ? p : "link");
  }
  return keys;
}

export function folderLabel(key: string): string {
  if (key.startsWith(CAT_PREFIX)) {
    const name = key.slice(CAT_PREFIX.length);
    return name === "_none" ? "Uncategorized" : name;
  }
  return FOLDER_LABELS[key] ?? key;
}

export type Folder = { key: string; items: VaultItem[] };

export function itemsInFolder(items: VaultItem[], key: string): VaultItem[] {
  if (key === "all") return items;
  if (key === "starred") return items.filter((i) => i.favorite);
  if (key === "note") return items.filter((i) => i.kind === "text");
  if (key.startsWith(CAT_PREFIX)) {
    if (key === CAT_NONE) return items.filter((i) => !i.categoryName && i.kind === "link");
    const name = sameCategory(key.slice(CAT_PREFIX.length));
    return items.filter((i) => i.categoryName && sameCategory(i.categoryName) === name);
  }
  const keys = platformKeys(items);
  return items.filter((i) => keys.get(i.id) === key);
}

/** Starred, then one folder per group present, then Notes. */
export function foldersFromItems(items: VaultItem[], mode: FolderMode = "platform"): Folder[] {
  const folders: Folder[] = [];
  const starred = items.filter((i) => i.favorite);
  if (starred.length > 0) folders.push({ key: "starred", items: starred });

  if (mode === "category") {
    const groups = new Map<string, VaultItem[]>();
    const uncategorized: VaultItem[] = [];
    for (const i of items) {
      if (!i.categoryName) {
        // notes have their own folder; only uncategorized links need a home here
        if (i.kind === "link") uncategorized.push(i);
        continue;
      }
      const name = sameCategory(i.categoryName);
      const group = groups.get(name);
      if (group) group.push(i);
      else groups.set(name, [i]);
    }
    const named = [...groups.values()]
      .map((group) => ({ key: `${CAT_PREFIX}${usualName(group)}`, items: group }))
      .sort((a, b) => a.key.localeCompare(b.key));
    folders.push(...named);
    if (uncategorized.length > 0) folders.push({ key: CAT_NONE, items: uncategorized });
  } else {
    const groups = new Map<string, VaultItem[]>();
    const keyOf = platformKeys(items);
    for (const i of items) {
      const key = keyOf.get(i.id);
      if (!key) continue;
      const group = groups.get(key);
      if (group) group.push(i);
      else groups.set(key, [i]);
    }
    for (const [key, group] of groups) folders.push({ key, items: group });
  }

  const notes = items.filter((i) => i.kind === "text");
  if (notes.length > 0) folders.push({ key: "note", items: notes });
  return folders;
}
