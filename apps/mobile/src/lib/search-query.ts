import { closeWords, otherEndings, plain } from "./search-words";
import type { VaultItem } from "./store";

/**
 * Reads a query the way it was meant: "cooking videos i saved last week" is one
 * word to look for, a kind of save, and a time. A word that could be meant
 * either way counts both ways: "notes" finds notes, and "Release notes" too.
 */
export type Word = {
  /** As typed first, then other endings; or, when corrected, what was meant. */
  forms: string[];
  corrected?: boolean;
};

export type Clause = {
  /** Look for this word… */
  word: Word | null;
  /** …or take any save this is true for. */
  fits?: (item: VaultItem) => boolean;
  /** How to say what `fits` was taken to mean. */
  label?: string;
};

export type ParsedQuery = {
  clauses: Clause[];
  /** Two or more words in the order typed, to favor saves that have it so. */
  phrase: string | null;
  meaning: string | null;
};

const PLATFORMS: Record<string, { label: string; words: string }> = {
  youtube: { label: "YouTube", words: "youtube yt" },
  instagram: { label: "Instagram", words: "instagram insta ig" },
  x: { label: "X", words: "x twitter tweet tweets" },
  facebook: { label: "Facebook", words: "facebook fb" },
  reddit: { label: "Reddit", words: "reddit subreddit" },
  tiktok: { label: "TikTok", words: "tiktok tiktoks" },
  threads: { label: "Threads", words: "threads" },
  pinterest: { label: "Pinterest", words: "pinterest pins" },
  linkedin: { label: "LinkedIn", words: "linkedin" },
  github: { label: "GitHub", words: "github repo repos" },
};

const PLATFORM_WORDS = new Map<string, string>();
for (const [platform, { words }] of Object.entries(PLATFORMS)) {
  for (const word of words.split(" ")) PLATFORM_WORDS.set(word, platform);
}

const isVideo = (i: VaultItem) =>
  i.platform === "youtube" ||
  i.platform === "tiktok" ||
  /\/(reels?|videos?|shorts|watch|clip)(\/|\?|$)|vimeo\.com|twitch\.tv/i.test(i.url ?? "");
const isPage = (i: VaultItem) => i.kind === "link" && !(i.platform && i.platform in PLATFORMS);

const KINDS: { words: string; label: string; fits: (item: VaultItem) => boolean }[] = [
  { words: "video videos reel reels", label: "Videos", fits: isVideo },
  { words: "note notes", label: "Notes", fits: (i) => i.kind === "text" },
  {
    words: "starred favorite favorites favourite favourites",
    label: "Starred",
    fits: (i) => i.favorite,
  },
  { words: "article articles website websites blog blogs", label: "Websites", fits: isPage },
];

/** Said around what is being looked for, not part of it. */
const FILLER = new Set(
  (
    "a an the of for in on at to from with about and or that this these those is was are were it " +
    "its my me i im ive some any by during since what which where when how who did do does find " +
    "show search look get save saves saved saving link links post posts thing things stuff one ones"
  ).split(" ")
);

const MONTHS = "january february march april may june july august september october november december".split(" ");
/** Also ordinary words or names: a month only next to "in", "last" or a year. */
const UNSURE_MONTHS = new Set(["march", "may", "june", "april", "august", "mar", "jan", "jun", "dec"]);

function monthOf(word: string | undefined): number {
  if (!word || word.length < 3) return -1;
  return MONTHS.findIndex((m) => m === word || m.slice(0, 3) === word || (word === "sept" && m[0] === "s"));
}

type Time = { from: number; to: number; label: string; length: number };

const isYear = (word: string | undefined, now: Date) =>
  !!word && /^20\d\d$/.test(word) && +word >= 2005 && +word <= now.getFullYear();

/** The time that words[i] and the ones after it talk about, if any. */
function timeAt(words: string[], i: number, now: Date): Time | null {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const day = (offset: number) => new Date(y, m, d + offset).getTime();
  const end = day(1);
  const word = words[i];
  const next: string | undefined = words[i + 1];

  if (word === "today") return { from: day(0), to: end, label: "Today", length: 1 };
  if (word === "yesterday") return { from: day(-1), to: day(0), label: "Yesterday", length: 1 };

  if (word === "last" || word === "past" || word === "this") {
    const current = word === "this";
    const rolling = word === "past";
    // "last week's" has lost its apostrophe by now
    const unit = next?.replace(/s$/, "");
    // weeks start on Monday
    const monday = -((now.getDay() + 6) % 7);
    if (unit === "week") {
      if (rolling) return { from: day(-6), to: end, label: "Past week", length: 2 };
      return current
        ? { from: day(monday), to: end, label: "This week", length: 2 }
        : { from: day(monday - 7), to: day(monday), label: "Last week", length: 2 };
    }
    if (unit === "month") {
      if (rolling) return { from: day(-29), to: end, label: "Past month", length: 2 };
      return current
        ? { from: new Date(y, m, 1).getTime(), to: end, label: "This month", length: 2 }
        : {
            from: new Date(y, m - 1, 1).getTime(),
            to: new Date(y, m, 1).getTime(),
            label: "Last month",
            length: 2,
          };
    }
    if (unit === "year") {
      const of = current ? y : y - 1;
      return {
        from: new Date(of, 0, 1).getTime(),
        to: new Date(of + 1, 0, 1).getTime(),
        label: current ? "This year" : "Last year",
        length: 2,
      };
    }
    const each = words[i + 2]?.match(/^(day|week|month)s?$/)?.[1];
    if (each && /^\d{1,3}$/.test(next)) {
      const n = Math.max(1, +next);
      const from =
        each === "month" ? new Date(y, m - n, d).getTime() : day(1 - n * (each === "week" ? 7 : 1));
      return { from, to: end, label: `Last ${n} ${each}${n === 1 ? "" : "s"}`, length: 3 };
    }
    const month = monthOf(next) === -1 ? null : timeAt(words, i + 1, now);
    return month && { ...month, length: month.length + 1 };
  }

  const month = monthOf(word);
  if (month !== -1) {
    const withYear = isYear(next, now);
    const said = ["in", "last", "past", "this", "since", "from", "during"].includes(words[i - 1]);
    if (!withYear && !said && UNSURE_MONTHS.has(word)) return null;
    // without a year, the latest one that has begun
    const of = withYear ? +next! : month > m ? y - 1 : y;
    const name = MONTHS[month][0].toUpperCase() + MONTHS[month].slice(1);
    return {
      from: new Date(of, month, 1).getTime(),
      to: new Date(of, month + 1, 1).getTime(),
      label: of === y ? name : `${name} ${of}`,
      length: withYear ? 2 : 1,
    };
  }
  if (isYear(word, now)) {
    return {
      from: new Date(+word, 0, 1).getTime(),
      to: new Date(+word + 1, 0, 1).getTime(),
      label: word,
      length: 1,
    };
  }
  return null;
}

const wordOf = (text: string): Word => ({ forms: [text, ...otherEndings(text)] });

/** A platform's name, also with a slip in it: "instagarm". */
function platformOf(word: string): string | null {
  const known = PLATFORM_WORDS.get(word);
  if (known) return known;
  if (word.length < 6) return null;
  const names = Object.keys(PLATFORMS).filter((name) => name.length > 5);
  const [meant] = closeWords(word, names);
  // "thread" is a word of its own
  return meant && meant.length <= word.length + 1 && meant !== "threads" ? meant : null;
}

export function parseQuery(query: string, now: number): ParsedQuery {
  const words = plain(query).split(" ").filter(Boolean);
  const today = new Date(now);
  const clauses: Clause[] = [];
  const filler: string[] = [];
  const meant: string[] = [];

  for (let i = 0; i < words.length; ) {
    const word = words[i];
    const time = timeAt(words, i, today);
    if (time) {
      const within = (at: string) => Date.parse(at) >= time.from && Date.parse(at) < time.to;
      clauses.push({
        word: { forms: [words.slice(i, i + time.length).join(" ")] },
        fits: (item) => within(item.createdAt) || within(item.lastSeenAt),
        label: time.label,
      });
      i += time.length;
      continue;
    }
    i += 1;
    const platform = platformOf(word);
    const kind = KINDS.find((k) => k.words.split(" ").includes(word));
    if (platform) {
      clauses.push({
        word: { forms: [word] },
        fits: (item) => item.platform === platform,
        label: PLATFORMS[platform].label,
      });
      meant.push(word);
    } else if (kind) {
      clauses.push({ word: wordOf(word), fits: kind.fits, label: kind.label });
      if (kind.label !== "Starred") meant.push(word);
    } else if (FILLER.has(word)) {
      filler.push(word);
      meant.push(word);
    } else {
      clauses.push({ word: wordOf(word) });
      meant.push(word);
    }
  }
  // nothing but filler: then that is what is being looked for
  if (clauses.length === 0) clauses.push(...filler.map((w) => ({ word: { forms: [w] } })));

  const real = clauses.filter((c) => !c.fits && c.word && c.word.forms[0].length > 2);
  return {
    clauses,
    phrase: words.length > 1 ? ` ${words.join(" ")}` : null,
    meaning: real.length > 0 ? meant.join(" ") : null,
  };
}
