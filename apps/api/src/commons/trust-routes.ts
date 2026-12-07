/** The trusted sites (the portal's ADR 0125): the platform's own and the built-in list, and ranking one. */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import {
  KNOWN,
  kindOf,
  onHosts,
  trustOf,
  type Known,
  type SourceKind,
  type SourceLicense,
  type SourceTrust,
  type TopicDomain,
} from "../commons-catalog.js";
import type { CommonsContext } from "./context.js";
import { SaveTrust, TrustHost } from "./requests.js";

// ── Trusted sites (the portal's ADR 0125): read by the portal's nodes up to a minute later ──

/** Reading the trusted sites and classifying the register's sources by them again. */
function trustTools(ctx: CommonsContext) {
  const { sql } = ctx;

  async function ownSites() {
    return sql<
      {
        host: string;
        trust: SourceTrust;
        license: SourceLicense | null;
        groupName: string | null;
        note: string | null;
        fields: TopicDomain[] | null;
        kind: SourceKind | null;
        refreshDays: number | null;
      }[]
    >`
      select host, trust, license, group_name, note, fields, kind, refresh_days from commons_trust_list order by host`;
  }
  /** The own entries as the portal's refreshTrust() makes them for its classification. */
  const asKnown = (rows: Awaited<ReturnType<typeof ownSites>>): Known[] =>
    rows.map((r) => ({
      host: r.host,
      trust: r.trust,
      ...(r.license ? { license: r.license } : {}),
      ...(r.groupName ? { group: r.groupName } : {}),
      ...(r.fields?.length ? { fields: r.fields } : {}),
      ...(r.kind ? { kind: r.kind } : {}),
      ...(r.refreshDays ? { refreshDays: r.refreshDays } : {}),
    }));
  const address = (host: string) => `https://${host.replace(/^\./, "www.")}/`;

  async function sites() {
    const own = await ownSites();
    const list = asKnown(own);
    return [
      ...own.map((o) => ({
        host: o.host,
        trust: o.trust,
        license: o.license,
        group: o.groupName,
        note: o.note,
        fields: o.fields?.length ? o.fields : null,
        builtIn: false,
        kind: o.kind ?? kindOf(list, address(o.host)),
        refreshDays: o.refreshDays ?? null,
      })),
      ...KNOWN.filter((k) => !own.some((o) => o.host === k.host)).map((k) => ({
        host: k.host,
        trust: k.trust,
        license: k.license ?? null,
        group: k.group ?? null,
        note: null,
        fields: k.fields ?? null,
        builtIn: true,
        kind: k.kind ?? kindOf(list, address(k.host)),
        refreshDays: k.refreshDays ?? null,
      })),
    ];
  }

  /**
   * The register's sources on these hosts ranked again by the trusted sites, as the portal's
   * reclassify(): their trust as its classify() gives it; their licence stays as checked.
   */
  async function reclassify(hosts: string[]) {
    const list = asKnown(await ownSites());
    const rows = await sql<{ id: string; url: string; trust: string }[]>`select id, url, trust from kit_sources`;
    for (const r of rows.filter((r) => onHosts(r.url, hosts))) {
      const trust = trustOf(list, r.url);
      if (trust !== r.trust) await sql`update kit_sources set trust = ${trust} where id = ${r.id}`;
    }
  }
  return { sites, reclassify };
}

/** The sites listed, one ranked by the platform, and one removed. */
export function registerTrust(app: FastifyInstance, ctx: CommonsContext) {
  const { sql, auth, read, write } = ctx;
  const { sites, reclassify } = trustTools(ctx);

  app.get("/api/commons/trust", read, async () => ({ sites: await sites() }));

  /** A site ranked by the platform (before the built-in list); its sources are classified again. */
  app.post("/api/commons/trust", write, async (req) => {
    const body = SaveTrust.parse(req.body);
    await sql`
      insert into commons_trust_list (host, trust, license, group_name, note, fields, kind, refresh_days, created_by)
      values (${body.host}, ${body.trust}, ${body.license ?? null}, ${body.group ?? null}, ${body.note ?? null}, ${body.fields?.length ? body.fields : null},
        ${body.kind ?? null}, ${body.refreshDays ?? null}, null)
      on conflict (host) do update set trust = excluded.trust, license = excluded.license, group_name = excluded.group_name, note = excluded.note, fields = excluded.fields,
        kind = excluded.kind, refresh_days = excluded.refresh_days`;
    await reclassify([body.host]);
    await auth.audit(
      req.staff!.id,
      "commons_trust_saved",
      { host: body.host, trust: body.trust, license: body.license ?? null },
      req.ip,
    );
    return { sites: await sites() };
  });

  app.delete("/api/commons/trust", write, async (req) => {
    const { host } = TrustHost.parse(req.query);
    const [hit] = await sql`delete from commons_trust_list where host = ${host} returning 1`;
    if (!hit) throw new AuthError(404, "not_found", "no such trusted site");
    await reclassify([host]);
    await auth.audit(req.staff!.id, "commons_trust_removed", { host }, req.ip);
    return { sites: await sites() };
  });
}
