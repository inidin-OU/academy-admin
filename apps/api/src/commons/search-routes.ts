/** The overview of the knowledge base and its web search accounts with their keys (the portal's ADR 0123). */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { openSecret, sealSecret } from "../org-audit.js";
import {
  keyHint,
  SEARCH_DEFAULT_PRICES,
  SEARCH_NAMES,
  searchConnections,
  searchThrough,
  searchView,
  type SearchVendor,
} from "../web-search.js";
import type { CommonsContext } from "./context.js";
import { CreateSearch, Id, OrderSearch, TrySearch, UpdateSearch } from "./requests.js";

/** The overview and the search accounts added, ordered and tried. */
export function registerSearch(app: FastifyInstance, ctx: CommonsContext) {
  const { sql, auth, read, write, config, key, failure, check, search } = ctx;

  // ── The overview: the register's counts and the search accounts ──

  app.get("/api/commons", read, async () => {
    const [counts] = await sql<{ sources: number; courses: number; statements: number; review: number }[]>`
      select (select count(*)::int from kit_sources where tenant_id is null and status in ('ok', 'changed')) as sources,
        (select count(distinct topic_key)::int from kit_catalog where tenant_id is null) as courses,
        (select count(*)::int from kit_catalog_basis b join kit_catalog c on c.id = b.entry_id where c.tenant_id is null) as statements,
        (select count(*)::int from kit_catalog_basis b join kit_catalog c on c.id = b.entry_id where c.tenant_id is null and b.status = 'review') as review`;
    return { overview: { ...counts!, search: await searchView(sql) } };
  });

  // ── Web search accounts (the portal's ADR 0123): read again by the portal for every search ──

  app.post("/api/search/connections", write, async (req, reply) => {
    const body = CreateSearch.parse(req.body);
    const master = key();
    await check(body.vendor, body.apiKey);
    const [row] = await sql<{ id: string }[]>`
      insert into search_connections (tenant_id, vendor, name, api_key, key_hint, position, price_per_1000, monthly_budget_eur, checked_at, updated_by)
      values (null, ${body.vendor}, ${body.name ?? SEARCH_NAMES[body.vendor]}, ${sealSecret(master, body.apiKey).toString("base64")}, ${keyHint(body.apiKey)},
        (select coalesce(max(position) + 1, 0)::int from search_connections where tenant_id is null),
        ${body.pricePer1000 === undefined ? SEARCH_DEFAULT_PRICES[body.vendor] : body.pricePer1000}, ${body.monthlyBudget ?? null}, now(), null)
      returning id`;
    await auth.audit(req.staff!.id, "search_connection_added", { id: row!.id, vendor: body.vendor }, req.ip);
    return reply.code(201).send({ id: row!.id, ...(await search()) });
  });

  // Before /connections/:id, so "order" and "try" aren't taken for anything else.
  /** The accounts in their new order (all of them): the first answers, the next steps in. */
  app.put("/api/search/order", write, async (req) => {
    const { ids } = OrderSearch.parse(req.body);
    const known = (await sql<{ id: string }[]>`select id from search_connections where tenant_id is null`).map(
      (r) => r.id,
    );
    if (ids.length !== known.length || !known.every((k) => ids.includes(k)))
      throw new AuthError(400, "validation_failed", "ids: give every search account once");
    await sql.begin(async (tx) => {
      for (const [position, id] of ids.entries())
        await tx`update search_connections set position = ${position}, updated_at = now() where id = ${id}`;
    });
    await auth.audit(req.staff!.id, "search_order_changed", { ids }, req.ip);
    return search();
  });

  /** One real query through the accounts in their order, to see what the search finds; it counts and costs like any. */
  app.post("/api/search/try", write, async (req) => {
    const { q } = TrySearch.parse(req.body);
    if (!(await searchConnections(sql)).length)
      throw new AuthError(409, "search_not_configured", "add a search account first");
    const master = key();
    try {
      const found = await searchThrough(sql, master, config.search, q, { count: 10, enough: 1 });
      return { hits: found.hits, vendor: found.vendor };
    } catch (err) {
      throw failure(err);
    }
  });
}

/** One search account changed, removed or checked again. */
export function registerSearchAccount(app: FastifyInstance, ctx: CommonsContext) {
  const { sql, auth, write, key, check, search } = ctx;

  async function connection(id: string) {
    const [c] = await sql<{ id: string; vendor: SearchVendor; apiKey: string; name: string }[]>`
      select id, vendor, api_key, name from search_connections where id = ${id} and tenant_id is null`;
    if (!c) throw new AuthError(404, "not_found", "no such search account");
    return c;
  }

  app.patch<{ Params: { id: string } }>("/api/search/connections/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const body = UpdateSearch.parse(req.body);
    const c = await connection(id);
    const sealed = body.apiKey ? sealSecret(key(), body.apiKey).toString("base64") : null;
    if (body.apiKey) await check(c.vendor, body.apiKey);
    await sql`
      update search_connections set
        name = ${body.name ?? c.name},
        api_key = ${sealed ?? c.apiKey},
        key_hint = case when ${Boolean(body.apiKey)}::boolean then ${body.apiKey ? keyHint(body.apiKey) : null} else key_hint end,
        price_per_1000 = case when ${body.pricePer1000 !== undefined}::boolean then ${body.pricePer1000 ?? null}::numeric else price_per_1000 end,
        monthly_budget_eur = case when ${body.monthlyBudget !== undefined}::boolean then ${body.monthlyBudget ?? null}::numeric else monthly_budget_eur end,
        checked_at = case when ${Boolean(body.apiKey)}::boolean then now() else checked_at end,
        check_error = case when ${Boolean(body.apiKey)}::boolean then null else check_error end,
        updated_by = null, updated_at = now()
      where id = ${id}`;
    const changed = Object.keys(body)
      .filter((k) => k !== "apiKey")
      .concat(body.apiKey ? ["key"] : []);
    await auth.audit(req.staff!.id, "search_connection_changed", { id, changed }, req.ip);
    return search();
  });

  app.delete<{ Params: { id: string } }>("/api/search/connections/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    await connection(id);
    await sql`delete from search_connections where id = ${id}`;
    await auth.audit(req.staff!.id, "search_connection_removed", { id }, req.ip);
    return search();
  });

  /** The stored key checked again with one query; the result is kept on the account. */
  app.post<{ Params: { id: string } }>("/api/search/connections/:id/check", write, async (req) => {
    const { id } = Id.parse(req.params);
    const c = await connection(id);
    const master = key();
    let error: string | null = null;
    try {
      await check(c.vendor, openSecret(master, Buffer.from(c.apiKey, "base64")));
    } catch (err) {
      error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    }
    await sql`update search_connections set checked_at = now(), check_error = ${error} where id = ${id}`;
    return search();
  });
}
