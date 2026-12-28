/** The console's routes for the platform's proxies: their list, order and areas, and a check read through one. */
import type { FastifyInstance } from "fastify";
import { fetch, ProxyAgent } from "undici";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { inOperationPeriod } from "./time/operation.js";
import { guard } from "./guard.js";
import { openSecret, sealSecret } from "./org-audit.js";
import { debugIgnored } from "./ignored.js";

/** Where the portal may read through a proxy after a block (its contracts' proxyAreas). */
const AREAS = ["commons", "materials", "previews"] as const;
type ProxyArea = (typeof AREAS)[number];

/** http(s)://user:password@host:port, as the provider gives it. */
const Address = z
  .string()
  .trim()
  .max(500)
  .refine((s) => /^https?:\/\/[^\s/]+(:\d+)?\/?$/.test(s), "an http(s) proxy address: http://user:password@host:port");
const Name = z.string().trim().min(1).max(80);
const Requests = z.number().int().min(1).max(1_000_000);
const AddProxy = z.object({
  name: Name,
  url: Address,
  enabled: z.boolean().default(true),
  monthlyRequests: Requests.default(2000),
});
/** A proxy's changed fields; without an address it keeps its own. */
export const ChangeProxy = z.object({
  name: Name,
  url: Address.optional(),
  enabled: z.boolean(),
  monthlyRequests: Requests,
});
/** The proxies in the order to try them in. */
export const Order = z.object({ ids: z.array(z.uuid()).max(20) });
/** The areas that read through a proxy after a block. */
export const Areas = z.object({
  areas: z
    .array(z.enum(AREAS))
    .max(AREAS.length)
    .transform((a) => AREAS.filter((x) => a.includes(x))),
});
const Id = z.object({ id: z.uuid() });

const CHECK_URL = "https://www.wikipedia.org/robots.txt";
const CHECK_TIMEOUT_MS = 20_000;
const CHECK_MAX_BYTES = 512 * 1024;

const hostOf = (url: URL) => `${url.hostname}:${url.port || (url.protocol === "https:" ? 443 : 80)}`;

/**
 * The platform's proxies for sites that block the server's address (the portal's ADR 0169, 0207):
 * several, tried in order, each with its own monthly number of requests, and the areas that use them
 * after a block. Addresses with their sign-in are sealed with the console's own key (portal ADR 0442) and never shown
 * again (their host and port are). The portal keeps the list for up to a minute before it reads it again.
 */
export function proxyRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = proxyContext(db, config);
  registerProxyList(app, ctx);
  registerProxyEntry(app, ctx);
}

/** What the routes share: the database, the log, the console's sealing key and the page's view. */
function proxyContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const key = () => {
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal the address (CONSOLE_KMS_KEY)");
    return config.consoleKey;
  };

  async function view() {
    const entries = await sql<
      { id: string; name: string; enabled: boolean; proxyHost: string; monthlyRequests: number }[]
    >`
      select id, name, enabled, proxy_host, monthly_requests from platform_proxies order by position, updated_at`;
    // This month's requests: the platform's month (the portal's ADR 0535, stage 1), as the portal counts the cap.
    const used = new Map(
      (
        await sql<{ proxyId: string; n: number }[]>`
      select proxy_id, count(*)::int as n from platform_proxy_uses where ${inOperationPeriod(sql, "at", "month")} and proxy_id is not null group by proxy_id`
      ).map((r) => [r.proxyId, r.n]),
    );
    const [s] = await sql<{ areas: ProxyArea[] }[]>`select areas from platform_proxy_settings`;
    const recent = await sql<
      { at: Date; area: ProxyArea; proxy: string | null; host: string; url: string; reason: string; outcome: string }[]
    >`
      select u.at, u.area, p.name as proxy, u.host, u.url, u.reason, u.outcome
      from platform_proxy_uses u left join platform_proxies p on p.id = u.proxy_id order by u.at desc limit 30`;
    return {
      proxies: {
        proxies: entries.map((e) => ({
          id: e.id,
          name: e.name,
          enabled: e.enabled,
          host: e.proxyHost,
          monthlyRequests: e.monthlyRequests,
          usedThisMonth: used.get(e.id) ?? 0,
        })),
        areas: s?.areas ?? ["commons"],
        recent: recent.map((r) => ({ ...r, at: r.at.toISOString() })),
      },
    };
  }

  return { sql, auth, key, view };
}

type ProxyContext = ReturnType<typeof proxyContext>;

/** The list: reading it, adding a proxy, the order to try them in, and the areas that use them. */
function registerProxyList(app: FastifyInstance, ctx: ProxyContext) {
  const { sql, auth, key, view } = ctx;
  app.get("/api/proxies", { preHandler: guard("proxies", "read") }, view);

  app.post("/api/proxies", { preHandler: guard("proxies", "write") }, async (req, reply) => {
    const body = AddProxy.parse(req.body);
    const url = new URL(body.url);
    const [row] = await sql<{ id: string }[]>`
      insert into platform_proxies (name, enabled, proxy_url, proxy_host, monthly_requests, position, updated_by)
      values (${body.name}, ${body.enabled}, ${sealSecret(key(), url.toString())}, ${hostOf(url)}, ${body.monthlyRequests},
        (select coalesce(max(position), 0) + 1 from platform_proxies), null)
      returning id`;
    await auth.audit(
      req.staff!.id,
      "proxy_added",
      { id: row!.id, name: body.name, host: url.host, enabled: body.enabled, monthlyRequests: body.monthlyRequests },
      req.ip,
    );
    return reply.code(201).send(await view());
  });

  // Before /:id, so "order" and "areas" aren't taken for an id.
  app.put("/api/proxies/order", { preHandler: guard("proxies", "write") }, async (req) => {
    const { ids } = Order.parse(req.body);
    // The order to try them in; proxies the list leaves out keep their place after the named ones.
    await sql.begin(async (tx) => {
      for (const [i, id] of ids.entries()) await tx`update platform_proxies set position = ${i + 1} where id = ${id}`;
      await tx`update platform_proxies set position = position + ${ids.length + 1} where not (id = any(${ids}::uuid[]))`;
    });
    await auth.audit(req.staff!.id, "proxy_ordered", { ids }, req.ip);
    return view();
  });

  app.put("/api/proxies/areas", { preHandler: guard("proxies", "write") }, async (req) => {
    const { areas } = Areas.parse(req.body);
    await sql`insert into platform_proxy_settings (id, areas, updated_by) values (true, ${areas}, null)
      on conflict (id) do update set areas = excluded.areas, updated_by = null, updated_at = now()`;
    await auth.audit(req.staff!.id, "proxy_areas", { areas }, req.ip);
    return view();
  });
}

/** One proxy: changing it, removing it, and a check read through it. */
function registerProxyEntry(app: FastifyInstance, ctx: ProxyContext) {
  const { sql, auth, key, view } = ctx;
  app.put<{ Params: { id: string } }>("/api/proxies/:id", { preHandler: guard("proxies", "write") }, async (req) => {
    const { id } = Id.parse(req.params);
    const body = ChangeProxy.parse(req.body);
    const url = body.url ? new URL(body.url) : null;
    const rows = await sql`
      update platform_proxies set name = ${body.name}, enabled = ${body.enabled}, monthly_requests = ${body.monthlyRequests}, updated_by = null, updated_at = now()
        ${url ? sql`, proxy_url = ${sealSecret(key(), url.toString())}, proxy_host = ${hostOf(url)}` : sql``}
      where id = ${id}`;
    if (!rows.count) throw new AuthError(404, "not_found", "no such proxy");
    await auth.audit(
      req.staff!.id,
      "proxy_changed",
      {
        id,
        name: body.name,
        address: url ? "replaced" : "kept",
        enabled: body.enabled,
        monthlyRequests: body.monthlyRequests,
      },
      req.ip,
    );
    return view();
  });

  app.delete<{ Params: { id: string } }>("/api/proxies/:id", { preHandler: guard("proxies", "write") }, async (req) => {
    const { id } = Id.parse(req.params);
    const rows = await sql`delete from platform_proxies where id = ${id}`;
    if (!rows.count) throw new AuthError(404, "not_found", "no such proxy");
    await auth.audit(req.staff!.id, "proxy_removed", { id }, req.ip);
    return view();
  });

  /** One read through this proxy (a small robots.txt), to see that the address and sign-in work. It counts as a use. */
  app.post<{ Params: { id: string } }>(
    "/api/proxies/:id/check",
    { preHandler: guard("proxies", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const [row] = await sql<{ proxyUrl: Buffer }[]>`select proxy_url from platform_proxies where id = ${id}`;
      if (!row) throw new AuthError(404, "not_found", "no such proxy");
      const via = new URL(openSecret(key(), row.proxyUrl));
      const { ok, detail } = await readThrough(via, CHECK_URL);
      await sql`insert into platform_proxy_uses (host, url, reason, outcome, proxy_id, area)
      values (${new URL(CHECK_URL).hostname}, ${CHECK_URL}, 'check', ${detail.slice(0, 300)}, ${id}, 'commons')`;
      await auth.audit(req.staff!.id, "proxy_checked", { id, ok, detail: detail.slice(0, 200) }, req.ip);
      return { ok, detail };
    },
  );
}

/** A GET through the proxy: the status, or why it failed (never the proxy's sign-in). */
async function readThrough(via: URL, target: string): Promise<{ ok: boolean; detail: string }> {
  const agent = new ProxyAgent(via.toString());
  try {
    const res = await fetch(target, {
      dispatcher: agent,
      redirect: "manual",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      headers: { accept: "text/plain", "user-agent": "AcademyAdmin/1.0 (proxy check)" },
    });
    let read = 0;
    if (res.body)
      for await (const chunk of res.body) {
        read += (chunk as Uint8Array).byteLength;
        if (read > CHECK_MAX_BYTES) break;
      }
    return { ok: res.status === 200, detail: String(res.status) };
  } catch (err) {
    // The deepest cause says what happened (fetch's own is only "fetch failed").
    let e = err as { message?: unknown; cause?: unknown };
    while (e.cause && typeof e.cause === "object") e = e.cause as typeof e;
    let why = String(e.message || "failed").slice(0, 300);
    // An error may quote the proxy's address; its sign-in is cut out.
    for (const part of [via.username, via.password, decodeURIComponent(via.username), decodeURIComponent(via.password)])
      if (part) why = why.split(part).join("…");
    return { ok: false, detail: why };
  } finally {
    await agent
      .destroy()
      .catch(debugIgnored("proxies.agent-close", "a test's connections that fail to close are dropped anyway"));
  }
}
