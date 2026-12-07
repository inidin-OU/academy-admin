/**
 * The trusted sites (the portal's commons/sources.ts) with the words a source is described in, and how a
 * source is classified by them. Its own part: the knowledge sources by API are a separate list.
 */

/** How far a source is trusted, highest first. */
export const sourceTrusts = ["official", "expert", "general", "low"] as const;
/** One of sourceTrusts. */
export type SourceTrust = (typeof sourceTrusts)[number];
/** What a source is published under. */
export const sourceLicenses = [
  "public_domain",
  "official_work",
  "cc0",
  "cc_by",
  "cc_by_sa",
  "open_docs",
  "copyrighted",
  "unknown",
] as const;
/** One of sourceLicenses. */
export type SourceLicense = (typeof sourceLicenses)[number];
/** The fields a site or a knowledge source is responsible for. */
export const topicDomains = [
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
/** One of topicDomains. */
export type TopicDomain = (typeof topicDomains)[number];
/** What kind of text a source is. */
export const sourceKinds = [
  "law",
  "standard",
  "authority",
  "vendor",
  "textbook",
  "reference",
  "article",
  "blog",
] as const;
/** One of sourceKinds. */
export type SourceKind = (typeof sourceKinds)[number];
/** The kinds of a glossary term's rendering (commons_terms.kind). */
export const termKinds = ["original", "official", "introduced", "product"] as const;

/** Days between checks of a source, by its kind (changeable per trusted site). */
export const REFRESH_DAYS: Record<SourceKind, number> = {
  law: 1,
  authority: 7,
  vendor: 7,
  standard: 30,
  reference: 30,
  article: 30,
  blog: 30,
  textbook: 90,
};

// ── The trusted sites (the portal's commons/sources.ts) ──

/** One trusted site: built in (KNOWN) or the platform's own (commons_trust_list). */
export interface Known {
  /** A host, or a domain with all its subdomains (`.gov`). */
  host: string;
  trust: SourceTrust;
  /** What it is published under, when the site says nothing itself. */
  license?: SourceLicense;
  /** Its group, when it isn't the domain itself (e.g. all Wikipedias are one). */
  group?: string;
  /** The fields it is responsible for: outside them it counts as a general source. None: every field. */
  fields?: TopicDomain[];
  kind?: SourceKind;
  refreshDays?: number;
}

// What each kind of site is responsible for.
const LAW: TopicDomain[] = ["law", "tax"];
const AUTHORITY: TopicDomain[] = ["law", "tax", "business", "health"];
const SECURITY: TopicDomain[] = ["security", "tech", "standards", "law"];
const STANDARDS: TopicDomain[] = ["standards", "tech", "security"];
const VENDOR: TopicDomain[] = ["product", "tech"];

/** The built-in list of trusted sites; the platform's own entries come before it. */
export const KNOWN: Known[] = [
  // Laws and their portals: legislation is free to reuse (EU: Decision 2011/833/EU; Germany: § 5 UrhG; Estonia: Copyright Act § 5).
  { host: "eur-lex.europa.eu", trust: "official", license: "official_work", fields: LAW },
  { host: "riigiteataja.ee", trust: "official", license: "official_work", fields: LAW },
  { host: "gesetze-im-internet.de", trust: "official", license: "official_work", fields: LAW },
  { host: "ris.bka.gv.at", trust: "official", license: "official_work", fields: LAW },
  { host: "fedlex.admin.ch", trust: "official", license: "official_work", fields: LAW },
  { host: "legifrance.gouv.fr", trust: "official", license: "official_work", fields: LAW },
  { host: "legislation.gov.uk", trust: "official", license: "official_work", fields: LAW },
  { host: "boe.es", trust: "official", license: "official_work", fields: LAW },
  { host: "normattiva.it", trust: "official", license: "official_work", fields: LAW },
  // The EU's Publications Office (Cellar): the Official Journal and EUR-Lex texts for machines (EUR-Lex's own pages turn bots away).
  { host: "publications.europa.eu", trust: "official", license: "official_work", fields: LAW },
  { host: "op.europa.eu", trust: "official", license: "official_work", group: "publications.europa.eu", fields: LAW },
  // The Commission's websites: reuse under CC BY 4.0 unless a page says otherwise (Decision 2011/833/EU, C(2019) 1655).
  { host: ".ec.europa.eu", trust: "official", license: "cc_by", fields: AUTHORITY },
  { host: "enisa.europa.eu", trust: "official", fields: SECURITY },
  // Authorities (their pages are official, their texts not always free: the page says).
  { host: ".europa.eu", trust: "official", fields: AUTHORITY },
  { host: "bsi.bund.de", trust: "official", fields: SECURITY },
  { host: ".bund.de", trust: "official", fields: AUTHORITY },
  { host: "nist.gov", trust: "official", license: "public_domain", fields: SECURITY },
  { host: "cisa.gov", trust: "official", license: "public_domain", fields: SECURITY },
  { host: ".gov", trust: "official", license: "public_domain", fields: AUTHORITY },
  { host: ".gov.uk", trust: "official", fields: AUTHORITY },
  { host: ".gouv.fr", trust: "official", fields: AUTHORITY },
  { host: ".admin.ch", trust: "official", fields: AUTHORITY },
  { host: ".gv.at", trust: "official", fields: AUTHORITY },
  { host: "ria.ee", trust: "official", fields: SECURITY },
  { host: "aki.ee", trust: "official", fields: LAW },
  { host: "andmekaitse.ee", trust: "official", fields: LAW },
  // Standards bodies.
  { host: "iso.org", trust: "official", fields: STANDARDS },
  { host: "iec.ch", trust: "official", fields: STANDARDS },
  { host: "etsi.org", trust: "official", fields: STANDARDS },
  { host: "cen-cenelec.eu", trust: "official", fields: STANDARDS },
  { host: "w3.org", trust: "official", fields: STANDARDS },
  { host: "rfc-editor.org", trust: "official", fields: STANDARDS },
  { host: "datatracker.ietf.org", trust: "official", group: "ietf.org", fields: STANDARDS },
  { host: "owasp.org", trust: "expert", license: "cc_by_sa", fields: ["security", "tech"] },
  // Vendors' own documentation: official for their products and their technology.
  { host: "docs.aws.amazon.com", trust: "official", group: "amazon.com", fields: VENDOR },
  { host: "aws.amazon.com", trust: "official", group: "amazon.com", fields: VENDOR },
  { host: "learn.microsoft.com", trust: "official", group: "microsoft.com", fields: VENDOR },
  { host: "azure.microsoft.com", trust: "official", group: "microsoft.com", fields: VENDOR },
  { host: "cloud.google.com", trust: "official", group: "google.com", fields: VENDOR },
  { host: "docs.python.org", trust: "official", license: "open_docs", fields: VENDOR },
  { host: "developer.mozilla.org", trust: "official", license: "cc_by_sa", fields: VENDOR },
  { host: "go.dev", trust: "official", license: "cc_by", fields: VENDOR },
  { host: "docs.oracle.com", trust: "official", fields: VENDOR },
  { host: "kubernetes.io", trust: "official", license: "cc_by", fields: VENDOR },
  { host: "docs.docker.com", trust: "official", fields: VENDOR },
  { host: "postgresql.org", trust: "official", license: "open_docs", fields: VENDOR },
  // Reference works and science.
  { host: ".wikipedia.org", trust: "general", license: "cc_by_sa", group: "wikipedia" },
  { host: ".wikibooks.org", trust: "general", license: "cc_by_sa", group: "wikibooks" },
  { host: "openstax.org", trust: "expert", license: "cc_by" },
  { host: "ncbi.nlm.nih.gov", trust: "expert", group: "nih.gov", fields: ["health", "science"] },
  { host: "doi.org", trust: "expert" },
  { host: "bpb.de", trust: "expert" },
];

/** A stored address's host; "" for one that isn't a URL (an old or hand-made row must not stop the list). */
const hostOf = (url: string) =>
  URL.parse(url)
    ?.hostname.toLowerCase()
    .replace(/^www\./, "") ?? "";

function match(list: readonly Known[], host: string): Known | undefined {
  const exact = list.find((k) => !k.host.startsWith(".") && (host === k.host || host.endsWith(`.${k.host}`)));
  if (exact) return exact;
  // The longest matching suffix decides (.gov.uk over .uk).
  return list
    .filter((k) => k.host.startsWith(".") && (host.endsWith(k.host) || host === k.host.slice(1)))
    .sort((a, b) => b.host.length - a.host.length)[0];
}

/** The platform's own entries first (`own`, from commons_trust_list), then the built-in list. */
const known = (own: readonly Known[], host: string) => match(own, host) ?? match(KNOWN, host);

/** How far a source is trusted, by its site: as the portal's classify() sets kit_sources.trust. */
export const trustOf = (own: readonly Known[], url: string): SourceTrust => known(own, hostOf(url))?.trust ?? "general";

const BLOGS =
  /(^|\.)(medium\.com|substack\.com|reddit\.com|stackoverflow\.com|stackexchange\.com|dev\.to|wordpress\.com|blogspot\.com|quora\.com|linkedin\.com)$/;
const REFERENCE = /(^|\.)(wikipedia\.org|wikibooks\.org|britannica\.com|bpb\.de|owasp\.org)$/;
const TEXTBOOKS = /(^|\.)(openstax\.org|oercommons\.org|libretexts\.org)$/;

/** What kind of source a page is: from the trusted list, else from its site's fields and trust, else from its address. */
export function kindOf(own: readonly Known[], url: string): SourceKind {
  const host = hostOf(url);
  const k = known(own, host);
  if (k?.kind) return k.kind;
  if (REFERENCE.test(host)) return "reference";
  if (TEXTBOOKS.test(host)) return "textbook";
  if (BLOGS.test(host) || host.startsWith("blog.") || /\/blog(s)?\//.test(URL.parse(url)?.pathname ?? ""))
    return "blog";
  if (k?.trust === "official") {
    const f = k.fields ?? [];
    if (f.length && f.every((x) => x === "law" || x === "tax")) return "law";
    if (f.includes("standards") && !f.includes("law")) return "standard";
    if (f.includes("product")) return "vendor";
    return "authority";
  }
  return "article";
}

/** Whether a source's address is on one of these hosts (a leading dot: a suffix), as the portal's reclassify() matches. */
export function onHosts(url: string, hosts: readonly string[]): boolean {
  const h = hostOf(url);
  if (!h) return false;
  return hosts.some((x) => (x.startsWith(".") ? h.endsWith(x) || h === x.slice(1) : h === x || h.endsWith(`.${x}`)));
}
