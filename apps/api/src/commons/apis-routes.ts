/** The knowledge sources by API (the portal's ADR 0168): the catalogue with the platform's settings for each. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError } from "../auth.js";
import {
  KNOWLEDGE_APIS,
  knowledgeApiKinds,
  type KnowledgeApiKind,
  type SourceTrust,
  type TopicDomain,
} from "../commons-catalog.js";
import { sealSecret } from "../org-audit.js";
import type { CommonsContext } from "./context.js";
import { SaveApi } from "./requests.js";

/** The sources listed, and one switched on or off with its settings. */
export function registerApis(app: FastifyInstance, ctx: CommonsContext) {
  const { sql, auth, read, write, key } = ctx;

  // ── Knowledge sources by API (the portal's ADR 0168): read by the portal's nodes up to a minute later ──

  async function apis() {
    const rows = await sql<
      {
        kind: KnowledgeApiKind;
        enabled: boolean;
        hasKey: boolean;
        contact: string | null;
        settings: { languages?: string[]; fields?: TopicDomain[] | null; trust?: SourceTrust; perMinute?: number };
      }[]
    >`
      select kind, enabled, api_key is not null as has_key, contact, settings from commons_api_sources`;
    return KNOWLEDGE_APIS.map((e) => {
      const r = rows.find((x) => x.kind === e.kind);
      return {
        kind: e.kind,
        name: e.name,
        status: e.status,
        url: e.url,
        needsKey: e.needsKey,
        needsContact: e.needsContact,
        conditions: e.conditions,
        enabled: e.status === "available" && Boolean(r?.enabled),
        hasKey: Boolean(r?.hasKey),
        contact: r?.contact ?? null,
        languages: r?.settings.languages ?? e.languages,
        fields: r?.settings.fields ?? e.fields,
        trust: r?.settings.trust ?? e.trust,
        perMinute: r?.settings.perMinute ?? e.perMinute,
      };
    });
  }

  app.get("/api/commons/apis", read, async () => ({ apis: await apis() }));

  /** A source switched on or off with its key, contact, languages, fields, trust and rate; only connected sources switch on. */
  app.put<{ Params: { kind: string } }>("/api/commons/apis/:kind", write, async (req) => {
    const { kind } = z.object({ kind: z.enum(knowledgeApiKinds) }).parse(req.params);
    const body = SaveApi.parse(req.body);
    const entry = KNOWLEDGE_APIS.find((e) => e.kind === kind)!;
    if (body.enabled && entry.status !== "available")
      throw new AuthError(
        409,
        "source_not_available",
        entry.status === "blocked"
          ? "this source can't be used without what its conditions say"
          : "this source isn't connected yet",
      );
    if (
      body.enabled &&
      entry.needsKey === "required" &&
      !body.apiKey &&
      !(await apis()).find((a) => a.kind === kind)?.hasKey
    )
      throw new AuthError(400, "validation_failed", "apiKey: this source needs a key");
    const settings = { languages: body.languages, fields: body.fields, trust: body.trust, perMinute: body.perMinute };
    // As the portal's KnowledgeApis.save: the key sealed as bytes; left out, the stored one stays.
    const sealed =
      body.apiKey === undefined
        ? undefined
        : body.apiKey === null || body.apiKey === ""
          ? null
          : sealSecret(key(), body.apiKey);
    await sql`
      insert into commons_api_sources (kind, enabled, api_key, contact, settings, updated_by)
      values (${kind}, ${entry.status === "available" && body.enabled}, ${sealed ?? null}, ${body.contact ?? null}, ${sql.json(settings as never)}, null)
      on conflict (kind) do update set enabled = excluded.enabled, contact = excluded.contact, settings = excluded.settings, updated_by = null, updated_at = now()
        ${sealed === undefined ? sql`` : sql`, api_key = excluded.api_key`}`;
    await auth.audit(
      req.staff!.id,
      "commons_api_saved",
      { kind, enabled: body.enabled, key: body.apiKey === undefined ? "kept" : body.apiKey ? "set" : "removed" },
      req.ip,
    );
    return { apis: await apis() };
  });
}
