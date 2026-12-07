/**
 * Pro's settings and cancellations (the portal's /v1/operator/premium, its ADR 0089 and 0092): Pro's
 * price and terms, and the cancellations and withdrawals that came in for any contract.
 */
import type { FastifyInstance } from "fastify";
import { AuthError } from "../auth.js";
import { platformStripeRow, platformStripeWebhook } from "../finance.js";
import { type BillingContext, iso } from "./context.js";
import { Id, SavePremiumSettings } from "./schemas.js";

/** Registers the routes of Pro's settings and of the cancellations, in the order the console has them. */
export function premiumRoutes(app: FastifyInstance, c: BillingContext) {
  const { sql, auth, read, write, config } = c;

  const premiumView = async () => {
    const [s] = await sql<
      {
        monthCents: number;
        yearCents: number | null;
        currency: string;
        trialDays: number;
        termsUrl: string | null;
        updatedAt: Date;
      }[]
    >`
      select month_cents, year_cents, currency, trial_days, terms_url, updated_at from premium_settings`;
    if (!s) throw new AuthError(409, "pricing_missing", "the portal's price list isn't set up yet");
    const stripe = await platformStripeRow(sql);
    return {
      monthCents: s.monthCents,
      yearCents: s.yearCents,
      currency: s.currency,
      trialDays: s.trialDays,
      termsUrl: s.termsUrl,
      // Termly's sales terms stand in for a terms address the team didn't enter.
      termlyTerms: (await sql`select 1 from legal_documents where key = 'sales'`).length > 0,
      stripe: !!stripe,
      webhook: await platformStripeWebhook(config, stripe),
      updatedAt: s.updatedAt.toISOString(),
    };
  };
  app.get("/api/premium", read, premiumView);
  app.put("/api/premium", write, async (req) => {
    const body = SavePremiumSettings.parse(req.body);
    const rows =
      await sql`update premium_settings set month_cents = ${body.monthCents}, year_cents = ${body.yearCents}, trial_days = ${body.trialDays},
      terms_url = ${body.termsUrl}, updated_by = null, updated_at = now()`;
    if (!rows.count) throw new AuthError(409, "pricing_missing", "the portal's price list isn't set up yet");
    await auth.audit(req.staff!.id, "premium_settings_saved", body, req.ip);
    return premiumView();
  });

  app.get("/api/premium/terminations", read, async () => {
    // Every contract since the portal's ADR 0277: Pro, a purchase from an organisation (passed on to it
    // as a ticket, `forwarded`), a course on request or its features.
    const rows = await sql<
      {
        id: string;
        kind: "cancel" | "withdraw";
        contract: "premium" | "organisation" | "academy";
        reference: string;
        name: string;
        email: string;
        extraordinary: boolean;
        reason: string;
        receivedAt: Date;
        outcome: string;
        effectiveAt: Date | null;
        needsReview: boolean;
        handledAt: Date | null;
        forwarded: { organisation: string | null; ticket: string | null }[];
      }[]
    >`
      select p.id, p.kind, p.contract, p.reference, p.name, p.email, p.extraordinary, p.reason, p.received_at, p.outcome, p.effective_at, p.needs_review, p.handled_at,
        coalesce((select json_agg(json_build_object('organisation', t.name, 'ticket', (select st.number from support_tickets st where st.id = (f->>'ticketId')::uuid)::text) order by t.name)
          from jsonb_array_elements(p.forwarded) f
            left join tenants t on t.id = (f->>'tenantId')::uuid), '[]'::json) as forwarded
      from premium_terminations p order by (p.needs_review and p.handled_at is null) desc, p.received_at desc limit 100`;
    return {
      terminations: rows.map((r) => ({
        ...r,
        receivedAt: r.receivedAt.toISOString(),
        effectiveAt: iso(r.effectiveAt),
        handledAt: iso(r.handledAt),
      })),
    };
  });
  app.post<{ Params: { id: string } }>("/api/premium/terminations/:id/handled", write, async (req) => {
    const { id } = Id.parse(req.params);
    const rows =
      await sql`update premium_terminations set handled_by = null, handled_at = now() where id = ${id} and handled_at is null`;
    if (!rows.count) throw new AuthError(404, "not_found", "no such termination");
    await auth.audit(req.staff!.id, "premium_termination_handled", { id }, req.ip);
    return { ok: true };
  });
}
