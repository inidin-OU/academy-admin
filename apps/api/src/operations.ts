/** The platform's operation: its settings, its organisations with their plans and limits, videos and age groups. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { listAnswer } from "./organisation-list.js";
import { orgAudit } from "./org-audit.js";
import { effectivePlan } from "./billing.js";
import { checkGivenAddons, GivenAddons } from "./addons.js";
import { answer, ask, wait, WAIT_MS } from "./platform-jobs.js";
import { organisationCount } from "./organisation-count.js";
import { accessOf, instructionOf, readAccess } from "./privacy.js";
import { defaultAiDailyTokens } from "./operator-settings.js";
import { planInForceSql, tenantDayStartSql, tenantDaySql } from "./time/customer.js";
import { platformSettingsRoutes } from "./operations-settings.js";

export {
  AGENT_KIT_DEFAULTS,
  COURSE_FACTORY_DEFAULTS,
  CourseFactory,
  KNOWLEDGE_FILE_DEFAULTS,
  KnowledgeFiles,
  LMS_GUEST_DEFAULTS,
  RotateLtiToolKey,
  Settings,
} from "./operations-settings.js";

/** The portal's sign-up rules for an organisation (its contracts' slug, SignupRequest). */
export const NewOrganisation = z
  .object({
    name: z.string().trim().min(2).max(120),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(63)
      .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "lowercase letters, digits and dashes"),
    ownerName: z.string().trim().min(1).max(120),
    ownerEmail: z.string().trim().toLowerCase().email().max(254),
    locale: z
      .string()
      .regex(/^[a-z]{2}$/)
      .optional(),
  })
  .strict();

/** What the organisations' routes take (exported for the MCP tools' inputs). */
export const SetOwner = z.object({ userId: z.uuid() });
/** An organisation's daily AI budget: tokens and euros; null for none, euros left out stay as they are. */
export const AiBudget = z.object({
  dailyTokens: z.number().int().positive().max(1e9).nullable(),
  dailyEur: z.number().positive().max(100000).nullable().optional(),
});
/** Whether an organisation may use knowledge sources at all. */
export const KnowledgeSources = z.object({ enabled: z.boolean() });
const knowledgeLimit = z.number().int().min(1).max(10_000_000).nullable();
/** An organisation's limits of knowledge sources: documents, storage and file reads a day; null for none. */
export const KnowledgeLimits = z.object({
  documents: knowledgeLimit,
  storageMb: knowledgeLimit,
  fileReadsPerDay: knowledgeLimit,
});
/** A plan set by hand: the plan (null removes it), extra packs, the last day, a note and the add-ons given. */
export const OrganisationPlan = z.object({
  plan: z.enum(["free", "pro", "business", "enterprise"]).nullable(),
  extraPacks: z.number().int().min(0).max(1000).default(0),
  until: z.iso.date().nullable().default(null),
  note: z.string().trim().max(500).default(""),
  /** Recurring add-ons given with the plan (the portal's ADR 0412), { "<key>": quantity }; left out: unchanged. */
  addons: GivenAddons.optional(),
});

const HELD = ["awaiting_content", "pending", "processing", "ready", "review"];

/** An organisation's today, "YYYY-MM-DD" (stage 2, ADR 0021 addendum Z7): a plan's last day may not lie before it. */
const tenantToday = async (sql: Sql, id: string) =>
  (await sql<{ day: string }[]>`select (${tenantDaySql(sql, sql`${id}::uuid`)})::text as day`)[0]!.day;

/**
 * The platform's operation: its settings (read by the portal on every use), its organisations and the age
 * definitions. Changes to an organisation also go into that organisation's own audit trail.
 */
export function operationsRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = operationsContext(db, config);
  platformSettingsRoutes(app, ctx.sql, ctx.auth);
  registerOrganisationList(app, ctx);
  registerOrganisationPeople(app, ctx);
  registerOrganisationLimits(app, ctx);
  registerOrganisationPlan(app, ctx);
  registerVideosAndAgeGroups(app, ctx);
}

/** What the operation's routes share: built once per registration, before the first route. */
function operationsContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  /** How the platform is run (the portal's platform_operator); "saas" before its migration 0327. */
  async function operationMode(): Promise<"saas" | "single"> {
    const [r] = await sql<{ mode: string | null }[]>`
      select case when to_regclass('platform_operator') is null then null else (select operation_mode from platform_operator where id) end as mode`;
    return r?.mode === "single" ? "single" : "saas";
  }

  const Id = z.object({ id: z.uuid() });
  const tenant = async (id: string) => {
    const [t] = await sql`select 1 from tenants where id = ${id}`;
    if (!t) throw new AuthError(404, "not_found", "no such organisation");
  };

  return { sql, auth, operationMode, Id, tenant };
}

type OperationsContext = ReturnType<typeof operationsContext>;

/** The list of organisations, and a single instance's one organisation. */
function registerOrganisationList(app: FastifyInstance, ctx: OperationsContext) {
  const { sql, auth, operationMode } = ctx;

  // ── Organisations ───────────────────────────────────────────────────────
  app.get("/api/organisations", { preHandler: guard("organisations.list") }, async (req) => {
    const rows = await sql<Record<string, unknown>[]>`
      select t.id, t.slug, t.name, t.created_at, t.audience, t.audience_set_at, coalesce(to_jsonb(t)->>'time_zone', 'Europe/Paris') as time_zone, t.ai_daily_token_budget::float8 as ai_daily_token_budget, t.ai_daily_budget_eur::float8 as ai_daily_budget_eur,
        t.knowledge_sources, t.knowledge_allowed, coalesce((to_jsonb(t)->>'lab_images_allowed')::boolean, false) as lab_images_allowed, (select count(*) from lab_nodes n where n.tenant_id = t.id and n.status <> 'removed')::int as lab_nodes,
        json_build_object('documents', t.knowledge_max_documents, 'storageMb', t.knowledge_max_storage_mb, 'fileReadsPerDay', t.knowledge_max_file_reads) as knowledge_limits,
        json_build_object(
          'documents', (select count(*) from knowledge_documents d where d.tenant_id = t.id and d.status = any(${HELD}))::int,
          'storageBytes', (select coalesce(sum(d.stored_bytes), 0) from knowledge_documents d where d.tenant_id = t.id)::float8,
          'fileReadsToday', coalesce((select r.files from knowledge_file_reads r where r.tenant_id = t.id and r.day = ${tenantDaySql(sql, sql`t.id`)}), 0)
        ) as knowledge_usage,
        (select count(*) from users u where u.tenant_id = t.id and u.erased_at is null)::int as people,
        (select count(*) from users u where u.tenant_id = t.id and u.erased_at is null and u.last_sign_in_at > now() - interval '30 days')::int as active30d,
        (select max(u.last_sign_in_at) from users u where u.tenant_id = t.id) as last_sign_in_at,
        (select count(*) from courses c where c.tenant_id = t.id and c.status = 'published')::int as courses_published,
        (select coalesce(sum(a.input_tokens + a.output_tokens + a.cache_read_tokens + a.cache_write_tokens), 0)::float8 from ai_usage a
           where a.tenant_id = t.id and a.created_at >= ${tenantDayStartSql(sql, sql`t.id`)}) as ai_tokens_today,
        (select coalesce(sum(a.input_tokens + a.output_tokens + a.cache_read_tokens + a.cache_write_tokens), 0)::float8 from ai_usage a
           where a.tenant_id = t.id and a.created_at > now() - interval '30 days') as ai_tokens30d,
        (select json_build_object('id', u.id, 'name', u.name, 'email', u.email) from users u
           where u.tenant_id = t.id and 'global_admin' = any(u.roles) and u.erased_at is null order by u.created_at limit 1) as owner,
        (select coalesce(json_agg(json_build_object('id', c.id, 'name', c.name, 'provider', c.provider, 'active', c.active,
           'domains', (select coalesce(json_agg(d.domain order by d.domain), '[]') from sso_domains d where d.connection_id = c.id and d.verified_at is not null))
           order by c.created_at), '[]') from sso_connections c where c.tenant_id = t.id) as company_sign_ins,
        coalesce(
          (select json_build_object('plan', p.plan, 'source', 'manual', 'until', p.until, 'beta', p.beta) from organisation_plans p
             where p.tenant_id = t.id and ${planInForceSql(sql, "p")}
               -- A beta plan yields to a subscription of the organisation's own (the portal's ADR 0408).
               and not (p.beta and exists (select 1 from organisation_subscriptions s where s.tenant_id = t.id and s.status = any('{trialing,active,past_due}')))),
          (select json_build_object('plan', s.plan, 'source', 'subscription', 'until', s.period_end) from organisation_subscriptions s
             where s.tenant_id = t.id and s.status = any('{trialing,active,past_due}') order by s.created_at desc limit 1),
          json_build_object('plan', 'free', 'source', 'free', 'until', null)) as plan,
        (select coalesce(json_agg(json_build_object('currency', o.currency, 'cents', o.cents) order by o.currency), '[]') from
           (select currency, sum(amount_cents)::float8 as cents from orders where tenant_id = t.id and status = 'paid' group by currency) o) as revenue
      from tenants t order by t.created_at`;
    return listAnswer(
      req.staff!.roles,
      rows,
      await operationMode(),
      () => defaultAiDailyTokens(sql),
      () => organisationCount(sql),
    );
  });

  // A single instance's one organisation with its owner, by the portal's worker (organisation_create):
  // nobody can sign up for it. The owner gets an invitation mail. Where the platform runs as a
  // service, organisations sign up themselves and accept the operator's terms as they do, so the
  // console makes none there.
  app.post("/api/organisations", { preHandler: guard("organisations", "write") }, async (req, reply) => {
    const body = NewOrganisation.parse(req.body);
    if ((await operationMode()) !== "single") {
      throw new AuthError(
        409,
        "organisations_sign_up_themselves",
        "organisations sign up themselves where the platform runs as a service",
      );
    }
    if ((await organisationCount(sql)) > 0)
      throw new AuthError(
        409,
        "single_instance_organisation_exists",
        "this single instance has its organisation already",
      );
    const [taken] = await sql<{ id: string }[]>`select id from tenants where slug = ${body.slug}`;
    if (taken) throw new AuthError(409, "slug_taken", "an organisation has this address already");
    const id = await ask(sql, "organisation_create", body, req.staff!);
    await auth.audit(
      req.staff!.id,
      "organisation_create_asked",
      { slug: body.slug, ownerEmail: body.ownerEmail, job: id },
      req.ip,
    );
    const out = answer(await wait(sql, id, WAIT_MS));
    return reply.code(out.status).send(out.body);
  });
}

/** An organisation's people, and making one of them its global administrator. */
function registerOrganisationPeople(app: FastifyInstance, ctx: OperationsContext) {
  const { sql, auth, Id } = ctx;
  app.get<{ Params: { id: string } }>(
    "/api/organisations/:id/people",
    { preHandler: guard("organisations", "read") },
    async (req) => {
      const { id } = Id.parse(req.params);
      // A list of people states why, as the people search does (privacy.ts, the portal's ADR 0305).
      const access = await readAccess(sql, req);
      // Those who could own it: its active, non-customer people.
      const people = await sql<
        { id: string; name: string; email: string; roles: string[] }[]
      >`select id, name, email, roles from users where tenant_id = ${id} and erased_at is null and not external order by name limit 500`;
      await auth.audit(
        req.staff!.id,
        "organisation_people_listed",
        { tenantId: id, access, found: { people: people.map((p) => p.id) } },
        req.ip,
      );
      return { people };
    },
  );

  /**
   * Makes a member the organisation's global administrator, on its instruction (the portal's ADR
   * 0433): the ticket one of its global administrators opened, or, when none can
   * be reached, a note how support checked it may act; with a fresh second step. The portal does it
   * as a platform job: it checks the instruction, logs it in the organisation's audit and tells the
   * organisation's global administrators.
   */
  app.put<{ Params: { id: string } }>(
    "/api/organisations/:id/owner",
    { preHandler: guard("organisations.owner", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const { userId } = SetOwner.parse(req.body);
      const access = await accessOf(sql, req.body);
      const instruction = instructionOf(access, req.body);
      await auth.requireFresh(req.sessionToken);
      const [u] = await sql<
        { external: boolean }[]
      >`select external from users where id = ${userId} and tenant_id = ${id} and erased_at is null`;
      if (!u) throw new AuthError(404, "not_found", "no such person in the organisation");
      if (u.external) throw new AuthError(409, "customer", "customers can't own an organisation");
      const job = await ask(sql, "set_owner", { tenantId: id, userId, instruction }, req.staff!);
      await auth.audit(req.staff!.id, "organisation_owner_set", { id, userId, access, instruction, job }, req.ip);
      const out = answer(await wait(sql, job, WAIT_MS));
      return reply.code(out.status).send(out.body);
    },
  );
}

/** An organisation's AI budget, knowledge sources and their limits, and switching off a company sign-in. */
function registerOrganisationLimits(app: FastifyInstance, ctx: OperationsContext) {
  const { sql, auth, Id } = ctx;
  app.put<{ Params: { id: string } }>(
    "/api/organisations/:id/ai-budget",
    { preHandler: guard("organisations.aiQuota", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const body = AiBudget.parse(req.body);
      const rows = await sql`update tenants set ai_daily_token_budget = ${body.dailyTokens},
      ai_daily_budget_eur = ${body.dailyEur === undefined ? sql`ai_daily_budget_eur` : body.dailyEur} where id = ${id} returning id`;
      if (!rows.length) throw new AuthError(404, "not_found", "no such organisation");
      await orgAudit(sql, { tenantId: id, staff: req.staff! }, "ai_budget_set", `tenant:${id}`, {
        dailyTokens: body.dailyTokens,
        ...(body.dailyEur !== undefined ? { dailyEur: body.dailyEur } : {}),
      });
      await auth.audit(req.staff!.id, "organisation_ai_budget", { id, ...body }, req.ip);
      return { ok: true };
    },
  );

  app.put<{ Params: { id: string } }>(
    "/api/organisations/:id/knowledge-sources",
    { preHandler: guard("organisations.knowledge", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const { enabled } = KnowledgeSources.parse(req.body);
      const rows =
        await sql`update tenants set knowledge_allowed = ${enabled}, knowledge_sources = knowledge_sources and ${enabled} where id = ${id} returning id`;
      if (!rows.length) throw new AuthError(404, "not_found", "no such organisation");
      await orgAudit(
        sql,
        { tenantId: id, staff: req.staff! },
        enabled ? "knowledge_sources_enabled" : "knowledge_sources_disabled",
        `tenant:${id}`,
      );
      await auth.audit(req.staff!.id, "organisation_knowledge_sources", { id, enabled }, req.ip);
      return { ok: true };
    },
  );

  app.put<{ Params: { id: string } }>(
    "/api/organisations/:id/knowledge-limits",
    { preHandler: guard("organisations.knowledge", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const body = KnowledgeLimits.parse(req.body);
      const rows =
        await sql`update tenants set knowledge_max_documents = ${body.documents}, knowledge_max_storage_mb = ${body.storageMb},
      knowledge_max_file_reads = ${body.fileReadsPerDay} where id = ${id} returning id`;
      if (!rows.length) throw new AuthError(404, "not_found", "no such organisation");
      await orgAudit(sql, { tenantId: id, staff: req.staff! }, "knowledge_limits_set", `tenant:${id}`, body);
      await auth.audit(req.staff!.id, "organisation_knowledge_limits", { id, ...body }, req.ip);
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string; connectionId: string } }>(
    "/api/organisations/:id/sign-ins/:connectionId/deactivate",
    { preHandler: guard("organisations", "write") },
    async (req) => {
      const { id, connectionId } = z.object({ id: z.uuid(), connectionId: z.uuid() }).parse(req.params);
      // The portal's trigger counts up the connection's revision: sign-ins under way end.
      const rows =
        await sql`update sso_connections set active = false, updated_at = now() where id = ${connectionId} and tenant_id = ${id} returning id`;
      if (!rows.length) throw new AuthError(404, "not_found", "no such company sign-in");
      await orgAudit(sql, { tenantId: id, staff: req.staff! }, "sso_deactivated", `sso:${connectionId}`);
      await auth.audit(req.staff!.id, "organisation_sso_deactivated", { id, connectionId }, req.ip);
      return { ok: true };
    },
  );
}

/** An organisation's plan set by hand, with the add-ons given with it. */
function registerOrganisationPlan(app: FastifyInstance, ctx: OperationsContext) {
  const { sql, auth, Id, tenant } = ctx;
  app.put<{ Params: { id: string } }>(
    "/api/organisations/:id/plan",
    { preHandler: guard("organisations.plan", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const body = OrganisationPlan.parse(req.body);
      await tenant(id);
      if (body.until && body.until < (await tenantToday(sql, id)))
        throw new AuthError(400, "premium_past", "the date is in the past");
      // Checked against the catalogue; a portal without add-ons refuses them (409 portal_outdated).
      const addons = body.plan && body.addons ? await checkGivenAddons(sql, body.addons) : null;
      if (body.plan && addons)
        await sql`insert into organisation_plans (tenant_id, plan, extra_packs, until, note, set_by, addons) values (${id}, ${body.plan}, ${body.extraPacks}, ${body.until}, ${body.note}, null, ${sql.json(addons)})
      on conflict (tenant_id) do update set plan = excluded.plan, extra_packs = excluded.extra_packs, until = excluded.until, note = excluded.note, addons = excluded.addons, set_by = null, set_at = now(), beta = false`;
      else if (body.plan)
        await sql`insert into organisation_plans (tenant_id, plan, extra_packs, until, note, set_by) values (${id}, ${body.plan}, ${body.extraPacks}, ${body.until}, ${body.note}, null)
      on conflict (tenant_id) do update set plan = excluded.plan, extra_packs = excluded.extra_packs, until = excluded.until, note = excluded.note, set_by = null, set_at = now(), beta = false`;
      else await sql`delete from organisation_plans where tenant_id = ${id}`;
      await orgAudit(
        sql,
        { tenantId: id, staff: req.staff! },
        body.plan ? "plan_set" : "plan_removed",
        `tenant:${id}`,
        {
          plan: body.plan,
          extraPacks: body.extraPacks,
          until: body.until,
          ...(addons ? { addons } : {}),
        },
      );
      await auth.audit(
        req.staff!.id,
        body.plan ? "organisation_plan_set" : "organisation_plan_removed",
        { id, ...body },
        req.ip,
      );
      // As the portal answers it: the plan that applies now.
      const plan = await effectivePlan(sql, id);
      return { ok: true, plan: plan.key, source: plan.source, learners: plan.learners, quotas: plan.quotas };
    },
  );
}

/** Retrying a failed video, and the age definitions (read only). */
function registerVideosAndAgeGroups(app: FastifyInstance, ctx: OperationsContext) {
  const { sql, auth, Id } = ctx;
  // ── Videos ──────────────────────────────────────────────────────────────
  /**
   * Puts a failed video back in the portal's processing queue with fresh attempts; its media worker takes
   * it up. The portal does it as a platform job (retry_video): the console reads the failed video, and
   * writes none of the organisation's rows.
   */
  app.post<{ Params: { id: string } }>(
    "/api/videos/:id/retry",
    { preHandler: guard("videos", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const [v] = await sql<
        { tenantId: string }[]
      >`select tenant_id from video_assets where id = ${id} and status = 'failed'`;
      if (!v) throw new AuthError(404, "not_found", "no such failed video");
      const job = await ask(sql, "retry_video", { videoId: id }, req.staff!);
      await auth.audit(req.staff!.id, "video_retried", { id, tenantId: v.tenantId, job }, req.ip);
      const out = answer(await wait(sql, job, WAIT_MS));
      return reply.code(out.status).send(out.body);
    },
  );

  // ── Age definitions (read only, as in the portal) ───────────────────────
  app.get("/api/age-groups", { preHandler: guard("ageGroups", "read") }, async () => {
    const kinds = await sql<
      { kind: string; creatable: boolean }[]
    >`select kind, creatable from organisation_kinds order by sort`;
    const links = await sql<
      { kind: string; ageGroup: string }[]
    >`select k.kind, k.age_group from organisation_kind_age_groups k join age_groups g on g.key = k.age_group order by g.sort`;
    const ageGroups = await sql<
      { key: string; minAge: number; maxAge: number | null; minor: boolean }[]
    >`select key, min_age, max_age, minor from age_groups order by sort`;
    const engagements = await sql<
      { key: string; minAge: number; kinds: string[] }[]
    >`select key, min_age, kinds from engagement_kinds order by sort`;
    return {
      kinds: kinds.map((k) => ({ ...k, ageGroups: links.filter((l) => l.kind === k.kind).map((l) => l.ageGroup) })),
      platformAgeGroups: links.filter((l) => l.kind === "platform").map((l) => l.ageGroup),
      ageGroups,
      engagements,
    };
  });
}
