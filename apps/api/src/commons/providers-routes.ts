/** The platform's knowledge providers (the portal's ADR 0232): their view, saving one, and their routes. */
import type { FastifyInstance } from "fastify";
import type { z } from "zod";
import { AuthError } from "../auth.js";
import { providerRows, type ProviderRow } from "../commons-providers.js";
import { sealSecret } from "../org-audit.js";
import { answer, ask, LINK_WAIT_MS, wait } from "../platform-jobs.js";
import type { CommonsContext } from "./context.js";
import { Id, SaveProvider, TestProvider } from "./requests.js";

// ── The platform's knowledge providers (the portal's ADR 0232): read by the portal for every search ──

const providerView = (r: ProviderRow) => ({
  id: r.id,
  name: r.name,
  protocol: r.protocol,
  endpoint: r.endpoint,
  authHeader: r.authHeader,
  hasSecret: r.hasSecret,
  rest: r.protocol === "rest" ? r.config : null,
  mcp: r.protocol === "mcp" ? r.config : null,
  rights: r.rights,
  duties: r.duties,
  cautions: r.cautions,
  termsUrl: r.termsUrl,
  contract: r.contract,
  trust: r.trust,
  languages: r.languages,
  enabled: r.enabled,
  costPerCall: Number(r.costPerCall),
  monthlyEur: r.monthlyEur === null ? null : Number(r.monthlyEur),
  calls: r.calls,
  spentEur: Number(r.spentEur),
  updatedAt: r.updatedAt.toISOString(),
});

/** Reading and saving the platform's providers. */
function providerStore(ctx: CommonsContext) {
  const { sql, key } = ctx;
  const providers = (id?: string) => providerRows(sql, id);

  /** As the portal's KnowledgeProviders.save in the platform's scope: the key sealed with the console's key, as base64. */
  async function saveProvider(id: string | null, body: z.infer<typeof SaveProvider>) {
    const settings = body.protocol === "rest" ? body.rest! : body.mcp!;
    const secret =
      body.secret === undefined ? undefined : body.secret ? sealSecret(key(), body.secret).toString("base64") : null;
    const values = sql`
      name = ${body.name}, protocol = ${body.protocol}, endpoint = ${body.endpoint}, auth_header = ${body.authHeader ?? null}, config = ${sql.json(settings as never)},
      rights = ${body.rights}, duties = ${body.duties}, cautions = ${body.cautions ?? null}, terms_url = ${body.termsUrl ?? null}, contract = ${body.contract ?? null},
      trust = ${body.trust}, languages = ${body.languages}, enabled = ${body.enabled}, cost_per_call = ${body.costPerCall}, monthly_eur = ${body.monthlyEur ?? null}`;
    if (id) {
      const [r] = await sql<{ id: string }[]>`
        update platform.knowledge_providers set ${values}, ${secret === undefined ? sql`updated_at = now()` : sql`secret = ${secret}, updated_at = now()`}
        where id = ${id} and tenant_id is null returning id`;
      if (!r) throw new AuthError(404, "not_found", "no such knowledge provider");
      return providerView((await providers(r.id))[0]!);
    }
    const [r] = await sql<{ id: string }[]>`
      insert into platform.knowledge_providers (tenant_id, name, protocol, endpoint, auth_header, config, rights, duties, cautions, terms_url, contract, trust, languages, enabled, cost_per_call, monthly_eur, secret, created_by)
      values (null, ${body.name}, ${body.protocol}, ${body.endpoint}, ${body.authHeader ?? null}, ${sql.json(settings as never)}, ${body.rights}, ${body.duties}, ${body.cautions ?? null},
        ${body.termsUrl ?? null}, ${body.contract ?? null}, ${body.trust}, ${body.languages}, ${body.enabled}, ${body.costPerCall}, ${body.monthlyEur ?? null}, ${secret ?? null}, null)
      returning id`;
    return providerView((await providers(r!.id))[0]!);
  }
  return { providers, saveProvider };
}

/** The providers listed, added, changed, tested and removed. */
export function registerProviders(app: FastifyInstance, ctx: CommonsContext) {
  const { sql, auth, read, write } = ctx;
  const { providers, saveProvider } = providerStore(ctx);

  app.get("/api/commons/providers", read, async () => ({ providers: (await providers()).map(providerView) }));

  app.post("/api/commons/providers", write, async (req, reply) => {
    const body = SaveProvider.parse(req.body);
    const provider = await saveProvider(null, body);
    await auth.audit(
      req.staff!.id,
      "commons_provider_added",
      { id: provider.id, name: provider.name, endpoint: provider.endpoint, enabled: provider.enabled },
      req.ip,
    );
    return reply.code(201).send({ provider });
  });

  app.put<{ Params: { id: string } }>("/api/commons/providers/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const body = SaveProvider.parse(req.body);
    const provider = await saveProvider(id, body);
    await auth.audit(
      req.staff!.id,
      "commons_provider_changed",
      {
        id,
        name: provider.name,
        endpoint: provider.endpoint,
        enabled: provider.enabled,
        key: body.secret === undefined ? "kept" : body.secret ? "set" : "removed",
      },
      req.ip,
    );
    return { provider };
  });

  /** A test search through a provider, done by the portal through its guarded fetch; nothing of it is kept. */
  app.post<{ Params: { id: string } }>("/api/commons/providers/:id/test", write, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const { query } = TestProvider.parse(req.body);
    const [p] = await sql`select 1 from platform.knowledge_providers where id = ${id} and tenant_id is null`;
    if (!p) throw new AuthError(404, "not_found", "no such knowledge provider");
    const job = await ask(sql, "knowledge_provider_test", { providerId: id, query }, req.staff!);
    await auth.audit(req.staff!.id, "commons_provider_tested", { id, job }, req.ip);
    const out = answer(await wait(sql, job, LINK_WAIT_MS));
    return reply.code(out.status).send(out.body);
  });

  app.delete<{ Params: { id: string } }>("/api/commons/providers/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const gone = await sql`delete from platform.knowledge_providers where id = ${id} and tenant_id is null`;
    if (!gone.count) throw new AuthError(404, "not_found", "no such knowledge provider");
    await auth.audit(req.staff!.id, "commons_provider_removed", { id }, req.ip);
    return { removed: true };
  });
}
