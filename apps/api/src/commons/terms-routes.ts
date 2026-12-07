/** The glossary per field and language (the portal's ADR 0163): its terms listed, set by the team, removed. */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import type { CommonsContext } from "./context.js";
import { Id, SaveTerm, TermsQuery } from "./requests.js";

/** The glossary's routes. */
export function registerTerms(app: FastifyInstance, ctx: CommonsContext) {
  const { sql, auth, read, write } = ctx;

  // ── The glossary per field and language (the portal's ADR 0163) ──

  app.get("/api/commons/terms", read, async (req) => {
    const q = TermsQuery.parse(req.query);
    const rows = await sql<
      {
        id: string;
        domain: string;
        language: string;
        term: string;
        rendering: string;
        kind: string;
        fixed: boolean;
        updatedAt: Date;
      }[]
    >`
      select id, domain, language, term, rendering, kind, fixed, updated_at from commons_terms
      where (${q.domain ?? null}::text is null or domain = ${q.domain ?? null}) and (${q.language ?? null}::text is null or language = ${q.language ?? null})
      order by domain, language, lower(term) limit 500`;
    return { terms: rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })) };
  });

  /** A term set by the team: later runs keep it as it is. */
  app.put<{ Params: { id: string } }>("/api/commons/terms/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const body = SaveTerm.parse(req.body);
    const [hit] =
      await sql`update commons_terms set rendering = ${body.rendering}, kind = ${body.kind}, fixed = true, updated_at = now() where id = ${id} returning 1`;
    if (!hit) throw new AuthError(404, "not_found", "no such term");
    await auth.audit(req.staff!.id, "commons_term_saved", { id, kind: body.kind }, req.ip);
    return { saved: true };
  });

  app.delete<{ Params: { id: string } }>("/api/commons/terms/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const [hit] = await sql`delete from commons_terms where id = ${id} returning 1`;
    if (!hit) throw new AuthError(404, "not_found", "no such term");
    await auth.audit(req.staff!.id, "commons_term_removed", { id }, req.ip);
    return { removed: true };
  });
}
