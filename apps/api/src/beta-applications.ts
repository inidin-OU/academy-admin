/**
 * Settings → Beta applications: what people sent through the website's beta form (the site's table
 * site.beta_access_requests), answered here. The site promises an answer within 24 hours (its
 * confirmation mail), so the page shows how long each one has waited.
 *
 * Answering is one of two: a beta code (made in the portal's beta_codes, as on Settings → Beta codes,
 * with a note that names the application, never the person) put on the application, or a decline.
 * The console never sends the mail itself: the site's mail worker sends the answer, retried like its
 * confirmations, and then forgets the code (the portal keeps it). An application is answered once.
 *
 * The site's tables only under the role the site's deploy gives for them (its deploy/database-roles.sql,
 * migration 0013): academy_site_beta_reviewer reads the columns shown here and writes the answer,
 * nothing else of the site's, and the console's own role (staff, sessions, log) never runs on them.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import { newCode, shownCode, NewCodes } from "./beta-codes.js";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { guard } from "./guard.js";

const SITE_ROLE = "academy_site_beta_reviewer";
/** The site's promise in its confirmation mail. */
export const ANSWER_WITHIN_HOURS = 24;

const Filter = z.object({ show: z.enum(["open", "answered", "all"]).default("open") });
const Id = z.object({ id: z.uuid() });
/** The plan the code carries (as Settings → Beta codes): Enterprise unless chosen, an optional end. */
export const Invite = NewCodes.pick({ plan: true, planUntil: true }).strict();

interface Row {
  id: string;
  name: string;
  email: string;
  organisation: string;
  message: string;
  source: string;
  conversation: string;
  createdAt: Date;
  confirmationSentAt: Date | null;
  answer: "invited" | "declined" | null;
  answeredAt: Date | null;
  answerSentAt: Date | null;
}

/** The site's table, column or role missing: the website isn't at its migration 0013 yet. */
const missing = (err: unknown) =>
  ["42P01", "42703", "3F000", "42501", "22023"].includes((err as { code?: string }).code ?? "");
const notYet = (err: unknown): never => {
  if (missing(err))
    throw new AuthError(
      409,
      "site_outdated",
      "deploy the website with its migration 0013 first: it keeps the beta applications",
    );
  throw err;
};
/** The portal without its beta codes (its migration 0431/0437). */
const portalNotYet = (err: unknown): never => {
  const code = (err as { code?: string }).code;
  if (code === "42P01" || code === "42703")
    throw new AuthError(
      409,
      "portal_outdated",
      "update the portal first: it keeps the beta codes (its migrations 0431, 0437)",
    );
  throw err;
};

/** The note on the code: the application's short id, never the applicant's name or address. */
export const codeNote = (applicationId: string) => `Beta application ${applicationId.slice(0, 8)}`;

/** What the routes share: the log, the guards, the site's role and the check for an open application. */
function betaContext(db: Db, config: Config) {
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("betaApplications", "read") };
  const write = { preHandler: guard("betaApplications", "write") };

  const asSite = <T>(fn: (tx: Sql) => Promise<T>) =>
    db.admin.begin(async (tx) => {
      await tx.unsafe(`set local role ${SITE_ROLE}`);
      return fn(tx as unknown as Sql);
    }) as Promise<T>;

  /** Unanswered, or a clear 404/409. */
  async function open(id: string) {
    const [row] = await asSite(
      (tx) => tx<{ answer: string | null }[]>`select answer from site.beta_access_requests where id = ${id}`,
    ).catch(notYet);
    if (!row) throw new AuthError(404, "not_found", "no beta application with this id (kept 90 days)");
    if (row.answer) throw new AuthError(409, "already_answered", "this application is answered already");
  }

  return { db, auth, read, write, asSite, open };
}

type BetaContext = ReturnType<typeof betaContext>;

/** The applications with their counts, or an empty page while the site lacks its table. */
function registerApplicationList(app: FastifyInstance, ctx: BetaContext) {
  const { read, asSite } = ctx;
  app.get("/api/beta-applications", read, async (req) => {
    const { show } = Filter.parse(req.query);
    const now = Date.now();
    try {
      const rows = await asSite(
        (tx) => tx<Row[]>`
        select id, name, email, organisation, message, source, conversation, created_at, confirmation_sent_at, answer, answered_at, answer_sent_at
        from site.beta_access_requests
        where ${show === "open" ? tx`answer is null` : show === "answered" ? tx`answer is not null` : tx`true`}
        order by ${show === "open" ? tx`created_at` : tx`coalesce(answered_at, created_at) desc`}
        limit 500`,
      );
      const [counts] = await asSite(
        (tx) => tx<{ open: number; overdue: number; answered: number }[]>`
        select count(*) filter (where answer is null)::int as open,
          count(*) filter (where answer is null and created_at < now() - make_interval(hours => ${ANSWER_WITHIN_HOURS}))::int as overdue,
          count(*) filter (where answer is not null)::int as answered
        from site.beta_access_requests`,
      );
      return {
        available: true,
        answerWithinHours: ANSWER_WITHIN_HOURS,
        counts: counts!,
        applications: rows.map((r) => {
          const due = r.createdAt.getTime() + ANSWER_WITHIN_HOURS * 3_600_000;
          return {
            id: r.id,
            name: r.name,
            email: r.email,
            organisation: r.organisation,
            message: r.message,
            fromAssistant: r.source === "assistant",
            conversation: r.conversation || null,
            createdAt: r.createdAt.toISOString(),
            dueAt: new Date(due).toISOString(),
            overdue: !r.answer && due < now,
            confirmed: r.confirmationSentAt !== null,
            answer: r.answer,
            answeredAt: r.answeredAt?.toISOString() ?? null,
            answerSent: r.answerSentAt !== null,
          };
        }),
      };
    } catch (err) {
      if (missing(err))
        return {
          available: false,
          answerWithinHours: ANSWER_WITHIN_HOURS,
          counts: { open: 0, overdue: 0, answered: 0 },
          applications: [],
        };
      throw err;
    }
  });
}

/** Answering an application: an invitation with a beta code, or a kind no. */
function registerApplicationAnswers(app: FastifyInstance, ctx: BetaContext) {
  const { db, auth, write, asSite, open } = ctx;
  /**
   * A beta code for the applicant: made in the portal, then put on the application for the site to
   * send. If the application was answered meanwhile (two people at once), the new code goes again.
   */
  app.post("/api/beta-applications/:id/invite", write, async (req) => {
    const { id } = Id.parse(req.params);
    const body = Invite.parse(req.body ?? {});
    await open(id);
    let made: { id: string; code: string } | undefined;
    while (!made) {
      [made] = await db.core<{ id: string; code: string }[]>`
        insert into beta_codes (code, note, plan, plan_until) values (${newCode()}, ${codeNote(id)}, ${body.plan}, ${body.planUntil})
        on conflict (code) do nothing returning id, code`.catch(portalNotYet);
    }
    const shown = shownCode(made.code);
    let answered: { id: string }[];
    try {
      answered = await asSite(
        (tx) => tx<{ id: string }[]>`
        update site.beta_access_requests set answer = 'invited', answered_at = now(), beta_code = ${shown}, next_attempt_at = now()
        where id = ${id} and answer is null returning id`,
      );
    } catch (err) {
      await db.core`delete from beta_codes where id = ${made.id} and used_at is null`;
      return notYet(err);
    }
    if (answered.length === 0) {
      await db.core`delete from beta_codes where id = ${made.id} and used_at is null`;
      throw new AuthError(409, "already_answered", "this application is answered already");
    }
    await auth.audit(
      req.staff!.id,
      "beta_application_invited",
      { application: id, code: made.id, plan: body.plan, planUntil: body.planUntil },
      req.ip,
    );
    return { code: shown, plan: body.plan, planUntil: body.planUntil };
  });

  /** No place in the beta: the site sends a short, kind answer. */
  app.post("/api/beta-applications/:id/decline", write, async (req) => {
    const { id } = Id.parse(req.params);
    await open(id);
    const answered = await asSite(
      (tx) => tx<{ id: string }[]>`
      update site.beta_access_requests set answer = 'declined', answered_at = now(), next_attempt_at = now()
      where id = ${id} and answer is null returning id`,
    ).catch(notYet);
    if (answered.length === 0) throw new AuthError(409, "already_answered", "this application is answered already");
    await auth.audit(req.staff!.id, "beta_application_declined", { application: id }, req.ip);
    return { ok: true };
  });
}

/** The console's routes for the website's beta applications: the list and the answers. */
export function betaApplicationRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = betaContext(db, config);
  registerApplicationList(app, ctx);
  registerApplicationAnswers(app, ctx);
}
