/** Content moderation in the console: the notices' and measures' forms and the routes; the parts are in moderation/. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";
import { statementRoutes } from "./moderation/account-routes.js";
import { Id, newerPortal, payloadOf, utc } from "./moderation/common.js";
import { noticeRoutes } from "./moderation/notice-routes.js";
import {
  categoryFits,
  DECISIONS_FOR,
  DecideNotice,
  EnterNotice,
  LiftModeration,
  ModerateAccount,
  type NoticeKind,
} from "./moderation/schemas.js";
import { answer, ask, openJob, wait, WAIT_MS, type JobKind } from "./platform-jobs.js";
import { accessOf } from "./privacy.js";

/*
 * Content moderation: notices about content and statements of reasons (the portal's ADR 0332; DSA
 * Art. 16 and 17, P2B Art. 4). The portal keeps the notices (content_notices, with their decisions),
 * the statements of reasons and the platform's measures on accounts; the console reads them and asks
 * for everything else by a platform job: entering a notice that came by email (to the address on the
 * website's contact point page), the platform's decision on a notice, and restricting, suspending or
 * lifting a measure on an account. The portal then does the measure and mails the reporter (receipt,
 * decision) and the person concerned (the statement of reasons).
 *
 * The lists show no names, emails, labels or texts: a notice's ref, kind, category, organisation and
 * where it stands. Opening a notice or a person's measures shows personal data, so it states its
 * purpose (privacy.ts), in request headers when reading; the console's log keeps it.
 */

export {
  categoryFits,
  DECISION_GROUNDS,
  DECISIONS_FOR,
  DecideNotice,
  EnterNotice,
  ILLEGAL_CATEGORIES,
  LiftModeration,
  ModerateAccount,
  NOTICE_CATEGORIES,
  NOTICE_DAYS_KEY,
  NOTICE_DECISIONS,
  NOTICE_ENTERED_KINDS,
  NOTICE_GROUNDS,
  NOTICE_ITEM_KINDS,
  NOTICE_LOCALES,
  NOTICE_QUEUES,
  NoticeDays,
  NoticeQuery,
  ORGANISATION_DAYS,
  organisationDays,
  SaveNoticeDays,
  TERMS_CATEGORIES,
} from "./moderation/schemas.js";
export type { NoticeDecision, NoticeKind } from "./moderation/schemas.js";

/**
 * A job a moderation route asks for: the request, the job's kind and payload, the log's action and detail.
 * With `once` (a payload field): one job about that notice or account at a time.
 */
interface ModerationJob {
  req: FastifyRequest;
  reply: FastifyReply;
  kind: JobKind;
  payload: Record<string, unknown>;
  action: string;
  detail: Record<string, unknown>;
  once?: string;
}

/** What the routes that ask for a job share, built once: the database, job and the account lookup. */
interface ModerationContext {
  sql: Sql;
  job: (j: ModerationJob) => Promise<FastifyReply>;
  account: (id: string) => Promise<{ id: string; email: string; name: string }>;
}

/**
 * The moderation routes: the notices first, then the statements and a person's measures. The routes that ask
 * the portal for a job stay here beside job; the others are in moderation/.
 */
export function moderationRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);

  /**
   * Asks for a job, records it with the purpose in the console's log, waits for the portal's outcome.
   * With `once` (a payload field): one job about that notice or account at a time, so a second click
   * doesn't decide twice. The check and the insert run under one lock per thing (as askOnce does).
   */
  async function job({ req, reply, kind, payload, action, detail, once }: ModerationJob) {
    const id = once
      ? ((await sql.begin(async (tx) => {
          const value = String(payload[once]);
          await tx`select pg_advisory_xact_lock(hashtext(${`${kind}:${value}`}))`;
          if (await openJob(tx as unknown as Sql, kind, once, value))
            throw new AuthError(409, "job_open", "the portal is still working on the last request about this");
          return ask(tx as unknown as Sql, kind, payload, req.staff!);
        })) as string)
      : await ask(sql, kind, payload, req.staff!);
    await auth.audit(req.staff!.id, action, { ...detail, job: id }, req.ip);
    const out = answer(await wait(sql, id, WAIT_MS));
    return reply.code(out.status).send(out.body);
  }

  const account = async (id: string) => {
    const [a] = await sql<
      { id: string; email: string; name: string }[]
    >`select a.id, a.email, a.name from accounts a where a.id = ${id}`;
    if (!a) throw new AuthError(404, "not_found", "no such account");
    return a;
  };

  const c = { sql, auth, account };
  noticeRoutes(app, c);
  const m: ModerationContext = { sql, job, account };
  registerNoticeJobs(app, m);
  statementRoutes(app, c);
  registerAccountMeasures(app, m);
}

/** Entering a notice that came by email and the platform's decision on a notice. */
function registerNoticeJobs(app: FastifyInstance, m: ModerationContext) {
  const { sql, job } = m;

  /** A notice that came by email: the portal files it, routes it and mails the receipt. */
  app.post("/api/notices", { preHandler: guard("moderation", "write") }, async (req, reply) => {
    const access = await accessOf(sql, req.body);
    const body = EnterNotice.parse(req.body);
    if (!categoryFits(body.ground, body.category))
      throw new AuthError(400, "category_ground", "the category doesn't fit the ground");
    if (new Date(body.receivedAt).getTime() > Date.now() + 60_000)
      throw new AuthError(400, "received_in_future", "the notice can't arrive in the future");
    if (body.kind !== "other" && !body.itemId && !body.link)
      throw new AuthError(400, "notice_item_required", "say where the content is: its id or a link");
    if (body.kind === "other" && body.itemId)
      throw new AuthError(400, "validation_failed", "content of another kind has no id: give the link or describe it");
    await newerPortal(() => sql`select 1 from content_notices limit 0`);
    const payload = { ...payloadOf(body), receivedAt: utc(body.receivedAt) };
    return job({
      req,
      reply,
      kind: "content_notice_enter",
      payload,
      action: "notice_entered",
      detail: {
        kind: body.kind,
        itemId: body.itemId,
        ground: body.ground,
        category: body.category,
        reporterEmail: body.reporterEmail,
        access,
      },
    });
  });

  /** The platform's decision: the portal does the measure and mails the reporter and the person concerned. */
  app.post<{ Params: { id: string } }>(
    "/api/notices/:id/decide",
    { preHandler: guard("moderation", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const access = await accessOf(sql, req.body);
      const body = DecideNotice.parse(req.body);
      const [n] = await newerPortal(
        () => sql<{ ref: string; itemKind: NoticeKind }[]>`select ref, item_kind from content_notices where id = ${id}`,
      );
      if (!n) throw new AuthError(404, "not_found", "no such notice");
      if (!(DECISIONS_FOR[n.itemKind] ?? []).includes(body.decision))
        throw new AuthError(400, "decision_not_possible", `a ${n.itemKind.replace(/_/g, " ")} can't be decided so`);
      if (body.decision !== "no_action" && (!body.ground || body.rule.trim().length < 3))
        throw new AuthError(
          400,
          "ground_required",
          "a measure needs its ground and the provision or clause it rests on",
        );
      const onAccount = body.decision === "account_restricted" || body.decision === "account_suspended";
      if (!onAccount && body.until)
        throw new AuthError(400, "validation_failed", "only a measure on an account has an end");
      if (body.until && new Date(body.until).getTime() <= Date.now())
        throw new AuthError(400, "until_past", "the end lies in the past");
      const payload = {
        noticeId: id,
        decision: body.decision,
        facts: body.facts,
        ground: body.ground,
        rule: body.rule,
        automated: body.automated,
        until: utc(body.until),
      };
      return job({
        req,
        reply,
        kind: "content_notice_decide",
        payload,
        action: "notice_decided",
        detail: {
          noticeId: id,
          ref: Number(n.ref),
          decision: body.decision,
          ground: body.ground,
          rule: body.rule,
          access,
        },
        once: "noticeId",
      });
    },
  );
}

/** Restricting or suspending an account, and ending the measure in force. */
function registerAccountMeasures(app: FastifyInstance, m: ModerationContext) {
  const { sql, job, account } = m;

  /** Restricts (no posts, no messages) or suspends (no sign-in) an account, with its statement of reasons. */
  app.post<{ Params: { id: string } }>(
    "/api/accounts/:id/moderation",
    { preHandler: guard("people", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const access = await accessOf(sql, req.body);
      const body = ModerateAccount.parse(req.body);
      const a = await account(id);
      if (body.until && new Date(body.until).getTime() <= Date.now())
        throw new AuthError(400, "until_past", "the end lies in the past");
      await newerPortal(() => sql`select 1 from account_moderation limit 0`);
      return job({
        req,
        reply,
        kind: "account_moderation",
        payload: {
          accountId: id,
          kind: body.kind,
          facts: body.facts,
          ground: body.ground,
          rule: body.rule,
          until: utc(body.until),
        },
        action: `account_${body.kind}`,
        detail: {
          accountId: id,
          email: a.email,
          kind: body.kind,
          ground: body.ground,
          rule: body.rule,
          until: utc(body.until),
          access,
        },
        once: "accountId",
      });
    },
  );

  /** Ends the measure in force on an account. */
  app.delete<{ Params: { id: string } }>(
    "/api/accounts/:id/moderation",
    { preHandler: guard("people", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const access = await accessOf(sql, req.body);
      const body = LiftModeration.parse(req.body);
      const a = await account(id);
      await newerPortal(() => sql`select 1 from account_moderation limit 0`);
      return job({
        req,
        reply,
        kind: "account_moderation_lift",
        payload: { accountId: id, note: body.note },
        action: "account_measure_lifted",
        detail: { accountId: id, email: a.email, note: body.note, access },
      });
    },
  );
}
