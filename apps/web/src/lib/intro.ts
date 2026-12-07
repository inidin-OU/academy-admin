/**
 * An intro or hint split after its first sentence, so a page shows that one and a "more" for the rest.
 * A sentence ends at ".", "!" or "?" followed by a space and a capital letter, a digit or a quote,
 * so "e.g. the" or "1.5 MB" do not cut it.
 */
export function splitIntro(text: string): [string, string] {
  const m = /^(.+?[.!?:])\s+(?=[A-Z0-9"“„(])/su.exec(text);
  if (!m) return [text, ""];
  const first = m[1]!;
  // An abbreviation such as "e.g." or "i.e." is not the end of a sentence.
  if (/\b(?:e\.g|i\.e|etc|vs|cf|incl|approx|Art|No|Nr)\.$/u.test(first)) {
    const [a, b] = splitIntro(text.slice(m[0].length));
    return b ? [`${text.slice(0, m[0].length)}${a}`, b] : [text, ""];
  }
  const rest = text.slice(m[0].length).trim();
  return rest ? [first, rest] : [text, ""];
}
