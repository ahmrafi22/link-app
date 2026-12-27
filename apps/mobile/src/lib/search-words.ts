/** Comparing words the way a person would: accents, endings, typing mistakes. */

/** Written with spaces between words and in letters a typing mistake can swap. */
export const LATIN = /^[\u0000-\u024f]+$/;

const JOINERS = /[\u0300-\u036f\u200b-\u200d\ufe0e\ufe0f'’]/g;
const SEPARATORS =
  /[\s\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u00bf\u0964\u0965\u2000-\u206f\u3000-\u303f\uff00-\uff0f]+/g;

/** Lowercase words with single spaces between them; no accents or punctuation. */
export function plain(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(JOINERS, "").replace(SEPARATORS, " ").trim();
}

/** Other endings of an English word: recipe → recipes, baking → bake, city → cities. */
export function otherEndings(word: string): string[] {
  if (word.length < 4 || !/^[a-z]+$/.test(word)) return [];
  const cut = (n: number) => word.slice(0, -n);
  if (word.endsWith("ies")) return [cut(1), `${cut(3)}y`];
  if (/(sh|ch|x|ss|z)es$/.test(word)) return [cut(2)];
  if (word.endsWith("s")) return /(ss|us|is)$/.test(word) ? [] : [cut(1)];
  const verb = word.match(/^(.{3,})(ing|ed)$/);
  if (verb) {
    const base = verb[1];
    // planned → plan, but selling → sell as well
    const single = /([b-df-hj-np-tv-z])\1$/.test(base) ? [base.slice(0, -1)] : [];
    const other = verb[2] === "ing" ? "ed" : "ing";
    return [base, ...single, `${base}e`, `${base}${other}`];
  }
  if (word.endsWith("e")) return [`${cut(1)}ing`];
  if (/[^aeiou]y$/.test(word)) return [`${cut(1)}ies`];
  return [];
}

/**
 * How many slips apart: a letter wrong, missing, extra, or two swapped. Gives up
 * (returns more than `max`) as soon as that is certain.
 */
export function slips(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        next[j] = Math.min(next[j], before[j - 2] + 1);
      }
    }
    if (Math.min(...next) > max) return max + 1;
    before = row;
    row = next;
  }
  return row[b.length];
}

const MOST_GUESSES = 3;

/** The words a mistyped one was most likely meant to be, closest first. */
export function closeWords(word: string, vocabulary: Iterable<string>): string[] {
  if (word.length < 4 || !LATIN.test(word) || /\d/.test(word)) return [];
  const max = word.length < 8 ? 1 : 2;
  const close: { word: string; away: number }[] = [];
  for (const known of vocabulary) {
    // the first letter is rarely the wrong one
    if (known[0] !== word[0]) continue;
    let away = slips(word, known, max);
    // still being typed: compare with as much of the word
    if (away > max && word.length > 4 && known.length > word.length) {
      away = slips(word, known.slice(0, word.length), 1) + 0.5;
      if (away > 1.5) continue;
    }
    if (away <= max + 0.5) close.push({ word: known, away });
  }
  close.sort((a, b) => a.away - b.away || a.word.length - b.word.length);
  const best = close[0]?.away;
  return close.filter((c) => c.away === best).slice(0, MOST_GUESSES).map((c) => c.word);
}
