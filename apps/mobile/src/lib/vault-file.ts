/**
 * How the saves are kept on disk: one JSON file, replaced as a whole, so that
 * no crash, full disk, or half-finished write can cost more than the change
 * being saved. Pure logic over a tiny file interface, so every failure can be
 * tested with plain Node (store.ts supplies the real files).
 *
 *   next     the write in progress; complete only if it parses
 *   main     the current saves
 *   previous the saves one write earlier
 */
export const SLOTS = { next: "items.next.json", main: "items.json", previous: "items.previous.json" };
/** Where an unreadable file is set aside: never deleted, never written again. */
export const DAMAGED = "items.damaged.json";

export type TextFiles = {
  exists(name: string): boolean;
  read(name: string): Promise<string>;
  /** Replaces the content. Throws if the disk refuses. */
  write(name: string, text: string): void;
  /** Replaces the target if there is one. */
  move(from: string, to: string): Promise<void>;
  remove(name: string): void;
};

export type ReadResult<T> = {
  /** null = nothing readable. */
  items: T[] | null;
  /** There was something, and none of it could be read. */
  damaged: boolean;
};

export async function readVaultFile<T>(files: TextFiles): Promise<ReadResult<T>> {
  let found = false;
  // next first: it only outlives a write that was cut off after completing it
  for (const name of [SLOTS.next, SLOTS.main, SLOTS.previous]) {
    try {
      if (!files.exists(name)) continue;
      const parsed: unknown = JSON.parse(await files.read(name));
      if (Array.isArray(parsed)) return { items: parsed as T[], damaged: false };
    } catch {
      // cut off or corrupted: fall through to the copy before it
    }
    // a cut-off `next` on its own is a first write that never happened
    if (name !== SLOTS.next) found = true;
  }
  if (found) {
    for (const name of [SLOTS.main, SLOTS.previous]) {
      try {
        if (!files.exists(name)) continue;
        await files.move(name, DAMAGED);
        break;
      } catch {
        // leave it where it is
      }
    }
  }
  return { items: null, damaged: found };
}

/** Throws, with the current saves untouched, if the new copy can't be written. */
export async function writeVaultFile<T>(files: TextFiles, items: T[]): Promise<void> {
  files.write(SLOTS.next, JSON.stringify(items));
  if (files.exists(SLOTS.main)) await files.move(SLOTS.main, SLOTS.previous);
  await files.move(SLOTS.next, SLOTS.main);
}

/** Forget the saves, once they are somewhere else. The current ones go last: cut off, it starts over. */
export function clearVaultFile(files: TextFiles): void {
  for (const name of [SLOTS.previous, SLOTS.next, SLOTS.main]) {
    if (files.exists(name)) files.remove(name);
  }
}

type Keyed = { id: string; urlKey: string | null };

/** `base` plus whatever in `extra` it doesn't have, by id or by link. */
export function addMissing<T extends Keyed>(base: T[], extra: T[]): T[] {
  const ids = new Set(base.map((i) => i.id));
  const urls = new Set(base.map((i) => i.urlKey).filter(Boolean));
  const missing = extra.filter((i) => !ids.has(i.id) && !(i.urlKey && urls.has(i.urlKey)));
  return missing.length ? [...base, ...missing] : base;
}
