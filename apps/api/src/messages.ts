/** The routes of the platform's messages and announcements, sealed with the console's own key. */
import type { FastifyInstance } from "fastify";
import type postgres from "postgres";
import { z } from "zod";
import { can } from "./access.js";
import { Auth, AuthError } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { openSecret, sealSecret } from "./org-audit.js";

type Fragment = postgres.PendingQuery<postgres.Row[]>;
const Id = z.object({ id: z.uuid() });
const PREVIEW = 140;
/** As the portal's contracts (inbox.ts). */
const AUDIENCES = ["everyone", "org_admins", "organisation", "platform_accounts"] as const;
const Body = z.string().trim().min(1).max(10_000);
const Subject = z.string().trim().min(1).max(200);
/** What starting a conversation takes: the person, a subject and the first message. */
export const Start = z.object({ recipientAccountId: z.uuid(), subject: Subject, body: Body });
/** What a further message of the team takes: its text. */
export const Post = z.object({ body: Body });
/** What an announcement takes: its audience (an organisation's names it), a subject and the text. */
export const Announcement = z
  .object({ audience: z.enum(AUDIENCES), tenantId: z.uuid().optional(), subject: Subject, body: Body })
  .refine((a) => (a.audience === "organisation") === !!a.tenantId, {
    message: "an organisation's announcement names the organisation, and only it",
    path: ["tenantId"],
  });

type ConversationRow = {
  id: string;
  subject: Buffer;
  accountId: string;
  name: string;
  email: string;
  organisation: string | null;
  lastMessageAt: Date;
  personReadAt: Date | null;
  unread: number;
};

/**
 * Messages between the platform's team and anyone on the platform (the portal's ADR 0027): the team
 * starts them, the person answers in the same conversation; announcements are one conversation per
 * person reached. Sealed with the console's own key (portal ADR 0442), as the portal seals them. The console's people
 * are no portal accounts: their messages have no author account (the portal shows "the platform
 * team"); the console keeps who wrote what in its own log and shows that name here. There is no
 * email; the person sees the unread count when the portal next loads it (the portal's live events
 * run over its Redis, which the console can't reach).
 */
export function messageRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = messageContext(db, config);
  registerConversations(app, ctx);
  registerAnnouncements(app, ctx);
  registerConversation(app, ctx);
}

/** What the message routes share: built once per registration, before the first route. */
function messageContext(db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  const key = () => {
    if (!config.consoleKey)
      throw new AuthError(409, "no_console_key", "the console can't seal messages (CONSOLE_KMS_KEY)");
    return config.consoleKey;
  };
  const seal = (text: string) => sealSecret(key(), text);
  const unseal = (sealed: Buffer) => {
    try {
      return openSecret(key(), sealed);
    } catch {
      return "…";
    }
  };
  /** Who wrote a message (as `m`) with a portal account; the console's team members are filled in by withTeamAuthors. */
  const author = sql`(select a.name from accounts a where a.id = m.author_account_id)`;
  /** A team message without a portal account: the console's team member, as the console's log says. */
  const withTeamAuthors = async <T extends { id: string; author: string | null }>(list: T[]): Promise<T[]> => {
    const names = await auth.actors(
      ["platform_message_sent"],
      "messageId",
      list.filter((m) => m.author === null).map((m) => m.id),
    );
    return list.map((m) => (m.author === null ? { ...m, author: names.get(m.id)?.name ?? null } : m));
  };

  const rows = (where: Fragment) => sql<ConversationRow[]>`
    select c.id, c.subject, c.account_id, a.name, a.email, t.name as organisation, c.last_message_at, c.person_read_at,
      (select count(*)::int from platform_messages m where m.conversation_id = c.id and not m.from_team
        and m.created_at > coalesce(c.team_read_at, '-infinity')) as unread
    from platform_conversations c join accounts a on a.id = c.account_id left join tenants t on t.id = a.tenant_id
    where ${where}
    order by c.last_message_at desc
    limit 300`;

  async function summaries(list: ConversationRow[]) {
    if (!list.length) return [];
    const last = await withTeamAuthors(
      await sql<
        {
          id: string;
          conversationId: string;
          fromTeam: boolean;
          author: string | null;
          body: Buffer;
          createdAt: Date;
        }[]
      >`
      select distinct on (m.conversation_id) m.id, m.conversation_id, m.from_team, ${author} as author, m.body, m.created_at
      from platform_messages m where m.conversation_id in ${sql(list.map((c) => c.id))}
      order by m.conversation_id, m.created_at desc`,
    );
    return list.map((c) => {
      const l = last.find((m) => m.conversationId === c.id);
      const body = l ? unseal(l.body) : "";
      return {
        id: c.id,
        subject: unseal(c.subject),
        person: { accountId: c.accountId, name: c.name, email: c.email, organisation: c.organisation },
        lastMessage: l
          ? {
              fromTeam: l.fromTeam,
              author: l.author,
              preview: body.length > PREVIEW ? `${body.slice(0, PREVIEW)}…` : body,
              createdAt: l.createdAt.toISOString(),
            }
          : null,
        lastMessageAt: c.lastMessageAt.toISOString(),
        unread: c.unread,
      };
    });
  }

  /** A message of the team; the conversation moves up and counts as read by the team. */
  async function post(staffId: string, ip: string, conversationId: string, text: string) {
    const [m] = await sql<{ id: string }[]>`
      insert into platform_messages (conversation_id, author_account_id, from_team, body) values (${conversationId}, null, true, ${seal(text)}) returning id`;
    await sql`update platform_conversations set last_message_at = now(), team_read_at = now() where id = ${conversationId}`;
    await auth.audit(staffId, "platform_message_sent", { conversationId, messageId: m!.id }, ip);
    return m!.id;
  }

  return { sql, auth, seal, unseal, author, withTeamAuthors, rows, summaries, post };
}

type MessageContext = ReturnType<typeof messageContext>;

/** The team's list of conversations, starting one, and the organisations an announcement can go to. */
function registerConversations(app: FastifyInstance, ctx: MessageContext) {
  const { sql, seal, rows, summaries, post } = ctx;
  // An announcement's conversations reach the team's list once the person answered.
  app.get("/api/messages", { preHandler: guard("messages", "read") }, async () => ({
    conversations: await summaries(
      await rows(
        sql`(c.announcement_id is null or exists (select 1 from platform_messages r where r.conversation_id = c.id and not r.from_team))`,
      ),
    ),
  }));

  app.post("/api/messages", { preHandler: guard("messages", "write") }, async (req, reply) => {
    const body = Start.parse(req.body);
    const [target] = await sql<{ id: string }[]>`select id from accounts where id = ${body.recipientAccountId}`;
    if (!target) throw new AuthError(404, "not_found", "no such person");
    const subject = seal(body.subject);
    const [c] = await sql<
      { id: string }[]
    >`insert into platform_conversations (account_id, subject, started_by) values (${target.id}, ${subject}, null) returning id`;
    await post(req.staff!.id, req.ip, c!.id, body.body);
    return reply.code(201).send({ id: c!.id });
  });

  /** The organisations an announcement can go to (support doesn't read the organisations page). */
  app.get("/api/messages/organisations", { preHandler: guard("messages", "read") }, async () => ({
    organisations: await sql<{ id: string; name: string }[]>`select id, name from tenants order by name limit 2000`,
  }));
}

/** Sending an announcement to everyone it reaches, and the list of those sent. */
function registerAnnouncements(app: FastifyInstance, ctx: MessageContext) {
  const { sql, auth, seal, unseal } = ctx;
  /** Who an announcement reaches: accounts with a membership still in use, or platform accounts (the platform's team has no portal account). */
  const audienceOf = (audience: (typeof AUDIENCES)[number], tenantId: string | undefined) => {
    const live = (extra: Fragment) =>
      sql`exists (select 1 from users u where u.account_id = a.id and u.erased_at is null and u.suspended_at is null and ${extra})`;
    const who =
      audience === "everyone"
        ? sql`(a.tenant_id is null or ${live(sql`true`)})`
        : audience === "org_admins"
          ? live(sql`u.roles && array['global_admin', 'org_admin']`)
          : audience === "organisation"
            ? live(sql`u.tenant_id = ${tenantId!}`)
            : sql`a.tenant_id is null`;
    return sql`select a.id from accounts a where ${who}`;
  };

  app.post("/api/announcements", { preHandler: guard("messages", "write") }, async (req, reply) => {
    const body = Announcement.parse(req.body);
    if (body.tenantId) {
      const [org] = await sql`select 1 from tenants where id = ${body.tenantId}`;
      if (!org) throw new AuthError(404, "not_found", "no such organisation");
    }
    // Sealed once: every copy carries the same sealed subject and text.
    const subject = seal(body.subject);
    const text = seal(body.body);
    const sent = await sql.begin(async (tx) => {
      const [a] = await tx<{ id: string }[]>`
        insert into platform_announcements (subject, audience, tenant_id, sent_by) values (${subject}, ${body.audience}, ${body.tenantId ?? null}, null) returning id`;
      const made = await tx`
        with c as (
          insert into platform_conversations (account_id, subject, started_by, announcement_id, team_read_at)
          select r.id, ${subject}, null, ${a!.id}, now() from (${audienceOf(body.audience, body.tenantId)}) r
          returning id
        )
        insert into platform_messages (conversation_id, author_account_id, from_team, body) select c.id, null, true, ${text} from c`;
      await tx`update platform_announcements set recipients = ${made.count} where id = ${a!.id}`;
      return { id: a!.id, recipients: made.count };
    });
    await auth.audit(
      req.staff!.id,
      "announcement_sent",
      { id: sent.id, audience: body.audience, tenantId: body.tenantId ?? null, recipients: sent.recipients },
      req.ip,
    );
    return reply.code(201).send(sent);
  });

  app.get("/api/announcements", { preHandler: guard("messages", "read") }, async () => {
    const list = await sql<
      {
        id: string;
        subject: Buffer;
        audience: string;
        organisation: string | null;
        sentBy: string | null;
        createdAt: Date;
        recipients: number;
        read: number;
        replied: number;
      }[]
    >`
      select p.id, p.subject, p.audience, t.name as organisation, p.created_at, p.recipients,
        (select a.name from accounts a where a.id = p.sent_by) as sent_by,
        (select count(*)::int from platform_conversations c where c.announcement_id = p.id and c.person_read_at is not null) as read,
        (select count(distinct c.id)::int from platform_conversations c join platform_messages m on m.conversation_id = c.id
          where c.announcement_id = p.id and not m.from_team) as replied
      from platform_announcements p left join tenants t on t.id = p.tenant_id
      order by p.created_at desc limit 100`;
    // Sent from the console: its team member, as the console's log says.
    const team = await auth.actors(
      ["announcement_sent"],
      "id",
      list.filter((p) => p.sentBy === null).map((p) => p.id),
    );
    return {
      announcements: list.map((p) => ({
        id: p.id,
        subject: unseal(p.subject),
        audience: p.audience,
        organisation: p.organisation,
        sentBy: p.sentBy ?? team.get(p.id)?.name ?? null,
        sentAt: p.createdAt.toISOString(),
        recipients: p.recipients,
        read: p.read,
        replied: p.replied,
      })),
    };
  });
}

/** One conversation: reading it, marking it read by the team, and answering in it. */
function registerConversation(app: FastifyInstance, ctx: MessageContext) {
  const { sql, unseal, author, withTeamAuthors, rows, summaries, post } = ctx;
  app.get<{ Params: { id: string } }>("/api/messages/:id", { preHandler: guard("messages", "read") }, async (req) => {
    const { id } = Id.parse(req.params);
    const [c] = await rows(sql`c.id = ${id}`);
    if (!c) throw new AuthError(404, "not_found", "no such conversation");
    const canReply = can(req.staff!.roles, "support", "write");
    const [summary] = await summaries([c]);
    const messages = await withTeamAuthors(
      await sql<{ id: string; fromTeam: boolean; author: string | null; body: Buffer; createdAt: Date }[]>`
      select m.id, m.from_team, ${author} as author, m.body, m.created_at
      from platform_messages m where m.conversation_id = ${id} order by m.created_at, m.id limit 1000`,
    );
    return {
      conversation: {
        ...summary!,
        canReply,
        otherReadAt: c.personReadAt?.toISOString() ?? null,
        messages: messages.map((m) => ({
          id: m.id,
          fromTeam: m.fromTeam,
          author: m.author,
          body: unseal(m.body),
          createdAt: m.createdAt.toISOString(),
        })),
      },
    };
  });

  /**
   * The team has read the conversation: the page says so when someone who answers opens it. Reading
   * (GET above) changes nothing, so auditors and read tokens leave it unread for those who answer.
   */
  app.post<{ Params: { id: string } }>(
    "/api/messages/:id/read",
    { preHandler: guard("messages", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const [c] = await sql`update platform_conversations set team_read_at = now() where id = ${id} returning 1`;
      if (!c) throw new AuthError(404, "not_found", "no such conversation");
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/messages/:id",
    { preHandler: guard("messages", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const body = Post.parse(req.body);
      const [c] = await sql`select 1 from platform_conversations where id = ${id}`;
      if (!c) throw new AuthError(404, "not_found", "no such conversation");
      return reply.code(201).send({ id: await post(req.staff!.id, req.ip, id, body.body) });
    },
  );
}
