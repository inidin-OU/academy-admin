/**
 * Which texts of the console's catalogue are labels the platform handbook must explain, and how a label
 * is looked for in it (the portal's ADR 0489, taken over for the console). Used by handbook-coverage.test.ts.
 *
 * A label is a short English text: at most five words and 40 characters, starting with a capital, not a
 * sentence (no final full stop or exclamation mark), without placeholders. It counts as explained when a
 * page of docs/handbooks/platform/en names it, in any case.
 */
import en from "@/lib/i18n/en";

/** Keys whose texts are no function of the console, with the reason. */
export const NOT_FUNCTIONS: [pattern: RegExp, why: string][] = [
  [/^errors\./, "error messages: the pages' troubleshooting quotes the ones that need a step"],
  [/^search\.keywords\./, "words the page search also finds a page by, never shown as a label"],
  [/^(product|brand\.name)$/, "the product's own name"],
  [/\.(\w*[Pp]laceholder\w*|example\w*)$/, "example values shown in empty fields, not functions"],
];

/** Texts that only say something is under way (“Saving…”, “Loading the nodes…”). */
const PROGRESS = /^\S+ing\b.*(…|\.\.\.)$/;

type Catalog = { [key: string]: string | Catalog };

/** Every leaf text of a catalogue under its dotted key. */
export function flatten(catalog: Catalog, prefix = ""): [key: string, text: string][] {
  return Object.entries(catalog).flatMap(([k, v]) =>
    typeof v === "string" ? [[`${prefix}${k}`, v] as [string, string]] : flatten(v, `${prefix}${k}.`),
  );
}

/** Compared without case, typographic quotes, a trailing ellipsis or colon, Markdown marks or doubled spaces. */
export const normalise = (text: string) =>
  text
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/ /g, " ")
    .replace(/e-mail/gi, "email")
    .replace(/(…|\.\.\.|:)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** A handbook page's text as the check reads it: no bold, code marks or link targets. */
export const helpText = (markdown: string) =>
  normalise(
    markdown
      .replace(/\]\([^)]*\)/g, "]")
      .replace(/[*`[\]]/g, "")
      .replace(/\s*\n\s*/g, " "),
  );

/** Whether a text of the catalogue is a label (see above). */
export function isLabel(key: string, text: string): boolean {
  if (NOT_FUNCTIONS.some(([pattern]) => pattern.test(key))) return false;
  if (/[{}<>]/.test(text) || text.length > 40 || text.split(/\s+/).length > 5) return false;
  if (!/^\p{Lu}/u.test(text) || /[.!]$/.test(text)) return false;
  return !PROGRESS.test(text);
}

/** The labels of the catalogue, sorted by key. */
export const labels = () =>
  flatten(en as unknown as Catalog)
    .filter(([key, text]) => isLabel(key, text))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** The labels the handbook's text (already through helpText) doesn't name. */
export const unexplained = (help: string) => labels().filter(([, text]) => !help.includes(normalise(text)));
