/*
 * The header's search over the console's pages: what one may open, found by its name, the words kept
 * for it (`search.keywords`), its area and the page above it, and the text under its title. Every word
 * typed must be found somewhere; the name counts most, the text under the title least.
 */

export interface SearchItem {
  href: string;
  title: string;
  /** Where it is: the area, and the page above it (for a tab or a page listed under another). */
  trail: string[];
  keywords: string;
  about: string;
}

export interface Hit<T extends SearchItem = SearchItem> {
  item: T;
  score: number;
  /** A piece of the text under the title around a word found only there. */
  snippet?: { before: string; match: string; after: string };
}

/** Small letters without accents, so "Lösch" finds "losch" and "Résumé" "resume". */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const words = (s: string) =>
  fold(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
/** The query's words; a lone letter or sign is no word yet. */
export const queryWords = (q: string) =>
  words(q).filter((w, i, all) => all.indexOf(w) === i && (w.length > 1 || all.length === 1));

/** Where a word starts with `w` in the folded text, or -1. */
function wordStart(text: string, w: string) {
  let at = text.indexOf(w);
  while (at > 0 && /[\p{L}\p{N}]/u.test(text[at - 1]!)) at = text.indexOf(w, at + 1);
  return at;
}

const SNIPPET = 48;

/** Some words on either side of the match, cut at a space. */
function snippetAt(text: string, at: number, length: number): Hit["snippet"] {
  let start = Math.max(0, at - SNIPPET);
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space >= 0 && space < at) start = space + 1;
  }
  let end = Math.min(text.length, at + length + SNIPPET);
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > at + length) end = space;
  }
  return {
    before: (start > 0 ? "…" : "") + text.slice(start, at),
    match: text.slice(at, at + length),
    after: text.slice(at + length, end) + (end < text.length ? "…" : ""),
  };
}

/** How well one item answers the query's words, or null when a word isn't found in it. */
function scoreOf<T extends SearchItem>(item: T, query: string, qs: string[]): Hit<T> | null {
  const title = fold(item.title);
  const titleWords = words(item.title);
  const keywordWords = words(item.keywords);
  const trailWords = item.trail.flatMap(words);
  // The text under the title with its placeholders taken out ({minutes}).
  const aboutText = item.about.replace(/\s*\{\w+\}\s*/g, " ");
  const about = fold(aboutText);
  let score = 0;
  let onlyAbout: { at: number; length: number } | null = null;
  for (const w of qs) {
    if (titleWords.some((x) => x.startsWith(w))) score += 100;
    else if (title.includes(w)) score += 60;
    else if (keywordWords.some((x) => x.startsWith(w))) score += 40;
    else if (trailWords.some((x) => x.startsWith(w))) score += 25;
    else {
      const at = wordStart(about, w);
      if (at < 0) return null;
      score += 10;
      onlyAbout ??= { at, length: w.length };
    }
  }
  const whole = fold(query).trim();
  if (title === whole) score += 1000;
  else if (title.startsWith(whole)) score += 300;
  // A tab or a page under another comes after its page when both answer as well.
  score -= item.trail.length;
  // The folded text keeps the original's length for the console's (composed) texts; the snippet is cut from the original.
  const snippet =
    onlyAbout && about.length === aboutText.length ? snippetAt(aboutText, onlyAbout.at, onlyAbout.length) : undefined;
  return { item, score, snippet };
}

/** The items that answer the query, best first. */
export function searchPages<T extends SearchItem>(items: T[], query: string, limit = 12): Hit<T>[] {
  const qs = queryWords(query);
  if (!qs.length) return [];
  return items
    .map((item) => scoreOf(item, query, qs))
    .filter((h): h is Hit<T> => h !== null)
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title, "en"))
    .slice(0, limit);
}
