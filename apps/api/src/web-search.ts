import type { Sql } from "./db.js";
import { operationPeriod } from "./time/operation.js";
import { openSecret } from "./org-audit.js";

/*
 * The platform's web search for the course factory (the portal's ADR 0123), as the portal's
 * commons/search.ts asks it: Mojeek (its own index, allows use with AI) and Brave, in the team's
 * order. Only their fixed addresses are called, so the console makes the same calls itself. Change
 * the request, the answer's reading or the stored rows only together with the portal.
 */

export const searchVendors = ["mojeek", "brave"] as const;
export type SearchVendor = (typeof searchVendors)[number];
export const SEARCH_NAMES: Record<SearchVendor, string> = { mojeek: "Mojeek", brave: "Brave Search" };
/** Euros per 1,000 queries as published in October 2026 (Mojeek ≈ £2, Brave ≈ $5), to start with. */
export const SEARCH_DEFAULT_PRICES: Record<SearchVendor, number> = { mojeek: 0, brave: 0 };

export interface SearchHit {
  url: string;
  title: string;
  snippet: string;
  date: string | null;
}

/** Where the providers' APIs are (tests point them to a local server). */
export interface SearchUrls {
  mojeekUrl: string;
  braveUrl: string;
}

/** A provider's error answer. `status` 0: it could not be reached. */
/** What providers say when an account has no money left (Mojeek, OpenAI, Anthropic, Mistral, DeepL, ElevenLabs …). */
export const NO_CREDIT =
  /credit|balance|insufficient[_ ](?:funds|quota)|exceeded your current quota|quota exceeded|payment required|billing/i;
/** The same by the provider's code, where it gives one (OpenAI, Anthropic). */
const CREDIT_CODES = new Set(["insufficient_quota", "billing_error", "billing_not_active"]);

/**
 * The provider's own code in an error answer, the most specific first: Google's reason (`API_KEY_INVALID`),
 * then `error.code`, `error.type`, `error.status`, ElevenLabs' `detail.status`, a top-level `code`; as the
 * portal's providerCode (ADR 0527). Null when the answer has none.
 */
export function providerCode(j: unknown): string | null {
  const b = j as {
    error?: { code?: unknown; type?: unknown; status?: unknown; details?: { reason?: unknown }[] } | string;
    detail?: { status?: unknown } | string;
    code?: unknown;
  } | null;
  const e = typeof b?.error === "object" ? b.error : undefined;
  const d = typeof b?.detail === "object" ? b.detail : undefined;
  const found = [
    e?.details?.find((x) => typeof x?.reason === "string")?.reason,
    e?.code,
    e?.type,
    e?.status,
    d?.status,
    b?.code,
  ].find((c) => typeof c === "string" && c.length > 0);
  return typeof found === "string" ? found : null;
}

export class ProviderError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    message: string,
    /** The provider's own error code when it gives one (`API_KEY_INVALID`, `insufficient_quota` …): checked before the words (portal ADR 0527). */
    readonly code: string | null = null,
  ) {
    super(message);
  }
  get unauthorized(): boolean {
    return this.status === 401 || this.status === 403;
  }
  /** The provider refused for want of money on the account (402, its code, or a message that says so): a key that is fine. */
  get noCredit(): boolean {
    return this.status === 402 || CREDIT_CODES.has(this.code ?? "") || NO_CREDIT.test(this.message);
  }
  /** A key the provider doesn't know, where it answers 400 (Google): its reason `API_KEY_INVALID`, else the words. */
  get keyRefused(): boolean {
    return this.code === "API_KEY_INVALID" || /api[ _]?key/i.test(this.message);
  }
}

const TIMEOUT_MS = 20_000;

/** One JSON GET, as the portal's providerCall: an error answer becomes a ProviderError with the provider's message. */
async function call<T>(provider: string, url: string, headers: Record<string, string>): Promise<T> {
  let res: Response;
  try {
    // The addresses are fixed; the key must not follow a redirect elsewhere.
    res = await fetch(url, {
      headers: { accept: "application/json", ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
  } catch (err) {
    throw new ProviderError(
      provider,
      0,
      `${provider} could not be reached: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    // Not JSON: the text goes into the error message.
  }
  if (!res.ok) {
    const j = json as
      { error?: { message?: string } | string; message?: string; detail?: string; title?: string } | undefined;
    const message =
      (typeof j?.error === "object" ? j.error?.message : typeof j?.error === "string" ? j.error : undefined) ??
      j?.message ??
      j?.detail ??
      j?.title ??
      (text.slice(0, 300) || `${provider} answered ${res.status}`);
    throw new ProviderError(provider, res.status, message, providerCode(json));
  }
  return json as T;
}

// zone: utc – a search result's publication date as the source states it, no person's day
const isoDate = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return new Date(v * 1000).toISOString().slice(0, 10);
  if (typeof v === "string" && v && !Number.isNaN(Date.parse(v))) return new Date(v).toISOString().slice(0, 10);
  return null;
};
const text = (v: unknown) =>
  typeof v === "string"
    ? v
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim()
    : "";

/** One query at a provider, as the portal's MojeekSearch and BraveSearch ask it. */
export async function searchOnce(
  urls: SearchUrls,
  vendor: SearchVendor,
  apiKey: string,
  query: string,
  count = 10,
): Promise<SearchHit[]> {
  const n = String(Math.min(count, 20));
  if (vendor === "mojeek") {
    const params = new URLSearchParams({ q: query, fmt: "json", api_key: apiKey, t: n });
    const r = await call<{ response?: { status?: unknown; results?: unknown } }>(
      SEARCH_NAMES.mojeek,
      `${urls.mojeekUrl}/search?${params}`,
      {},
    );
    const status = typeof r?.response?.status === "string" ? r.response.status : "OK";
    if (status !== "OK")
      throw new ProviderError(
        SEARCH_NAMES.mojeek,
        NO_CREDIT.test(status) ? 402 : /key|auth/i.test(status) ? 401 : /limit/i.test(status) ? 429 : 502,
        status,
      );
    const results = Array.isArray(r?.response?.results) ? (r.response.results as Record<string, unknown>[]) : [];
    return results
      .filter((x) => typeof x.url === "string")
      .map((x) => ({
        url: x.url as string,
        title: text(x.title),
        snippet: text(x.desc),
        date: isoDate(x.pdate) ?? isoDate(x.timestamp),
      }));
  }
  const params = new URLSearchParams({ q: query, count: n });
  const r = await call<{ web?: { results?: unknown } }>(
    SEARCH_NAMES.brave,
    `${urls.braveUrl}/res/v1/web/search?${params}`,
    { "x-subscription-token": apiKey },
  );
  const results = Array.isArray(r?.web?.results) ? (r.web.results as Record<string, unknown>[]) : [];
  return results
    .filter((x) => typeof x.url === "string")
    .map((x) => ({
      url: x.url as string,
      title: text(x.title),
      snippet: text(x.description),
      date: isoDate(x.page_age),
    }));
}

interface ConnectionRow {
  id: string;
  name: string;
  vendor: SearchVendor;
  /** Base64 of the key sealed with the console's own key (portal ADR 0442). */
  apiKey: string;
  keyHint: string | null;
  position: number;
  pricePer1000: string | null;
  monthlyBudgetEur: string | null;
  checkedAt: Date | null;
  checkError: string | null;
}

/** The platform's search accounts in their order. */
export const searchConnections = (sql: Sql) => sql<ConnectionRow[]>`
  select id, name, vendor, api_key, key_hint, position, price_per_1000, monthly_budget_eur, checked_at, check_error
  from search_connections where tenant_id is null order by position, created_at`;

/** This month's queries and cost per search account: the platform's month (the portal's ADR 0535, stage 1). */
async function searchSpent(sql: Sql): Promise<Map<string, { queries: number; eur: number }>> {
  const month = operationPeriod("month");
  const rows = await sql<{ connectionId: string; queries: number; eur: number }[]>`
    select connection_id, coalesce(sum(queries), 0)::int as queries, coalesce(sum(cost_eur), 0)::float8 as eur from search_usage
    where connection_id is not null and created_at >= ${month.start} and created_at < ${month.next}
    group by connection_id`;
  return new Map(rows.map((r) => [r.connectionId, { queries: r.queries, eur: r.eur }]));
}

const num = (v: string | null) => (v === null ? null : Number(v));

/** The accounts as the team sees them: never the key, only its start and end. */
export async function searchView(sql: Sql) {
  const [rows, spent] = await Promise.all([searchConnections(sql), searchSpent(sql)]);
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    vendor: c.vendor,
    keyHint: c.keyHint,
    position: c.position,
    pricePer1000: num(c.pricePer1000),
    monthlyBudget: num(c.monthlyBudgetEur),
    spentThisMonth: Math.round((spent.get(c.id)?.eur ?? 0) * 100) / 100,
    queriesThisMonth: spent.get(c.id)?.queries ?? 0,
    checkedAt: c.checkedAt?.toISOString() ?? null,
    checkError: c.checkError,
  }));
}

/**
 * One search through the accounts as the portal's PlatformSearch runs it: the first not over its
 * budget answers; when it fails or finds fewer than `enough`, the next one is asked too. Every
 * query is recorded with its cost in search_usage, where the portal counts it for the budget.
 */
export async function searchThrough(
  sql: Sql,
  consoleKey: Buffer,
  urls: SearchUrls,
  query: string,
  opts: { count?: number; enough?: number } = {},
) {
  const rows = await searchConnections(sql);
  const spent = await searchSpent(sql);
  const over = (c: ConnectionRow) =>
    c.monthlyBudgetEur !== null && (spent.get(c.id)?.eur ?? 0) >= Number(c.monthlyBudgetEur);
  const order = [...rows.filter((c) => !over(c)), ...rows.filter(over)];
  const enough = opts.enough ?? 3;
  const out: { hits: SearchHit[]; vendor: SearchVendor | null; queries: number } = {
    hits: [],
    vendor: null,
    queries: 0,
  };
  let last: unknown;
  for (const c of order) {
    try {
      const hits = await searchOnce(
        urls,
        c.vendor,
        openSecret(consoleKey, Buffer.from(c.apiKey, "base64")),
        query,
        opts.count ?? 10,
      );
      const cost = c.pricePer1000 === null ? null : Number(c.pricePer1000) / 1000;
      await sql`insert into search_usage (connection_id, queries, cost_eur) values (${c.id}, 1, ${cost})`;
      out.queries += 1;
      out.vendor ??= c.vendor;
      for (const h of hits) if (!out.hits.some((x) => x.url === h.url)) out.hits.push(h);
      if (out.hits.length >= enough) return out;
    } catch (err) {
      last = err;
    }
  }
  if (!out.queries) throw last;
  return out;
}

/** Start and end of a key, for recognising it without showing it (the portal's keyHint). */
export const keyHint = (key: string) => (key.length > 12 ? `${key.slice(0, 6)}…${key.slice(-4)}` : "…");
