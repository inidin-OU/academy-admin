/**
 * The operator's own legal texts (the portal's ADR 0280): written in Markdown per language, kept as
 * Markdown (to edit) and as HTML of the same plain structure as a fetched Termly text (to show).
 * DeepL can translate a text into other languages; such a text says where it came from.
 */
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

/** Markdown as HTML the portal and the site show: headings from h2, paragraphs, lists, tables, links, emphasis. */
export function renderLegalMarkdown(markdown: string): string {
  const raw = marked.parse(markdown, { async: false, gfm: true, breaks: false });
  return sanitizeHtml(raw, {
    allowedTags: [
      "h2",
      "h3",
      "h4",
      "p",
      "br",
      "strong",
      "b",
      "em",
      "i",
      "u",
      "ul",
      "ol",
      "li",
      "a",
      "blockquote",
      "hr",
      "code",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
    ],
    allowedAttributes: { a: ["href", "target", "rel"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesAppliedToAttributes: ["href"],
    allowProtocolRelative: false,
    transformTags: {
      h1: "h2",
      h5: "h4",
      h6: "h4",
      a: (tagName, attribs) => {
        const href = (attribs.href ?? "").trim();
        const attribs2: Record<string, string> = /^https?:/i.test(href)
          ? { href, target: "_blank", rel: "noopener noreferrer" }
          : { href };
        return { tagName, attribs: attribs2 };
      },
    },
  }).trim();
}

/** A text in a language DeepL takes as target ("en" is British English, "pt" European Portuguese). */
const deeplTarget = (language: string) =>
  language === "en" ? "EN-GB" : language === "pt" ? "PT-PT" : language.toUpperCase();

const PROTECT = /(\{(?:company|address|email|phone|cancelUrl|product)\}|\]\([^)\s]*\)|`[^`]*`|<https?:[^>\s]+>)/g;
const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const xmlUnescape = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** A piece of text as DeepL gets it: placeholders, link targets, code and addresses inside <keep> (not translated). */
function protect(text: string): string {
  return text
    .split(PROTECT)
    .map((part, i) => (i % 2 ? `<keep>${xmlEscape(part)}</keep>` : xmlEscape(part)))
    .join("");
}
function unprotect(xml: string): string {
  return xmlUnescape(xml.replace(/<keep>([\s\S]*?)<\/keep>/g, (_, inner: string) => inner));
}

interface Piece {
  text: string;
}
/**
 * Markdown cut into what DeepL translates: per line its content without the Markdown before it
 * (headings, list marks, quotes) and without a hard break after it; per table row its cells.
 * Separator rows, empty lines and fenced code stay as they are.
 */
function cut(markdown: string): { rebuild: (translated: string[]) => string; pieces: Piece[] } {
  const pieces: Piece[] = [];
  const parts: Array<string | ((t: string[]) => string)> = [];
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      parts.push(line);
      continue;
    }
    if (
      fenced ||
      !line.trim() ||
      /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line) ||
      /^\s*(-{3,}|\*{3,})\s*$/.test(line)
    ) {
      parts.push(line);
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const cells = line
        .trim()
        .replace(/^\||\|$/g, "")
        .split(/(?<!\\)\|/);
      const at = cells.map((c) => (c.trim() ? pieces.push({ text: c.trim() }) - 1 : -1));
      parts.push((t) => `| ${at.map((i) => (i < 0 ? "" : t[i])).join(" | ")} |`);
      continue;
    }
    const m = /^(\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)*)(.*?)( {2,}|\\)?$/.exec(line)!;
    const [, prefix = "", content = "", hard = ""] = m;
    if (!content.trim()) {
      parts.push(line);
      continue;
    }
    const i = pieces.push({ text: content }) - 1;
    parts.push((t) => `${prefix}${t[i]}${hard}`);
  }
  return { pieces, rebuild: (t) => parts.map((p) => (typeof p === "string" ? p : p(t))).join("\n") };
}

/** A DeepL failure the routes report: no key set, or DeepL failed. */
export class DeeplError extends Error {
  constructor(
    readonly code: "deepl_not_configured" | "deepl_failed",
    message: string,
  ) {
    super(message);
  }
}

/** How formal DeepL writes, where the target language has the choice ("prefer_…" falls back to the default elsewhere). */
export type Formality = "prefer_more" | "prefer_less";

/** A DeepL account: its API's address and the key. */
export interface DeeplAccount {
  base: string;
  key: string;
}

/** DeepL's translations of `texts`, in order (at most 50 per request). */
async function deepl(
  account: DeeplAccount,
  texts: string[],
  from: string,
  to: string,
  formality?: Formality,
): Promise<string[]> {
  const { base, key: apiKey } = account;
  const out: string[] = [];
  for (let i = 0; i < texts.length; i += 50) {
    const chunk = texts.slice(i, i + 50);
    let res: Response;
    try {
      res = await fetch(`${base}/v2/translate`, {
        method: "POST",
        headers: {
          authorization: `DeepL-Auth-Key ${apiKey}`,
          "content-type": "application/json",
          "user-agent": "AcademyAdmin/1.0 (legal texts)",
        },
        body: JSON.stringify({
          text: chunk.map(protect),
          source_lang: from.toUpperCase(),
          target_lang: deeplTarget(to),
          tag_handling: "xml",
          ignore_tags: ["keep"],
          preserve_formatting: true,
          ...(formality ? { formality } : {}),
        }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      throw new DeeplError("deepl_failed", `DeepL can't be reached: ${(err as Error).message}`.slice(0, 300));
    }
    if (!res.ok) throw new DeeplError("deepl_failed", `DeepL answered ${res.status}`);
    const body = (await res.json()) as { translations?: { text: string }[] };
    if (body.translations?.length !== chunk.length)
      throw new DeeplError("deepl_failed", "DeepL's answer doesn't match the request");
    out.push(...body.translations.map((x) => unprotect(x.text)));
  }
  return out;
}

/** A text and its title in another language, by DeepL; the Markdown's structure stays as it is. */
export async function translateLegalText(
  deeplBase: string,
  apiKey: string,
  text: { title: string | null; markdown: string },
  from: string,
  to: string,
): Promise<{ title: string | null; markdown: string }> {
  const { pieces, rebuild } = cut(text.markdown);
  const all = await deepl(
    { base: deeplBase, key: apiKey },
    [...(text.title ? [text.title] : []), ...pieces.map((p) => p.text)],
    from,
    to,
  );
  const title = text.title ? all.shift()! : null;
  return { title, markdown: rebuild(all) };
}

/** Plain texts (no Markdown) in another language, by DeepL, in order; placeholders and addresses stay as they are. */
export function translatePlainTexts(
  account: DeeplAccount,
  texts: string[],
  from: string,
  to: string,
  formality?: Formality,
): Promise<string[]> {
  return deepl(account, texts, from, to, formality);
}
