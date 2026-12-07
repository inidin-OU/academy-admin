/** The public community's routes: moderators, the general areas, and reports, posts and mutes as platform jobs. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type postgres from "postgres";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { appointable } from "./appointable.js";
import { guard } from "./guard.js";
import { answer, ask, wait, WAIT_MS, type JobKind } from "./platform-jobs.js";

/** A moderator to name: the address of the account, lowercased. */
export const Moderator = z.object({
  email: z
    .email()
    .max(320)
    .transform((s) => s.toLowerCase()),
});
const Id = z.object({ id: z.uuid() });
const MuteParams = z.object({ id: z.uuid(), accountId: z.uuid() });

/** As the portal's contracts (DECISION_GROUNDS of its notices). */
const GROUNDS = ["law", "terms"] as const;
const rule = z.string().trim().max(500).default("");
/** A new general area: its title, description and who may post or ask. */
export const NewArea = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(""),
  moderatorsPost: z.boolean().default(false),
  questions: z.boolean().default(false),
});
/** A change to a general area: only the fields given change. */
export const AreaChange = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  moderatorsPost: z.boolean().optional(),
  questions: z.boolean().optional(),
  position: z.number().int().min(0).max(1000).optional(),
  archived: z.boolean().optional(),
});
/** A decision on a report: keep or hide the post, with the facts, ground and rule. */
export const Resolve = z.object({
  outcome: z.enum(["kept", "hidden"]),
  facts: z.string().trim().max(3000).default(""),
  ground: z.enum(GROUNDS).default("terms"),
  rule,
});
/** Why a post of a platform area is removed: the reason and the rule. */
export const RemovePost = z.object({ reason: z.string().trim().min(10).max(3000), rule });
/** Muting someone in a platform area: who, for how many days, and why. */
export const Mute = z.object({
  accountId: z.uuid(),
  days: z.number().int().min(1).max(365),
  reason: z.string().trim().min(1).max(500),
  rule,
});

/** One platform job the routes ask for: its kind and payload, and the audit action with its detail. */
interface JobAsk {
  kind: JobKind;
  payload: Record<string, unknown>;
  action: string;
  detail: Record<string, unknown>;
}

/** What the community routes share: the portal's connection, the audit, the guards and the job asker. */
interface CommunityCtx {
  sql: Db["core"];
  auth: Auth;
  read: { preHandler: ReturnType<typeof guard> };
  write: { preHandler: ReturnType<typeof guard> };
  platformArea: () => postgres.PendingQuery<postgres.Row[]>;
  job: (req: FastifyRequest, reply: FastifyReply, ask: JobAsk) => Promise<FastifyReply>;
}

/**
 * The public community (the portal's community board, its ADR 0082 and 0450): the platform's own
 * areas are the console's. Here the team makes and changes the general areas, decides the reports of
 * the platform's areas, removes posts and mutes people there, and names the moderators who keep
 * order in them in the portal. What needs the portal's mail, trash and statements of reasons
 * (deciding, removing, muting) is a platform job the portal does; the areas and the moderators are
 * rows the console writes itself. An organisation's areas stay with its administrators.
 */
export function communityRoutes(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const read = { preHandler: guard("community", "read") };
  const write = { preHandler: guard("community", "write") };
  /**
   * The areas the console decides in (`ar`): the general ones. The rooms of the platform's Creative
   * Space are moderated by their owners and trainers in the portal; the console never reads the
   * spaces themselves (core-grants.ts, VIA_FUNCTIONS).
   */
  const platformArea = () => sql`ar.kind = 'general'`;

  /** Asks the portal for a decision and answers as soon as it is done (or 202 while it is on its way). */
  async function job(req: FastifyRequest, reply: FastifyReply, { kind, payload, action, detail }: JobAsk) {
    const id = await ask(sql, kind, payload, req.staff!);
    await auth.audit(req.staff!.id, action, { ...detail, job: id }, req.ip);
    const out = answer(await wait(sql, id, WAIT_MS));
    return reply.code(out.status).send(out.body);
  }
  const ctx: CommunityCtx = { sql, auth, read, write, platformArea, job };
  registerModerators(app, ctx);
  registerAreas(app, ctx);
  registerReports(app, ctx);
  registerMutes(app, ctx);
}

/** The moderators of the general areas. */
function registerModerators(app: FastifyInstance, ctx: CommunityCtx) {
  const { sql, auth, read, write } = ctx;
  const moderators = async () => {
    const rows = await sql<{ accountId: string; email: string; name: string; since: Date }[]>`
      select a.id as account_id, a.email, a.name, m.granted_at as since from community_moderators m join accounts a on a.id = m.account_id order by a.email`;
    return { moderators: rows.map((r) => ({ ...r, since: r.since.toISOString() })) };
  };

  app.get("/api/community/moderators", read, moderators);

  app.post("/api/community/moderators", write, async (req) => {
    const { email } = Moderator.parse(req.body);
    const acc = await appointable(sql, email);
    await sql`insert into community_moderators (account_id, granted_by) values (${acc.id}, null) on conflict do nothing`;
    await auth.audit(req.staff!.id, "community_moderator_added", { id: acc.id }, req.ip);
    return moderators();
  });

  app.delete<{ Params: { id: string } }>("/api/community/moderators/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    await sql`delete from community_moderators where account_id = ${id}`;
    await auth.audit(req.staff!.id, "community_moderator_removed", { id }, req.ip);
    return moderators();
  });
}

/** The general areas: listed, made and changed by the console itself. */
function registerAreas(app: FastifyInstance, ctx: CommunityCtx) {
  const { sql, auth, read, write } = ctx;
  type AreaRow = {
    id: string;
    title: string;
    description: string;
    moderatorsPost: boolean;
    questions: boolean;
    position: number;
    archived: boolean;
    topics: number;
    createdAt: Date;
  };
  const areas = async () => {
    const rows = await sql<AreaRow[]>`
      select ar.id, ar.title, ar.description, ar.moderators_post, ar.questions, ar.position, ar.archived, ar.created_at,
        (select count(*)::int from community_topics t where t.area_id = ar.id) as topics
      from community_areas ar where ar.kind = 'general' order by ar.archived, ar.position, ar.title`;
    return { areas: rows.map(({ createdAt, ...r }) => ({ ...r, createdAt: createdAt.toISOString() })) };
  };
  const generalArea = async (id: string) => {
    const [a] = await sql<{ id: string }[]>`select id from community_areas where id = ${id} and kind = 'general'`;
    if (!a) throw new AuthError(404, "not_found", "no such general area");
    return a;
  };

  app.get("/api/community/areas", read, areas);

  app.post("/api/community/areas", write, async (req, reply) => {
    const body = NewArea.parse(req.body);
    const [n] = await sql<{ n: number }[]>`select count(*)::int as n from community_areas where kind = 'general'`;
    if (n!.n >= 100) throw new AuthError(409, "community_limit", "at most 100 general areas");
    const [created] = await sql<{ id: string }[]>`
      insert into community_areas (kind, title, description, moderators_post, questions, position, created_by)
      values ('general', ${body.title}, ${body.description}, ${body.moderatorsPost}, ${body.questions}, ${n!.n}, null) returning id`;
    await auth.audit(req.staff!.id, "community_area_created", { id: created!.id, title: body.title }, req.ip);
    return reply.code(201).send(await areas());
  });

  app.patch<{ Params: { id: string } }>("/api/community/areas/:id", write, async (req) => {
    const { id } = Id.parse(req.params);
    const body = AreaChange.parse(req.body);
    await generalArea(id);
    await sql`
      update community_areas set
        title = coalesce(${body.title ?? null}, title), description = coalesce(${body.description ?? null}, description),
        moderators_post = coalesce(${body.moderatorsPost ?? null}, moderators_post), questions = coalesce(${body.questions ?? null}, questions),
        position = coalesce(${body.position ?? null}, position), archived = coalesce(${body.archived ?? null}, archived)
      where id = ${id}`;
    await auth.audit(req.staff!.id, "community_area_changed", { id, ...body }, req.ip);
    return areas();
  });
}

/** Reports and posts in the platform's areas: deciding and removing are platform jobs the portal does. */
function registerReports(app: FastifyInstance, ctx: CommunityCtx) {
  const { sql, read, write, platformArea, job } = ctx;
  app.get("/api/community/reports", read, async () => {
    const rows = await sql<
      {
        id: string;
        areaId: string;
        areaTitle: string;
        topicId: string;
        topicTitle: string;
        postId: string;
        body: string;
        hidden: boolean;
        authorId: string | null;
        authorName: string | null;
        authorEmail: string | null;
        reason: string;
        reporter: string | null;
        notice: boolean;
        createdAt: Date;
      }[]
    >`
      select rp.id, ar.id as area_id, ar.title as area_title, t.id as topic_id, t.title as topic_title, p.id as post_id,
        case when p.deleted_at is null then p.body else '' end as body, p.hidden, p.author_id, au.name as author_name, au.email as author_email,
        rp.reason, (select name from accounts where id = rp.reporter_id) as reporter, rp.notice_id is not null as notice, rp.created_at
      from community_reports rp join community_posts p on p.id = rp.post_id join community_topics t on t.id = p.topic_id
      join community_areas ar on ar.id = t.area_id left join accounts au on au.id = p.author_id
      where rp.resolved_at is null and ${platformArea()}
      order by rp.created_at limit 200`;
    return { reports: rows.map(({ createdAt, ...r }) => ({ ...r, createdAt: createdAt.toISOString() })) };
  });

  /** Keeps or hides the reported post; one decision settles every report of it and its notices. */
  app.post<{ Params: { id: string } }>("/api/community/reports/:id/resolve", write, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const body = Resolve.parse(req.body);
    if (body.outcome === "hidden" && body.facts.length < 10)
      throw new AuthError(
        400,
        "reason_required",
        "say why the post is hidden (at least 10 characters): its author is told",
      );
    return job(req, reply, {
      kind: "community_report_resolve",
      payload: { reportId: id, ...body },
      action: "community_report_resolved",
      detail: {
        id,
        outcome: body.outcome,
        ground: body.ground,
        rule: body.rule,
      },
    });
  });

  /** Removes a post of a platform area; its author gets the statement of reasons. */
  app.post<{ Params: { id: string } }>("/api/community/posts/:id/remove", write, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const body = RemovePost.parse(req.body);
    return job(req, reply, {
      kind: "community_post_remove",
      payload: { postId: id, ...body },
      action: "community_post_removed",
      detail: {
        id,
        rule: body.rule,
      },
    });
  });
}

/** Mutes in the platform's areas: listed here, set and lifted as platform jobs. */
function registerMutes(app: FastifyInstance, ctx: CommunityCtx) {
  const { sql, read, write, platformArea, job } = ctx;
  app.get("/api/community/mutes", read, async () => {
    const rows = await sql<
      {
        areaId: string;
        areaTitle: string;
        accountId: string;
        name: string;
        email: string;
        until: Date;
        reason: string;
        createdAt: Date;
      }[]
    >`
      select ar.id as area_id, ar.title as area_title, a.id as account_id, a.name, a.email, m.until, m.reason, m.created_at
      from community_mutes m join community_areas ar on ar.id = m.area_id join accounts a on a.id = m.account_id
      where m.until > now() and ${platformArea()} order by m.until`;
    return {
      mutes: rows.map(({ until, createdAt, ...r }) => ({
        ...r,
        until: until.toISOString(),
        createdAt: createdAt.toISOString(),
      })),
    };
  });

  /** Mutes someone in a platform area for some days; the reason reaches them as a statement of reasons. */
  app.post<{ Params: { id: string } }>("/api/community/areas/:id/mutes", write, async (req, reply) => {
    const { id } = Id.parse(req.params);
    const body = Mute.parse(req.body);
    return job(req, reply, {
      kind: "community_mute",
      payload: { areaId: id, ...body },
      action: "community_muted",
      detail: {
        areaId: id,
        accountId: body.accountId,
        days: body.days,
      },
    });
  });

  app.delete<{ Params: { id: string; accountId: string } }>(
    "/api/community/areas/:id/mutes/:accountId",
    write,
    async (req, reply) => {
      const { id, accountId } = MuteParams.parse(req.params);
      return job(req, reply, {
        kind: "community_unmute",
        payload: { areaId: id, accountId },
        action: "community_unmuted",
        detail: {
          areaId: id,
          accountId,
        },
      });
    },
  );
}
