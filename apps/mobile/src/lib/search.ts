import { linkKey } from "./link";
import { parseQuery, type Clause, type Word } from "./search-query";
import { closeWords, LATIN, otherEndings, plain } from "./search-words";
import type { VaultItem } from "./store";

/**
 * Search on the phone: instant, offline, over everything known about a save —
 * also what is said in a video and seen in its picture. How a query is read
 * (platforms, dates, "videos", "starred") is in search-query.ts; how words are
 * compared is in search-words.ts. Searching by meaning needs the server and is
 * in meaning.ts.
 */
export type Found = {
  /** Best first. */
  items: VaultItem[];
  /** False when no save has all of it, and these have the most. */
  exact: boolean;
  /** What parts of the query were taken to mean: "YouTube", "Last week". */
  understood: string[];
  /** Words that were taken for a typing mistake, as corrected. */
  corrected: string[];
  /** Does a save fit the platform, date and so on that were asked for? */
  allows: (item: VaultItem) => boolean;
  /** What to look up by meaning; null when the query is only filters. */
  meaning: string | null;
  /** Every form that was looked for, per word. */
  forms: string[][];
};

/** One searchable text: plain, with a space on both ends so words can be found. */
type Field = { text: string; weight: number; /** Also find a word inside another. */ inside: boolean };
type Entry = { title: string; fields: Field[]; long: Field[] | null };

const field = (text: string, weight: number, inside = false): Field => ({
  text: ` ${plain(text)} `,
  weight,
  inside,
});

/** Site and readable path of a link; ids and tracking are noise. */
function linkWords(url: string): { site: string; path: string } | null {
  const m = url.match(/^https?:\/\/(?:www\.)?([^/?#]+)([^?#]*)/i);
  if (!m) return null;
  const path = m[2]
    .split(/[/_.+-]+/)
    .filter((w) => /^[A-Z]?[a-z]{2,}$/.test(w) || /^\d{1,4}$/.test(w));
  return { site: m[1], path: path.join(" ") };
}

/** Built once per save, and again only when the store replaces the object. */
const entries = new WeakMap<VaultItem, Entry>();

function entryOf(item: VaultItem): Entry {
  let entry = entries.get(item);
  if (entry) return entry;
  // a note's text, or the caption of an untitled link, is what the card shows
  const shown = item.title ?? item.rawText ?? "";
  const fields: Field[] = [field(shown, 10, true)];
  const add = (text: string | null | undefined, weight: number, inside = false) => {
    if (text) fields.push(field(text, weight, inside));
  };
  add(item.categoryName, 7, true);
  add(item.topics?.join(" "), 7, true);
  for (const key of ["author", "subreddit", "language"]) {
    const value = item.meta?.[key];
    if (typeof value === "string") add(value, 6, true);
  }
  add(item.platform, 5);
  add(item.siteName, 5);
  if (item.title) add(item.rawText, 5);
  const link = item.url ? linkWords(item.url) : null;
  add(link?.site, 4, true);
  add(link?.path, 4);
  add(item.summary, 4);
  add(item.description, 3);
  entry = { title: fields[0].text, fields, long: null };
  entries.set(item, entry);
  return entry;
}

/** Transcripts are long; they are prepared only once something gets that far. */
function longFields(item: VaultItem, entry: Entry): Field[] {
  entry.long ??= [
    ...(item.imageContext ? [field(item.imageContext, 2.5)] : []),
    ...(item.transcript ? [field(item.transcript, 2)] : []),
  ];
  return entry.long;
}

/**
 * 0 = not there, 1 = that very word. As typed, it may also be the start of a
 * word, or part of one; other forms of it only count whole.
 */
function hit(field: Field, form: string, asTyped: boolean): number {
  if (field.text.includes(` ${form} `)) return asTyped ? 1 : 0.7;
  if (!asTyped) return 0;
  if (field.text.includes(` ${form}`)) return 0.8;
  const inside = LATIN.test(form) ? field.inside && form.length > 2 : true;
  return inside && field.text.includes(form) ? 0.35 : 0;
}

function scoreWord(item: VaultItem, entry: Entry, word: Word): number {
  let best = 0;
  const look = (f: Field) => {
    if (f.weight <= best) return;
    word.forms.forEach((form, i) => {
      best = Math.max(best, hit(f, form, i === 0 && !word.corrected) * f.weight);
    });
  };
  entry.fields.forEach(look);
  if (best === 0) longFields(item, entry).forEach(look);
  return best;
}

function scoreClause(item: VaultItem, entry: Entry, clause: Clause): number {
  const fits = clause.fits?.(item) ? 12 : 0;
  return Math.max(fits, clause.word ? scoreWord(item, entry, clause.word) : 0);
}

/** Every word used in titles, categories and the like. */
const vocabularies = new WeakMap<VaultItem[], Set<string>>();

function vocabularyOf(items: VaultItem[]): Set<string> {
  let words = vocabularies.get(items);
  if (!words) {
    words = new Set();
    for (const item of items) {
      for (const f of entryOf(item).fields) {
        for (const w of f.text.split(" ")) if (w.length > 3 && LATIN.test(w)) words.add(w);
      }
    }
    vocabularies.set(items, words);
  }
  return words;
}

const DAY_MS = 86_400_000;

/** A nudge for the newer of two equally good matches; never outweighs a word. */
function newness(item: VaultItem, now: number): number {
  const age = Math.max(0, now - Date.parse(item.lastSeenAt || item.createdAt));
  return Number.isNaN(age) ? 0 : 1 / (1 + age / (30 * DAY_MS));
}

/** A pasted link finds that link, in whatever form it was saved. */
function findLink(items: VaultItem[], query: string): VaultItem[] | null {
  if (!/^(https?:\/\/|www\.)\S+$/i.test(query)) return null;
  const key = linkKey(/^https?:/i.test(query) ? query : `https://${query}`);
  const part = query.replace(/^(https?:\/\/)?(www\.)?/i, "").toLowerCase();
  return items.filter(
    (i) => i.url && ((key && i.urlKey === key) || i.url.toLowerCase().includes(part))
  );
}

/** null = nothing asked. */
export function searchVault(
  items: VaultItem[],
  query: string,
  now: number = Date.now()
): Found | null {
  const asked = query.trim();
  if (!asked) return null;

  const links = findLink(items, asked);
  if (links) {
    return {
      items: links,
      exact: true,
      understood: [],
      corrected: [],
      allows: () => true,
      meaning: null,
      forms: [],
    };
  }

  const { clauses, phrase, meaning } = parseQuery(asked, now);
  if (clauses.length === 0) return null;

  const corrected: string[] = [];
  const scores = clauses.map((clause) => {
    const score = items.map((item) => scoreClause(item, entryOf(item), clause));
    const { word } = clause;
    if (!word || clause.fits || score.some((s) => s > 0)) return score;
    // nobody uses that word: a typing mistake for one that somebody does?
    const known = vocabularyOf(items);
    const meant = word.forms.map((form) => closeWords(form, known)).find((w) => w.length > 0) ?? [];
    if (meant.length === 0) return score;
    word.forms = [...new Set(meant.flatMap((w) => [w, ...otherEndings(w)]))];
    word.corrected = true;
    corrected.push(meant[0]);
    return items.map((item) => scoreClause(item, entryOf(item), clause));
  });

  const words = clauses.flatMap((c, i) => (c.fits ? [] : [i]));
  const matched = items.map((_, n) => scores.filter((s) => s[n] > 0).length);
  const most = matched.reduce((a, b) => Math.max(a, b), 0);
  const exact = most === clauses.length;
  // most of what was asked, and at least one real word of it
  const enough = exact ? most : Math.max(most, Math.ceil(clauses.length / 2));
  const hits = items.flatMap((item, n) => {
    if (matched[n] < enough) return [];
    if (!exact && words.length > 0 && !words.some((i) => scores[i][n] > 0)) return [];
    let score = newness(item, now);
    for (const s of scores) score += s[n];
    if (phrase) {
      const { title, fields } = entryOf(item);
      if (title.includes(phrase)) score += title.startsWith(phrase) ? 8 : 6;
      else if (fields.some((f) => f.text.includes(phrase))) score += 3;
    }
    return [{ item, score, n }];
  });
  hits.sort((a, b) => b.score - a.score || a.n - b.n);

  const filters = clauses.filter((c) => c.fits);
  return {
    items: hits.map((h) => h.item),
    exact,
    understood: filters.flatMap((c) => (c.label ? [c.label] : [])),
    corrected,
    allows: (item) => filters.every((c) => scoreClause(item, entryOf(item), c) > 0),
    meaning,
    forms: clauses.flatMap((c) => (c.word && !c.fits ? [c.word.forms] : [])),
  };
}

const BEFORE = 26;
const AFTER = 52;

/** The bit of a text around the first of these words, or null. */
function excerpt(text: string, forms: string[]): string | null {
  const flat = text.replace(/\s+/g, " ").trim();
  const low = flat.toLowerCase();
  if (low.length !== flat.length) return null; // positions would be off
  for (const form of forms) {
    let at = low.indexOf(form);
    while (at > 0 && LATIN.test(form) && /[a-z0-9]/.test(low[at - 1])) at = low.indexOf(form, at + 1);
    if (at === -1) continue;
    // cut between words, where the script has any
    const gapBefore = flat.indexOf(" ", at - BEFORE);
    const from = at <= BEFORE ? 0 : gapBefore < at && gapBefore > 0 ? gapBefore + 1 : at - BEFORE;
    const gapAfter = flat.lastIndexOf(" ", at + AFTER);
    const to =
      at + AFTER >= flat.length
        ? flat.length
        : gapAfter > at + form.length
          ? gapAfter
          : at + AFTER;
    return `${from > 0 ? "…" : ""}${flat.slice(from, to)}${to < flat.length ? "…" : ""}`;
  }
  return null;
}

/**
 * Why a save was found, when its card doesn't show it: the place where a word
 * is said, seen or written.
 */
export function whyFound(item: VaultItem, found: Found): string | null {
  const { fields } = entryOf(item);
  // title, category, topics and author speak for themselves
  const clear = fields.filter((f) => f.weight >= 6);
  for (const forms of found.forms) {
    if (forms.some((form, i) => clear.some((f) => hit(f, form, i === 0) > 0))) continue;
    for (const text of [item.title ? item.rawText : null, item.summary, item.description]) {
      const bit = text && excerpt(text, forms);
      if (bit) return bit;
    }
    const seen = item.imageContext && excerpt(item.imageContext, forms);
    if (seen) return `In the picture: ${seen}`;
    const said = item.transcript && excerpt(item.transcript, forms);
    if (said) return `Said in it: ${said}`;
  }
  return null;
}
