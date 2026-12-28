// The console's texts: the catalogue lookup with {placeholders} and ICU plurals, and the texts for API error codes.
import en, { type Messages } from "./en";

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];
export type MessageKey = Leaves<Messages>;

const catalogues: Record<string, Messages> = { en };

/** The console's language; only English is written so far. */
export const locale = "en";

/** A text with its {placeholders} filled and its {n, plural, one {…} other {…}} parts chosen. */
export function t(key: MessageKey, values: Record<string, string | number> = {}): string {
  let node: unknown = catalogues[locale];
  for (const part of key.split(".")) node = (node as Record<string, unknown> | undefined)?.[part];
  const text = typeof node === "string" ? node : key;
  return fill(plurals(text, values), values);
}

function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in values ? String(values[name]) : m));
}

const pluralStart = /\{(\w+), plural,/g;

/**
 * Resolves ICU plural parts: `{n, plural, =0 {none} one {# image} other {# images}}`. Exact `=N` cases
 * win, then the locale's category, then `other`; `#` in the chosen case is the number. A part whose
 * value is missing stays as written, so a forgotten value is visible instead of silently wrong.
 */
function plurals(text: string, values: Record<string, string | number>): string {
  let out = "";
  let at = 0;
  pluralStart.lastIndex = 0;
  for (let m = pluralStart.exec(text); m; m = pluralStart.exec(text)) {
    const end = closing(text, m.index);
    if (end < 0) break;
    const raw = values[m[1]!];
    const n = typeof raw === "number" ? raw : Number(raw);
    out += text.slice(at, m.index);
    out +=
      raw === undefined || Number.isNaN(n)
        ? text.slice(m.index, end + 1)
        : choose(text.slice(m.index + m[0].length, end), n);
    at = end + 1;
    pluralStart.lastIndex = at;
  }
  return out + text.slice(at);
}

/** The index of the brace that closes the one at `start`, or -1. */
function closing(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

function choose(cases: string, n: number): string {
  const found = new Map<string, string>();
  const re = /\s*(=\d+|\w+)\s*\{/g;
  for (let m = re.exec(cases); m; m = re.exec(cases)) {
    const open = m.index + m[0].length - 1;
    const end = closing(cases, open);
    if (end < 0) break;
    found.set(m[1]!, cases.slice(open + 1, end));
    re.lastIndex = end + 1;
  }
  const picked = found.get(`=${n}`) ?? found.get(new Intl.PluralRules(locale).select(n)) ?? found.get("other") ?? "";
  return picked.replace(/#/g, String(n));
}

/** Codes whose API message is what a provider answered: shown with the text, so the reason is plain. */
export const PROVIDER_CODES = new Set(["integration_provider", "integration_key_invalid", "integration_no_credit"]);

/** The text for a failed call: the code's text, and for a provider's failure what the provider said. */
export function apiErrorText(err: { code?: string; detail?: string | null } | null | undefined): string {
  const code = err?.code ?? "error";
  const text = errorText(code);
  return PROVIDER_CODES.has(code) && err?.detail ? `${text} ${t("errors.providerSaid", { detail: err.detail })}` : text;
}

/** The text for an API error code, or the general one. */
export function errorText(code: string): string {
  const key = `errors.${code}` as MessageKey;
  const text = t(key);
  return text === key ? t("errors.error") : text;
}
