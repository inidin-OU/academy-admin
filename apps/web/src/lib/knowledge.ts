/** The knowledge base's words, as the console's API (commons-catalog.ts) and the portal use them. */
export const TRUSTS = ["official", "expert", "general", "low"] as const;
export const LICENSES = [
  "public_domain",
  "official_work",
  "cc0",
  "cc_by",
  "cc_by_sa",
  "open_docs",
  "copyrighted",
] as const;
export const DOMAINS = [
  "law",
  "tax",
  "health",
  "security",
  "standards",
  "product",
  "tech",
  "science",
  "business",
  "general",
] as const;
export const KINDS = ["law", "standard", "authority", "vendor", "textbook", "reference", "article", "blog"] as const;
export const TERM_KINDS = ["original", "official", "introduced", "product"] as const;
/** The languages a source by API can be asked in. */
export const API_LANGUAGES = ["de", "en", "fr", "es", "it", "et"] as const;
/** Days between checks of a source, by its kind, when its site sets none. */
export const REFRESH_DAYS: Record<(typeof KINDS)[number], number> = {
  law: 1,
  authority: 7,
  vendor: 7,
  standard: 30,
  reference: 30,
  article: 30,
  blog: 30,
  textbook: 90,
};

/** A number field: empty is null. */
export const amount = (v: FormDataEntryValue | null): number | null => {
  const s = String(v ?? "")
    .trim()
    .replace(",", ".");
  return s === "" ? null : Number(s);
};
/** A text field: empty is null. */
export const optional = (v: FormDataEntryValue | null): string | null => String(v ?? "").trim() || null;
/** The tabs of the knowledge sources page (/knowledge), by a source's status. */
export const KNOWLEDGE_TABS = ["available", "planned", "blocked"] as const;
/** The tabs of the web search page (/web-search). */
export const WEB_SEARCH_TABS = ["accounts", "try"] as const;
