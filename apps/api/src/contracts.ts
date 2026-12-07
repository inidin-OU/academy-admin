/**
 * The organisations' contracts as the platform's team runs them (portal ADR 0260, 0267): which
 * versions each organisation accepted and when it was told of new ones; restrictions with their
 * statement of reasons (Terms for Organisations § 12, DSA Art. 17, P2B Art. 4), imposed and lifted
 * here, enforced and mailed by the portal (platform job organisation_restriction_notice); and the
 * organisations' requests to switch provider, whose erasure the team carries out.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError, type Staff } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { orgAudit } from "./org-audit.js";
import { ask, wait, type Pending } from "./platform-jobs.js";
import { mailOf } from "./tickets.js";
import { startOfLocalDay } from "./time/calendar.js";
import { companyDay } from "./time/company.js";
import { COMPANY_TIME_ZONE } from "./time/zones.js";

const KINDS = ["catalogue_hidden", "marketplace_suspended", "termination"] as const;
const DAY = 86_400_000;
/** A termination needs 30 days' notice (Terms § 12(4), P2B Art. 4(1)). */
const TERMINATION_DAYS = 30;
const MAIL_WAIT_MS = 5000;

/** What imposing a restriction takes: its kind, the facts, the rule broken and the day it takes effect. */
export const ImposeRestriction = z
  .object({
    kind: z.enum(KINDS),
    /** The facts and circumstances, as the organisation reads them. */
    facts: z.string().trim().min(10).max(4000),
    /** The rule they break: a section of the Terms, Annex D, or the law. */
    rule: z.string().trim().min(3).max(1000),
    /** When it takes effect (YYYY-MM-DD); today when left out. A termination at least 30 days ahead. */
    effectiveOn: z.iso.date().optional(),
    /** A termination with less notice only for these reasons (Terms § 12(4)), named here. */
    withoutNoticeBecause: z.string().trim().min(10).max(1000).optional(),
  })
  .strict();
/** What lifting a restriction takes: a note, which may be left empty. */
export const LiftRestriction = z.object({ note: z.string().trim().max(2000).default("") }).strict();

const iso = (d: Date | null) => d?.toISOString() ?? null;

/** What the contract routes share: built once per registration, before the first route. */
function contractContext(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const Id = z.object({ id: z.uuid() });

  const tenant = async (id: string) => {
    const [t] = await sql`select 1 from tenants where id = ${id}`;
    if (!t) throw new AuthError(404, "not_found", "no such organisation");
  };

  /** The statement to the organisation's global administrators; it never fails the decision. */
  async function tell(staff: Staff, restrictionId: string, event: "imposed" | "lifted") {
    let id: string;
    try {
      id = await ask(sql, "organisation_restriction_notice", { restrictionId, event }, staff);
    } catch (err) {
      app.log.error(err);
      return { jobId: null, status: "failed" as const, told: false, code: "job_failed", detail: null };
    }
    const job = await wait(sql, id, MAIL_WAIT_MS).catch((): Pending => ({ id, status: "queued" }));
    const mail = mailOf(job);
    // The portal answers with the number of administrators mailed (docs/platform-jobs.md).
    return mail.status === "done"
      ? { ...mail, told: Number((job as { result?: { told?: unknown } }).result?.told ?? 0) > 0 }
      : mail;
  }

  return { sql, auth, Id, tenant, tell };
}

type ContractContext = ReturnType<typeof contractContext>;

/** The routes of the organisations' contracts: what they accepted, restrictions, and switches of provider. */
export function contractRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = contractContext(app, db, config);
  registerContractView(app, ctx);
  registerRestrictions(app, ctx);
  registerSwitches(app, ctx);
}

/** One organisation's contracts, notices, restrictions, switches and exports. */
function registerContractView(app: FastifyInstance, ctx: ContractContext) {
  const { sql, Id, tenant } = ctx;
  app.get<{ Params: { id: string } }>(
    "/api/organisations/:id/contracts",
    { preHandler: guard("organisations", "read") },
    async (req) => {
      const { id } = Id.parse(req.params);
      await tenant(id);
      const accepted = await sql<{ kind: string; version: string; acceptedAt: Date; signer: string }[]>`
      select kind, version, accepted_at, signer from organisation_contracts where tenant_id = ${id} order by accepted_at desc`;
      const notices = await sql<{ kind: string; version: string; sentAt: Date; effectiveAt: Date }[]>`
      select kind, version, sent_at, effective_at from organisation_contract_notices where tenant_id = ${id} order by sent_at desc`;
      const restrictions = await sql<
        {
          id: string;
          kind: string;
          facts: string;
          rule: string;
          effectiveAt: Date;
          imposedBy: string;
          imposedAt: Date;
          liftedAt: Date | null;
          liftedBy: string | null;
          liftNote: string | null;
          notifiedAt: Date | null;
        }[]
      >`
      select id, kind, facts, rule, effective_at, imposed_by, imposed_at, lifted_at, lifted_by, lift_note, notified_at
      from organisation_restrictions where tenant_id = ${id} order by imposed_at desc`;
      const switching = await sql<
        {
          id: string;
          requestedAt: Date;
          switchAt: Date;
          transitionUntil: Date;
          retrieveUntil: Date;
          extended: boolean;
          withdrawnAt: Date | null;
          erasedAt: Date | null;
        }[]
      >`
      select id, requested_at, switch_at, transition_until, retrieve_until, extended, withdrawn_at, erased_at
      from organisation_switch_requests where tenant_id = ${id} order by requested_at desc`;
      const exports = await sql<{ status: string; requestedAt: Date; finishedAt: Date | null }[]>`
      select status, requested_at, finished_at from organisation_exports where tenant_id = ${id} order by requested_at desc limit 5`;
      return {
        accepted: accepted.map((a) => ({ ...a, acceptedAt: a.acceptedAt.toISOString() })),
        notices: notices.map((n) => ({
          ...n,
          sentAt: n.sentAt.toISOString(),
          effectiveAt: n.effectiveAt.toISOString(),
        })),
        restrictions: restrictions.map((r) => ({
          ...r,
          effectiveAt: r.effectiveAt.toISOString(),
          imposedAt: r.imposedAt.toISOString(),
          liftedAt: iso(r.liftedAt),
          notifiedAt: iso(r.notifiedAt),
        })),
        switching: switching.map((s) => ({
          ...s,
          requestedAt: s.requestedAt.toISOString(),
          switchAt: s.switchAt.toISOString(),
          transitionUntil: s.transitionUntil.toISOString(),
          retrieveUntil: s.retrieveUntil.toISOString(),
          withdrawnAt: iso(s.withdrawnAt),
          erasedAt: iso(s.erasedAt),
        })),
        exports: exports.map((e) => ({
          ...e,
          requestedAt: e.requestedAt.toISOString(),
          finishedAt: iso(e.finishedAt),
        })),
      };
    },
  );
}

/** Imposing and lifting a restriction; the organisation's global administrators are told of both. */
function registerRestrictions(app: FastifyInstance, ctx: ContractContext) {
  const { sql, auth, Id, tenant, tell } = ctx;
  app.post<{ Params: { id: string } }>(
    "/api/organisations/:id/restrictions",
    { preHandler: guard("organisations", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const body = ImposeRestriction.parse(req.body);
      await tenant(id);
      // The company restricts or terminates: "effective on" a day is from 00:00 that day in its zone (ADR 0535 stage 3).
      const today = startOfLocalDay(COMPANY_TIME_ZONE, companyDay());
      const effective = body.effectiveOn ? startOfLocalDay(COMPANY_TIME_ZONE, body.effectiveOn) : new Date();
      if (effective < today)
        throw new AuthError(400, "restriction_past", "a restriction can't take effect in the past");
      if (
        body.kind === "termination" &&
        effective.getTime() < today.getTime() + TERMINATION_DAYS * DAY &&
        !body.withoutNoticeBecause
      )
        throw new AuthError(
          400,
          "termination_notice",
          "a termination takes effect at least 30 days ahead, unless you name why it can't wait",
        );
      const [open] =
        await sql`select 1 from organisation_restrictions where tenant_id = ${id} and kind = ${body.kind} and lifted_at is null`;
      if (open) throw new AuthError(409, "restriction_exists", "this restriction is in force already: lift it first");
      const rule = body.withoutNoticeBecause
        ? `${body.rule} Without the usual notice because: ${body.withoutNoticeBecause}`
        : body.rule;
      const [r] = await sql<{ id: string }[]>`
      insert into organisation_restrictions (tenant_id, kind, facts, rule, effective_at, imposed_by)
      values (${id}, ${body.kind}, ${body.facts}, ${rule.slice(0, 1000)}, ${effective}, ${req.staff!.email}) returning id`;
      await orgAudit(sql, { tenantId: id, staff: req.staff! }, "restriction_imposed", `restriction:${r!.id}`, {
        kind: body.kind,
        effectiveAt: effective.toISOString(),
      });
      await auth.audit(
        req.staff!.id,
        "organisation_restriction_imposed",
        { id, restrictionId: r!.id, kind: body.kind },
        req.ip,
      );
      const mail = await tell(req.staff!, r!.id, "imposed");
      return reply.code(201).send({ id: r!.id, mail });
    },
  );

  app.post<{ Params: { id: string; rid: string } }>(
    "/api/organisations/:id/restrictions/:rid/lift",
    { preHandler: guard("organisations", "write") },
    async (req) => {
      const { id, rid } = z.object({ id: z.uuid(), rid: z.uuid() }).parse(req.params);
      const { note } = LiftRestriction.parse(req.body ?? {});
      const rows =
        await sql`update organisation_restrictions set lifted_at = now(), lifted_by = ${req.staff!.email}, lift_note = ${note || null}
      where id = ${rid} and tenant_id = ${id} and lifted_at is null returning id`;
      if (!rows.length) throw new AuthError(404, "not_found", "no such restriction in force");
      await orgAudit(sql, { tenantId: id, staff: req.staff! }, "restriction_lifted", `restriction:${rid}`);
      await auth.audit(req.staff!.id, "organisation_restriction_lifted", { id, restrictionId: rid }, req.ip);
      return { ok: true, mail: await tell(req.staff!, rid, "lifted") };
    },
  );
}

/** The organisations' switches to another provider, and the team's confirmation of the erasure. */
function registerSwitches(app: FastifyInstance, ctx: ContractContext) {
  const { sql, auth, Id } = ctx;
  /** Every open switch, with the day the data are due for erasure. */
  app.get("/api/switch-requests", { preHandler: guard("organisations", "read") }, async () => {
    const rows = await sql<
      {
        id: string;
        tenantId: string;
        slug: string;
        name: string;
        switchAt: Date;
        transitionUntil: Date;
        retrieveUntil: Date;
        extended: boolean;
      }[]
    >`
      select s.id, s.tenant_id, t.slug, t.name, s.switch_at, s.transition_until, s.retrieve_until, s.extended
      from organisation_switch_requests s join tenants t on t.id = s.tenant_id
      where s.withdrawn_at is null and s.erased_at is null order by s.retrieve_until`;
    return {
      switches: rows.map((s) => ({
        ...s,
        switchAt: s.switchAt.toISOString(),
        transitionUntil: s.transitionUntil.toISOString(),
        retrieveUntil: s.retrieveUntil.toISOString(),
        due: s.retrieveUntil < new Date(),
      })),
    };
  });

  /** The team erased the organisation's data after the retrieval period and confirmed it to the organisation. */
  app.post<{ Params: { id: string } }>(
    "/api/switch-requests/:id/erased",
    { preHandler: guard("organisations", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const [s] = await sql<
        { tenantId: string; retrieveUntil: Date }[]
      >`select tenant_id, retrieve_until from organisation_switch_requests where id = ${id} and withdrawn_at is null and erased_at is null`;
      if (!s) throw new AuthError(404, "not_found", "no such open switch");
      if (s.retrieveUntil > new Date())
        throw new AuthError(409, "retrieval_running", "the organisation can still retrieve its data");
      await sql`update organisation_switch_requests set erased_at = now() where id = ${id}`;
      await orgAudit(sql, { tenantId: s.tenantId, staff: req.staff! }, "switch_erasure_confirmed", `switch:${id}`);
      await auth.audit(req.staff!.id, "organisation_switch_erased", { id, tenantId: s.tenantId }, req.ip);
      return { ok: true };
    },
  );
}
