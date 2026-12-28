/*
 * The list prices of the platform's AI models (the portal's ADR 0421). No vendor offers a price API,
 * so two independent public lists are read once a day: OpenRouter's model list and LiteLLM's price
 * file, both in US dollars per token, turned into euros per million tokens at the ECB's reference
 * rate. A price both lists agree on (within the tolerance) is applied to a platform model whose
 * price is empty or was set by the sync before, unless it would fall by more than half; anything
 * else waits for a person on the AI page. A price a person entered is never overwritten.
 * Everything fetched is untrusted: validated, and implausible values are left out. Reading the
 * lists' forms is in price-sync-lists.ts.
 */
import { outbound, type Caller } from "./ai-providers.js";
import type { AiVendor } from "./ai-catalog.js";
import type { Db, Sql } from "./db.js";
import { parseCatalog, parseLiteLlm, type CatalogEntry, type RawList } from "./litellm.js";
import { storeCatalog } from "./model-catalog.js";
import { parseEcb, parseOpenRouter } from "./price-sync-lists.js";
import { ignoreCancelFailure } from "./ignored.js";

// Read from LiteLLM's file in litellm.ts; named here too, where the sync's tests look for them.
export { parseLiteLlm, perMillion, type RawList } from "./litellm.js";
export { parseEcb, parseOpenRouter } from "./price-sync-lists.js";

/** The two public lists a price is read from. */
export const PRICE_SOURCES = ["openrouter", "litellm"] as const;
/** One of the two public lists. */
export type PriceSource = (typeof PRICE_SOURCES)[number];

/** Euros per million tokens. */
export interface ListPrice {
  input: number;
  output: number;
  cacheRead: number | null;
  cacheWrite: number | null;
  /** The list's own id for the model. */
  id: string;
}

/** What the AI page shows for a model after a run. */
export type PriceStatus =
  "matches" | "applied" | "pending" | "manual" | "below_list" | "single" | "differs" | "not_found";

/** Where the two lists and the exchange rate are read. */
export interface PriceUrls {
  openrouter: string;
  litellm: string;
  ecb: string;
}

/** The lists' and the ECB's public addresses. */
export const DEFAULT_PRICE_URLS: PriceUrls = {
  openrouter: "https://openrouter.ai/api/v1/models",
  litellm: "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json",
  ecb: "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",
};

const TIMEOUT_MS = 20_000;
/** The largest body read from a list: LiteLLM's file is about 5 MB (11/2026). */
const MAX_BYTES = 12_000_000;

// ── Matching ──

/** A model id as the lists and our models are compared: lower case, no vendor prefix, dots as dashes, no `:variant`. */
export function normalise(id: string): string {
  let s = id.trim().toLowerCase();
  if (s.includes("/")) s = s.slice(s.lastIndexOf("/") + 1);
  s = s.replace(/:.*$/, "").replace(/\./g, "-").replace(/_/g, "-");
  return s;
}

/** The same without a date or version stamp at the end: -20251101, -2025-11-01, @20251101 (Mistral's -2411 stays: it is another model). */
export const undated = (id: string): string => normalise(id).replace(/(@|-)(\d{8}|\d{4}-\d{2}-\d{2})$/, "");

/** A list as a lookup: by the whole id first, then by the id without its date (an undated alias wins). */
export function lookup(list: RawList) {
  const whole = new Map<string, RawList[number]>();
  const base = new Map<string, { entry: RawList[number]; dated: boolean }>();
  for (const e of list) {
    const k = `${e.vendor}|${normalise(e.id)}`;
    if (!whole.has(k)) whole.set(k, e);
    const b = `${e.vendor}|${undated(e.id)}`;
    const dated = undated(e.id) !== normalise(e.id);
    const had = base.get(b);
    if (!had || (had.dated && !dated)) base.set(b, { entry: e, dated });
  }
  return (vendor: AiVendor, model: string) =>
    whole.get(`${vendor}|${normalise(model)}`) ?? base.get(`${vendor}|${undated(model)}`)?.entry ?? null;
}

// ── Deciding ──

const round = (n: number) => Math.round(n * 10_000) / 10_000;
const toEur = (usd: number, usdPerEur: number) => round(usd / usdPerEur);
const close = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance * Math.max(a, b);

/** A list's dollar prices per million tokens in euros at the given rate, or null without an entry. */
export function inEuro(e: RawList[number] | null, usdPerEur: number): ListPrice | null {
  if (!e) return null;
  return {
    id: e.id,
    input: toEur(e.input, usdPerEur),
    output: toEur(e.output, usdPerEur),
    cacheRead: e.cacheRead === null ? null : toEur(e.cacheRead, usdPerEur),
    cacheWrite: e.cacheWrite === null ? null : toEur(e.cacheWrite, usdPerEur),
  };
}

/** A cache price that fits its input price: reading costs less than fresh input, writing at most twice as much. */
const plausibleCache = (p: ListPrice, input: number) => ({
  cacheRead: p.cacheRead !== null && p.cacheRead < input ? p.cacheRead : null,
  cacheWrite: p.cacheWrite !== null && p.cacheWrite >= input * 0.5 && p.cacheWrite <= input * 2 ? p.cacheWrite : null,
});

/** The list price both lists agree on (within the tolerance for input and output), or null. Cache prices where both give one that agrees, or one gives a plausible one. */
export function confidentPrice(
  a: ListPrice | null,
  b: ListPrice | null,
  tolerance: number,
): Omit<ListPrice, "id"> | null {
  if (!a || !b || !close(a.input, b.input, tolerance) || !close(a.output, b.output, tolerance)) return null;
  const input = round((a.input + b.input) / 2);
  const output = round((a.output + b.output) / 2);
  const ca = plausibleCache(a, input);
  const cb = plausibleCache(b, input);
  const one = (x: number | null, y: number | null) =>
    x !== null && y !== null ? (close(x, y, tolerance) ? round((x + y) / 2) : null) : (x ?? y);
  return { input, output, cacheRead: one(ca.cacheRead, cb.cacheRead), cacheWrite: one(ca.cacheWrite, cb.cacheWrite) };
}

/** A model's prices as they are, in euros per million tokens; null where none is set. */
export interface Current {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

/** Whether a model still has what the sync wrote last: then the sync may change it again. */
export const setBySync = (current: Current, applied: Current | null) =>
  !!applied &&
  current.input === applied.input &&
  current.output === applied.output &&
  // A cache price a person set since is theirs too (ADR 0421). Older
  // records without cache prices compare input and output only.
  ((applied as Partial<Current>).cacheRead === undefined || current.cacheRead === applied.cacheRead) &&
  ((applied as Partial<Current>).cacheWrite === undefined || current.cacheWrite === applied.cacheWrite);

const same = (a: number | null, b: number | null) =>
  a !== null && b !== null && Math.abs(a - b) <= 0.0001 + 0.005 * Math.max(a, b);

/** A price a person set: "below_list" when input or output is under half the list's, else "manual". */
const manualStatus = (current: Current, confident: Omit<ListPrice, "id">): PriceStatus => {
  const below =
    (current.input !== null && current.input < confident.input / 2) ||
    (current.output !== null && current.output < confident.output / 2);
  return below ? "below_list" : "manual";
};

/** Whether the list price would drop the current one by more than half or raise it by more than half. */
const tooFar = (current: Current, confident: Omit<ListPrice, "id">) => {
  const drop =
    (current.input !== null && confident.input < current.input / 2) ||
    (current.output !== null && confident.output < current.output / 2);
  const jump =
    (current.input !== null && confident.input > current.input * 1.5) ||
    (current.output !== null && confident.output > current.output * 1.5);
  return drop || jump;
};

/**
 * What to do with one model. `apply` is the price to write now; the status says what the AI page
 * shows. A drop of more than half is never automatic: it smells of a cache price taken for the
 * input price, in the list or before in the model. Nor a rise of more than half:
 * two lists changed alike would move costs and the models chosen unseen.
 */
export function decide(
  sources: Record<PriceSource, ListPrice | null>,
  current: Current,
  applied: Current | null,
  settings: { autoApply: boolean; tolerance: number },
): { status: PriceStatus; confident: Omit<ListPrice, "id"> | null; apply: Omit<ListPrice, "id"> | null } {
  const found = PRICE_SOURCES.filter((s) => sources[s]);
  if (!found.length) return { status: "not_found", confident: null, apply: null };
  const confident = confidentPrice(sources.openrouter, sources.litellm, settings.tolerance);
  if (!confident) return { status: found.length === 1 ? "single" : "differs", confident: null, apply: null };
  if (same(current.input, confident.input) && same(current.output, confident.output))
    return { status: setBySync(current, applied) ? "applied" : "matches", confident, apply: null };
  const empty = current.input === null && current.output === null;
  const mine = !empty && !setBySync(current, applied);
  if (mine) return { status: manualStatus(current, confident), confident, apply: null };
  const far = tooFar(current, confident);
  if (!settings.autoApply || far) return { status: "pending", confident, apply: null };
  return { status: "applied", confident, apply: confident };
}

// ── The run ──

async function fetchText(caller: Caller, url: string, accept: string): Promise<string> {
  const res = await outbound(caller, url, {
    headers: { accept, "user-agent": "academy-console-price-sync" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  // Counted in bytes while it comes, never read whole first.
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel().catch(ignoreCancelFailure);
        throw new Error(`${new URL(url).host} sent more than expected`);
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** What a run read: both lists (null where one failed), the rate and its day, and the errors. */
export interface PriceLists {
  openrouter: RawList | null;
  litellm: RawList | null;
  usdPerEur: number;
  rateDate: string;
  errors: string[];
  /** The vendors' models from LiteLLM's file (litellm.ts), or null when the file didn't come. */
  catalog: CatalogEntry[] | null;
}

/** Both lists and the rate; a list that fails is null (and named), the rate must come. */
export async function fetchLists(caller: Caller, urls: PriceUrls): Promise<PriceLists> {
  const errors: string[] = [];
  const { usdPerEur, date } = parseEcb(await fetchText(caller, urls.ecb, "application/xml"));
  let catalog: CatalogEntry[] | null = null;
  const read = async (name: PriceSource, parse: (b: unknown) => RawList, url: string) => {
    try {
      return parse(JSON.parse(await fetchText(caller, url, "application/json")));
    } catch (err) {
      errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
      return null;
    }
  };
  // The same download gives the website assistant's model lists (model-catalog.ts): one file, read once.
  const [openrouter, litellm] = await Promise.all([
    read("openrouter", parseOpenRouter, urls.openrouter),
    read(
      "litellm",
      (b) => {
        catalog = parseCatalog(b, usdPerEur);
        return parseLiteLlm(b);
      },
      urls.litellm,
    ),
  ]);
  return { openrouter, litellm, usdPerEur, rateDate: date, errors, catalog };
}

/** Whether agreed prices are applied by themselves, and how far the lists may differ. */
export interface SyncSettings {
  autoApply: boolean;
  tolerance: number;
}

interface ModelRow {
  id: string;
  connectionId: string;
  vendor: AiVendor;
  model: string;
  inputPrice: string | null;
  outputPrice: string | null;
  cacheReadPrice: string | null;
  cacheWritePrice: string | null;
}
const num = (v: string | null) => (v === null ? null : Number(v));
const currentOf = (m: ModelRow): Current => ({
  input: num(m.inputPrice),
  output: num(m.outputPrice),
  cacheRead: num(m.cacheReadPrice),
  cacheWrite: num(m.cacheWritePrice),
});

/** The sync's settings; automatic with a 5 % tolerance where none are kept. */
export async function syncSettings(admin: Sql): Promise<SyncSettings> {
  const [s] = await admin<
    { autoApply: boolean; tolerance: string }[]
  >`select auto_apply, tolerance from admin.ai_price_sync where id`;
  return { autoApply: s?.autoApply ?? false, tolerance: Number(s?.tolerance ?? 0.05) };
}

/**
 * Writes a list price to a platform model and keeps it as applied; the caller audits. Only while the
 * model still has the prices read before: one a person changed in between stays. False
 * when nothing was written.
 */
async function applyPrice(db: Db, m: ModelRow, price: Omit<ListPrice, "id">, by: string | null): Promise<boolean> {
  const written = await db.core`
    update platform.ai_models set input_price = ${price.input}, output_price = ${price.output},
      cache_read_price = coalesce(${price.cacheRead}::numeric, cache_read_price), cache_write_price = coalesce(${price.cacheWrite}::numeric, cache_write_price)
    where id = ${m.id} and tenant_id is null
      and input_price is not distinct from ${m.inputPrice}::numeric and output_price is not distinct from ${m.outputPrice}::numeric
      and cache_read_price is not distinct from ${m.cacheReadPrice}::numeric and cache_write_price is not distinct from ${m.cacheWritePrice}::numeric
    returning id`;
  if (!written.length) return false;
  const [now] = await db.core<
    { cacheReadPrice: string | null; cacheWritePrice: string | null }[]
  >`select cache_read_price, cache_write_price from platform.ai_models where id = ${m.id}`;
  const applied = {
    input: price.input,
    output: price.output,
    cacheRead: num(now?.cacheReadPrice ?? null),
    cacheWrite: num(now?.cacheWritePrice ?? null),
  };
  await db.admin`update admin.ai_model_prices set applied = ${db.admin.json(applied as never)}, applied_at = now(), applied_by = ${by}, status = 'applied' where model_id = ${m.id}`;
  return true;
}

/** Writes an entry to the console's log; a null staff id is the sync itself. */
export type Audit = (staffId: string | null, action: string, detail: Record<string, unknown>) => Promise<void>;

/** A run that could not claim the row: whether and since when another one is running. */
async function notClaimed(db: Db) {
  const [r] = await db.admin<{ startedAt: Date | null; running: boolean }[]>`
      select started_at, (started_at is not null and (finished_at is null or finished_at < started_at) and started_at >= now() - interval '30 minutes') as running
      from admin.ai_price_sync where id`;
  return {
    ran: false,
    ...(r?.running && r.startedAt ? { running: { since: r.startedAt.toISOString() } } : {}),
    counts: {},
    errors: [],
  };
}

/** What one run checks every model with: its settings, the lists and their lookups, the records and counts. */
interface SyncRun {
  db: Db;
  audit: Audit;
  settings: SyncSettings;
  lists: PriceLists;
  find: { openrouter: ReturnType<typeof lookup> | null; litellm: ReturnType<typeof lookup> | null };
  kept: Map<string, Current | null>;
  counts: Record<string, number>;
}

/** Checks one model against the lists: records the decision, applies a price where it may, and audits it. */
async function syncModel(run: SyncRun, m: ModelRow) {
  const { db, audit, settings, lists, find, kept, counts } = run;
  const sources = {
    openrouter: inEuro(find.openrouter?.(m.vendor, m.model) ?? null, lists.usdPerEur),
    litellm: inEuro(find.litellm?.(m.vendor, m.model) ?? null, lists.usdPerEur),
  };
  if (sources.openrouter || sources.litellm) counts.found!++;
  const current = currentOf(m);
  const applied = kept.get(m.id) ?? null;
  const d = decide(sources, current, applied, settings);
  counts[d.status] = (counts[d.status] ?? 0) + 1;
  await db.admin`
        insert into admin.ai_model_prices (model_id, connection_id, vendor, model, sources, confident, status, checked_at)
        values (${m.id}, ${m.connectionId}, ${m.vendor}, ${m.model}, ${db.admin.json(sources as never)}, ${d.confident ? db.admin.json(d.confident as never) : null}, ${d.status}, now())
        on conflict (model_id) do update set connection_id = excluded.connection_id, vendor = excluded.vendor, model = excluded.model, sources = excluded.sources,
          confident = excluded.confident, status = excluded.status, checked_at = excluded.checked_at`;
  if (d.apply && (await applyPrice(db, m, d.apply, null))) {
    await audit(null, "ai.price_synced", {
      id: m.id,
      target: `ai_model:${m.id}`,
      model: m.model,
      vendor: m.vendor,
      before: current,
      after: d.apply,
      rate: lists.usdPerEur,
      rateDate: lists.rateDate,
    });
  }
}

/**
 * One run over the platform's language models. Only one process runs at a time: a run claims the
 * row in one conditional update. The daily run gives way to any run started within the half hour;
 * a person's "Sync now" (`force`) only to one still running, which it never overlaps.
 * A run counts as running from its start until it
 * finished, for at most half an hour (a process that died gives the row back then).
 */
export async function syncPrices(
  db: Db,
  caller: Caller,
  urls: PriceUrls,
  audit: Audit,
  opts: { by?: string | null; force?: boolean } = {},
): Promise<{ ran: boolean; running?: { since: string }; counts: Record<string, number>; errors: string[] }> {
  const [claimed] = await db.admin<{ id: boolean }[]>`
    update admin.ai_price_sync set started_at = now()
    where id and (started_at is null or started_at < now() - interval '30 minutes'
      or (${opts.force ?? false}::boolean and finished_at is not null and finished_at >= started_at))
    returning id`;
  if (!claimed) return notClaimed(db);
  try {
    const settings = await syncSettings(db.admin);
    const lists = await fetchLists(caller, urls);
    // Neither list came: what each model's record says stays (open decisions too); only the run's error is new.
    if (!lists.openrouter && !lists.litellm)
      throw new Error(lists.errors.length ? lists.errors.join("; ") : "no price list could be read");
    const find = {
      openrouter: lists.openrouter ? lookup(lists.openrouter) : null,
      litellm: lists.litellm ? lookup(lists.litellm) : null,
    };
    const models = await db.core<ModelRow[]>`
      select m.id, m.connection_id, c.vendor, m.model, m.input_price, m.output_price, m.cache_read_price, m.cache_write_price
      from platform.ai_models m join platform.ai_connections c on c.id = m.connection_id
      where m.tenant_id is null and c.tenant_id is null and m.kind = 'chat'`;
    const kept = new Map(
      (
        await db.admin<
          { modelId: string; applied: Current | null }[]
        >`select model_id, applied from admin.ai_model_prices`
      ).map((r) => [r.modelId, r.applied]),
    );
    const counts: Record<string, number> = { models: models.length, found: 0 };
    const run: SyncRun = { db, audit, settings, lists, find, kept, counts };
    for (const m of models) await syncModel(run, m);
    counts.catalog = await storeCatalog(db.admin, lists.catalog);
    // Models no longer there leave the sync's records.
    await db.admin`delete from admin.ai_model_prices where not (model_id = any(${models.map((m) => m.id)}::uuid[]))`;
    await db.admin`
      update admin.ai_price_sync set finished_at = now(), error = ${lists.errors.length ? lists.errors.join("; ") : null}, usd_per_eur = ${lists.usdPerEur}, rate_date = ${lists.rateDate},
        counts = ${db.admin.json(counts as never)}
      where id`;
    return { ran: true, counts, errors: lists.errors };
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    await db.admin`update admin.ai_price_sync set finished_at = now(), error = ${message} where id`;
    throw err;
  }
}

/** A person takes a list price for a model: the agreed one, or one list's (their choice, seen on the page). */
export async function applyListPrice(
  db: Db,
  modelId: string,
  source: "confident" | PriceSource,
  by: string,
  audit: Audit,
): Promise<boolean> {
  const [row] = await db.admin<
    { sources: Record<PriceSource, ListPrice | null>; confident: Omit<ListPrice, "id"> | null }[]
  >`select sources, confident from admin.ai_model_prices where model_id = ${modelId}`;
  const price = row && (source === "confident" ? row.confident : row.sources[source]);
  if (!price) return false;
  const [m] = await db.core<ModelRow[]>`
    select m.id, m.connection_id, c.vendor, m.model, m.input_price, m.output_price, m.cache_read_price, m.cache_write_price
    from platform.ai_models m join platform.ai_connections c on c.id = m.connection_id where m.id = ${modelId} and m.tenant_id is null`;
  if (!m) return false;
  const p = { input: price.input, output: price.output, cacheRead: price.cacheRead, cacheWrite: price.cacheWrite };
  if (!(await applyPrice(db, m, p, by))) return false;
  await audit(by, "ai.price_applied", {
    id: m.id,
    target: `ai_model:${m.id}`,
    model: m.model,
    vendor: m.vendor,
    source,
    before: currentOf(m),
    after: p,
  });
  return true;
}

/** The AI page's view of the sync: its settings, the last run and each model's record. */
export interface PriceView {
  settings: SyncSettings;
  run: {
    startedAt: string | null;
    finishedAt: string | null;
    error: string | null;
    usdPerEur: number | null;
    rateDate: string | null;
    counts: Record<string, number>;
  };
  models: Record<
    string,
    {
      status: PriceStatus;
      sources: Record<PriceSource, ListPrice | null>;
      confident: Omit<ListPrice, "id"> | null;
      appliedAt: string | null;
      checkedAt: string;
    }
  >;
}

/** The sync's settings, last run and the models' records, as the AI page shows them. */
export async function priceView(admin: Sql): Promise<PriceView> {
  const [s] = await admin<
    {
      autoApply: boolean;
      tolerance: string;
      startedAt: Date | null;
      finishedAt: Date | null;
      error: string | null;
      usdPerEur: string | null;
      rateDate: Date | string | null;
      counts: Record<string, number>;
    }[]
  >`
    select auto_apply, tolerance, started_at, finished_at, error, usd_per_eur, rate_date, counts from admin.ai_price_sync where id`;
  const rows = await admin<
    {
      modelId: string;
      status: PriceStatus;
      sources: Record<PriceSource, ListPrice | null>;
      confident: Omit<ListPrice, "id"> | null;
      appliedAt: Date | null;
      checkedAt: Date;
    }[]
  >`
    select model_id, status, sources, confident, applied_at, checked_at from admin.ai_model_prices`;
  // zone: utc – the exchange rate's day is a date column, its calendar day as stored
  const day = (d: Date | string | null) =>
    d === null ? null : typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  return {
    settings: { autoApply: s?.autoApply ?? false, tolerance: Number(s?.tolerance ?? 0.05) },
    run: {
      startedAt: s?.startedAt?.toISOString() ?? null,
      finishedAt: s?.finishedAt?.toISOString() ?? null,
      error: s?.error ?? null,
      usdPerEur: s?.usdPerEur ? Number(s.usdPerEur) : null,
      rateDate: day(s?.rateDate ?? null),
      counts: s?.counts ?? {},
    },
    models: Object.fromEntries(
      rows.map((r) => [
        r.modelId,
        {
          status: r.status,
          sources: r.sources,
          confident: r.confident,
          appliedAt: r.appliedAt?.toISOString() ?? null,
          checkedAt: r.checkedAt.toISOString(),
        },
      ]),
    ),
  };
}

/** Where the daily run reports a failure, and how often it looks whether a run is due (every hour by default). */
export interface PriceSyncTimer {
  log: { error(obj: unknown, msg?: string): void };
  everyMs?: number;
}

/** The daily run: looked for every hour, run when the last one is a day old. Two processes do no harm: a run claims the row. */
export function startPriceSync(
  db: Db,
  caller: Caller,
  urls: PriceUrls,
  audit: Audit,
  { log, everyMs = 3_600_000 }: PriceSyncTimer,
): () => void {
  let running: Promise<unknown> | undefined;
  const tick = () => {
    running ??= (async () => {
      // A day after a run that went well; an hour after one that failed.
      const [due] = await db.admin<{ due: boolean }[]>`
        select coalesce(finished_at < now() - case when error is null then interval '23 hours' else interval '1 hour' end, true) as due from admin.ai_price_sync where id`;
      if (due?.due) await syncPrices(db, caller, urls, audit);
    })()
      .catch((err: unknown) => log.error({ err }, "AI price sync failed"))
      .finally(() => (running = undefined));
  };
  const first = setTimeout(tick, 60_000);
  const timer = setInterval(tick, everyMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
