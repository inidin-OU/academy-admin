/** The routes of the platform's support tickets, and what became of the mails about them. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { can } from "./access.js";
import { Auth, AuthError, type Staff } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { guard } from "./guard.js";
import { codeOf, finished, type JobView, type Pending } from "./platform-jobs.js";
import { ticketFileRoute } from "./ticket-file-route.js";
import { tellNow } from "./ticket-mail.js";

/** As the portal's contracts (tickets.ts). */
const STATUSES = ["new", "open", "waiting", "resolved", "closed"] as const;
const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
/**
 * "privacy": the portal's notice that a platform account restricted processing or had it lifted (Art. 19, its ADR 0293).
 * "data_request": a request or an instruction about data; an open one carries an erasure on instruction (its ADR 0439).
 */
export const CATEGORIES = [
  "question",
  "problem",
  "access",
  "billing",
  "content",
  "other",
  "report",
  "server",
  "complaint",
  "privacy",
  "data_request",
] as const;
type Status = (typeof STATUSES)[number];
type Priority = (typeof PRIORITIES)[number];
const SLA_HOURS: Record<Priority, { response: number; resolution: number }> = {
  urgent: { response: 1, resolution: 8 },
  high: { response: 4, resolution: 24 },
  normal: { response: 8, resolution: 72 },
  low: { response: 24, resolution: 168 },
};
/** The list's filters: the status (active by default), one person's tickets, one category. */
export const ListQuery = z.object({
  status: z.union([z.enum(STATUSES), z.literal("active"), z.literal("all")]).default("active"),
  /** Only one person's tickets: those of the account itself and of its memberships (a free learner's page links them). */
  account: z.uuid().optional(),
  /** Only one category, e.g. the data protection notices ("privacy"). */
  category: z.enum(CATEGORIES).optional(),
});
/** An answer the reporter sees, or a note only the platform's side reads (internal). */
export const Reply = z.object({ body: z.string().trim().min(1).max(20_000), internal: z.boolean().default(false) });
/** `assigneeId`: one of the console's team (admin or support), null for nobody (the portal's ADR 0450). */
export const Change = z.object({
  status: z.enum(STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  assigneeId: z.uuid().nullable().optional(),
});
/** Merging a ticket: the number of the ticket that takes it in. */
export const Merge = z.object({ into: z.number().int().positive() });
/** A prepared answer of the platform's team: its title and text. */
export const Canned = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(20_000),
});
const Id = z.object({ id: z.uuid() });

/** An "assigned" event's value: only that someone is on it now ("platform"); the portal and the console read a null as taken off. */
const assignedValue = (staffId: string | null | undefined) => (staffId ? "platform" : null);

/**
 * What became of a mail the portal sends for a platform job: sent, nobody to tell, failed (with the console's code),
 * or still on its way.
 */
export function mailOf(job: JobView | Pending) {
  if (!finished(job)) return { jobId: job.id, status: job.status, told: null, code: null, detail: null };
  return {
    jobId: job.id,
    status: job.status,
    told: job.status === "done" ? job.result?.told === true : false,
    code: job.status === "failed" ? codeOf(job.error) : null,
    detail: job.status === "failed" ? job.detail : null,
  };
}

/**
 * What became of the reporter's mail (the console sends it itself, its ADR 0004): sent, nobody to
 * tell, or failed with the reason (it is tried again by the ticket mails' rounds).
 */
export function mailSent(out: { told: boolean; error: string | null }) {
  return {
    jobId: null,
    status: out.error ? ("failed" as const) : ("done" as const),
    told: out.told,
    code: out.error ? "mail_failed" : null,
    detail: out.error,
  };
}

interface Row {
  id: string;
  number: string;
  tenantId: string | null;
  tenantName: string | null;
  reporterAccountId: string | null;
  reporterUserId: string | null;
  reporterName: string;
  reporterEmail: string;
  reporterUserAccountId: string | null;
  queue: "organisation" | "platform";
  escalatedAt: Date | null;
  subject: string;
  category: string;
  priority: Priority;
  status: Status;
  assigneeStaffId: string | null;
  context: Record<string, string>;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
  rating: number | null;
  ratingComment: string | null;
  mergedInto: string | null;
  mergedNumber: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const HOUR = 3600_000;
/** The deadlines still open, and which passed; nothing runs while the ticket waits for its reporter. */
function slaOf(t: Row, now = Date.now()) {
  const hours = SLA_HOURS[t.priority];
  const settled = t.status === "resolved" || t.status === "closed";
  const respondBy = !t.firstResponseAt && !settled ? new Date(t.createdAt.getTime() + hours.response * HOUR) : null;
  const resolveBy = !settled ? new Date(t.createdAt.getTime() + hours.resolution * HOUR) : null;
  const overdue =
    t.status === "waiting"
      ? null
      : respondBy && respondBy.getTime() < now
        ? "response"
        : resolveBy && resolveBy.getTime() < now
          ? "resolution"
          : null;
  return { respondBy: respondBy?.toISOString() ?? null, resolveBy: resolveBy?.toISOString() ?? null, overdue };
}

/** A ticket as the lists show it, with who is on it and its deadlines. */
const summary = (t: Row, staff: Map<string, { name: string; email: string }>) => ({
  id: t.id,
  number: Number(t.number),
  subject: t.subject,
  category: t.category,
  priority: t.priority,
  status: t.status,
  queue: t.queue,
  escalated: !!t.escalatedAt,
  organisation: t.tenantId ? { id: t.tenantId, name: t.tenantName ?? "" } : null,
  // The reporter's account (theirs, or their membership's), to open their data protection view from a privacy ticket.
  reporter: {
    name: t.reporterName,
    email: t.reporterEmail,
    accountId: t.reporterAccountId ?? t.reporterUserAccountId,
  },
  assignee: t.assigneeStaffId
    ? {
        staffId: t.assigneeStaffId,
        name: staff.get(t.assigneeStaffId)?.name ?? "",
        email: staff.get(t.assigneeStaffId)?.email ?? "",
      }
    : null,
  sla: slaOf(t),
  rating: t.rating,
  mergedInto: t.mergedInto && t.mergedNumber ? { id: t.mergedInto, number: Number(t.mergedNumber) } : null,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

/**
 * The platform's support tickets (the portal's ADR 0026): the platform queue only, which the
 * platform's team handles (support writes, auditors read). Tickets of an organisation's own queue
 * stay with its administrators and aren't found here. The console's people are no portal accounts:
 * their answers, notes and changes carry no author (the portal shows "someone" from the platform's
 * side); the console's log keeps who it was and this page shows that name. After an answer the
 * reporter sees, or a change of status, the console asks the portal for the reporter's email (a
 * platform job, ticket_answered): the same mail the portal sends when its own team answers. The
 * answer or change stands whatever becomes of the mail; the page shows how it went. Attachments are
 * listed; their files live in the portal's object store. Who is on a ticket is one of the console's
 * own team (`platform.ticket_assignments`, the portal's ADR 0450), whom the portal mails about it.
 */
export function ticketRoutes(app: FastifyInstance, db: Db, config: Config) {
  const ctx = ticketContext(app, db, config);
  registerTicketReading(app, ctx);
  registerTicketChanges(app, ctx);
  registerCannedReplies(app, ctx);
}

/** What the ticket routes share: built once per registration, before the first of its own routes. */
function ticketContext(app: FastifyInstance, db: Db, config: Config) {
  const sql = db.core;
  const auth = new Auth(db.admin, config);
  // A ticket's attachment, through a link the console signs.
  ticketFileRoute(app, db, config);
  const SELECT = sql`
    select t.*, t.number::text as number, o.name as tenant_name,
      coalesce(ru.name, ra.name, '') as reporter_name, coalesce(ru.email, ra.email, '') as reporter_email, ru.account_id as reporter_user_account_id,
      ta.staff_id as assignee_staff_id, mt.number::text as merged_number
    from support_tickets t
    left join support_tickets mt on mt.id = t.merged_into
    left join tenants o on o.id = t.tenant_id
    left join users ru on ru.id = t.reporter_user_id
    left join accounts ra on ra.id = t.reporter_account_id
    left join ticket_assignments ta on ta.ticket_id = t.id`;
  /** The team's names and emails, read with the console's own role (its schema `admin`). */
  const team = async () =>
    new Map(
      (await db.admin<{ id: string; name: string; email: string }[]>`select id, name, email from admin.staff`).map(
        (s) => [s.id, s],
      ),
    );

  /** A ticket of the platform's queue; 404 for every other, so ticket ids reveal nothing. */
  async function load(id: string): Promise<Row> {
    const [t] = await sql<Row[]>`${SELECT} where t.id = ${id} and t.queue = 'platform'`;
    if (!t) throw new AuthError(404, "not_found", "no such ticket");
    return t;
  }

  const detail = (t: Row, canWrite: boolean) => ticketDetail({ sql, auth, team }, t, canWrite);

  /**
   * The reporter's mail about a reply or the status, sent by the console itself (ticket-mail.ts). It
   * never fails the answer: what became of it goes back beside the ticket.
   */
  async function tellReporter(_staff: Staff, ticketId: string, news: "reply" | "status") {
    const out = await tellNow(db, config, ticketId, news).catch((err: unknown) => {
      app.log.error(err);
      return { told: false, error: "the mail couldn't be queued" };
    });
    return { id: null, mail: mailSent(out) };
  }

  /** An event of the platform's side; the console's people are no portal accounts, so no actor. */
  const event = async (ticketId: string, kind: string, value: string | null) => {
    const [e] = await sql<
      { id: string }[]
    >`insert into support_ticket_events (ticket_id, actor_account_id, actor_user_id, kind, value) values (${ticketId}, null, null, ${kind}, ${value}) returning id`;
    return Number(e!.id);
  };

  /** Who may be put on a ticket: the console's administrators and support who aren't disabled. */
  const assignees = () => db.admin<{ staffId: string; name: string; email: string }[]>`
    select id as staff_id, name, email from admin.staff where disabled_at is null and roles && array['admin', 'support']::text[] order by name`;

  return { sql, auth, SELECT, team, load, detail, tellReporter, event, assignees };
}

type TicketContext = ReturnType<typeof ticketContext>;

/** The platform queue's list, one ticket, and the team's answers and notes. */
function registerTicketReading(app: FastifyInstance, ctx: TicketContext) {
  const { sql, auth, SELECT, team, load, detail, tellReporter, event } = ctx;
  app.get("/api/tickets", { preHandler: guard("tickets", "read") }, async (req) => {
    const q = ListQuery.parse(req.query);
    const status =
      q.status === "all"
        ? sql`true`
        : q.status === "active"
          ? sql`t.status not in ('resolved', 'closed')`
          : sql`t.status = ${q.status}`;
    const rows = await sql<Row[]>`
      ${SELECT} where t.queue = 'platform' and ${status}
        ${q.account ? sql`and (t.reporter_account_id = ${q.account} or ru.account_id = ${q.account})` : sql``}
        ${q.category ? sql`and t.category = ${q.category}` : sql``}
      order by case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, t.updated_at desc
      limit 500`;
    const staff = await team();
    return { tickets: rows.map((r) => summary(r, staff)) };
  });

  app.get<{ Params: { id: string } }>("/api/tickets/:id", { preHandler: guard("tickets", "read") }, async (req) => {
    const { id } = Id.parse(req.params);
    return { ticket: await detail(await load(id), can(req.staff!.roles, "support", "write")) };
  });

  /**
   * An answer or a note of the platform's side. The first answer the reporter sees stops the response
   * deadline and puts a new ticket in work.
   */
  app.post<{ Params: { id: string } }>(
    "/api/tickets/:id/messages",
    { preHandler: guard("tickets", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const body = Reply.parse(req.body);
      const t = await load(id);
      const [message] = await sql<{ id: string }[]>`
      insert into support_ticket_messages (ticket_id, author_account_id, author_user_id, side, body, internal)
      values (${t.id}, null, null, 'platform', ${body.body}, ${body.internal}) returning id`;
      const next: Status | null = !body.internal && t.status === "new" ? "open" : null;
      await sql`
      update support_tickets set updated_at = now(), status = coalesce(${next}, status),
        first_response_at = ${!body.internal ? sql`coalesce(first_response_at, now())` : sql`first_response_at`},
        resolved_at = ${next === "open" ? null : sql`resolved_at`}
      where id = ${t.id}`;
      const events = next ? [await event(t.id, "status", next)] : [];
      // The reporter is told about an answer they see, never about a note.
      const told = body.internal ? null : await tellReporter(req.staff!, t.id, "reply");
      await auth.audit(
        req.staff!.id,
        "ticket_message_added",
        {
          id: t.id,
          number: Number(t.number),
          messageId: message!.id,
          internal: body.internal,
          events,
          ...(told?.id ? { mailJob: told.id } : {}),
        },
        req.ip,
      );
      return reply
        .code(201)
        .send({ ticket: await detail(await load(t.id), true), messageId: message!.id, mail: told?.mail ?? null });
    },
  );
}

/** Who can be put on a ticket, changing a ticket, and merging it into another. */
function registerTicketChanges(app: FastifyInstance, ctx: TicketContext) {
  const { sql, auth, SELECT, load, detail, assignees } = ctx;
  app.get<{ Params: { id: string } }>(
    "/api/tickets/:id/assignees",
    { preHandler: guard("tickets", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      await load(id);
      return { assignees: await assignees() };
    },
  );

  /** Status, priority and who is on it. */
  app.patch<{ Params: { id: string } }>("/api/tickets/:id", { preHandler: guard("tickets", "write") }, async (req) =>
    changeTicket(ctx, req),
  );

  /**
   * Merges the ticket into another ticket of the same person in the platform's queue: its messages
   * and files move over, and it closes with a pointer to the other one.
   */
  app.post<{ Params: { id: string } }>(
    "/api/tickets/:id/merge",
    { preHandler: guard("tickets", "write") },
    async (req) => {
      const { id } = Id.parse(req.params);
      const body = Merge.parse(req.body);
      const t = await load(id);
      const [target] = await sql<Row[]>`${SELECT} where t.number = ${body.into} and t.queue = 'platform'`;
      if (!target) throw new AuthError(404, "not_found", "no such ticket");
      const samePerson =
        (!!t.reporterAccountId && t.reporterAccountId === target.reporterAccountId) ||
        (!!t.reporterUserId && t.reporterUserId === target.reporterUserId);
      if (target.id === t.id || t.mergedInto || target.mergedInto || !samePerson) {
        throw new AuthError(
          409,
          "not_mergeable",
          "only another ticket of the same person in the same queue takes this one in",
        );
      }
      const events = await sql.begin(async (tx) => {
        await tx`update support_ticket_messages set ticket_id = ${target.id} where ticket_id = ${t.id}`;
        await tx`update support_ticket_files set ticket_id = ${target.id} where ticket_id = ${t.id}`;
        await tx`update support_tickets set merged_into = ${target.id}, status = 'closed', resolved_at = coalesce(resolved_at, now()), updated_at = now() where id = ${t.id}`;
        await tx`update support_tickets set updated_at = now(), first_response_at = coalesce(first_response_at, ${t.firstResponseAt}) where id = ${target.id}`;
        const ids: number[] = [];
        for (const [ticketId, other] of [
          [t.id, target.number],
          [target.id, t.number],
        ] as const) {
          const [e] = await tx<
            { id: string }[]
          >`insert into support_ticket_events (ticket_id, actor_account_id, actor_user_id, kind, value) values (${ticketId}, null, null, 'merged', ${other}) returning id`;
          ids.push(Number(e!.id));
        }
        return ids;
      });
      await auth.audit(
        req.staff!.id,
        "ticket_merged",
        { id: t.id, number: Number(t.number), into: Number(target.number), events },
        req.ip,
      );
      return { ticket: await detail(await load(target.id), true) };
    },
  );
}

/** A change of a ticket: the new status and priority (null where unchanged), and whether who is on it changes. */
interface TicketChange {
  status: Status | null;
  priority: Priority | null;
  assign: boolean;
}

/** What a change sets, against the ticket as it is. */
function changeOf(body: z.infer<typeof Change>, t: Row): TicketChange {
  const status = body.status !== undefined && body.status !== t.status ? body.status : null;
  const priority = body.priority !== undefined && body.priority !== t.priority ? body.priority : null;
  const assign = body.assigneeId !== undefined && body.assigneeId !== t.assigneeStaffId;
  return { status, priority, assign };
}

/** Writes a change: the ticket's row, then who is on it. */
async function saveChange(
  sql: Db["core"],
  t: Row,
  body: z.infer<typeof Change>,
  { status, priority, assign }: TicketChange,
) {
  await sql`
      update support_tickets set updated_at = now(),
        status = coalesce(${status}, status), priority = coalesce(${priority}, priority),
        resolved_at = ${status ? (status === "resolved" || status === "closed" ? sql`coalesce(resolved_at, now())` : null) : sql`resolved_at`}
      where id = ${t.id}`;
  if (assign) {
    if (body.assigneeId) {
      await sql`insert into ticket_assignments (ticket_id, staff_id) values (${t.id}, ${body.assigneeId})
          on conflict (ticket_id) do update set staff_id = excluded.staff_id, assigned_at = now()`;
    } else await sql`delete from ticket_assignments where ticket_id = ${t.id}`;
  }
}

/** A change's events in the order status, priority, assignment; their ids go into the console's log. */
async function changeEvents(
  event: TicketContext["event"],
  t: Row,
  body: z.infer<typeof Change>,
  { status, priority, assign }: TicketChange,
) {
  const events: number[] = [];
  if (status) events.push(await event(t.id, "status", status));
  if (priority) events.push(await event(t.id, "priority", priority));
  // The event names nobody of the portal's: the console's log keeps who it was.
  if (assign) events.push(await event(t.id, "assigned", assignedValue(body.assigneeId)));
  return events;
}

/** Status, priority and who is on it: checked, written, a new status mailed to the reporter, and logged. */
async function changeTicket(ctx: TicketContext, req: FastifyRequest<{ Params: { id: string } }>) {
  const { sql, auth, load, detail, tellReporter, event, assignees } = ctx;
  const { id } = Id.parse(req.params);
  const body = Change.parse(req.body);
  const t = await load(id);
  if (body.assigneeId && !(await assignees()).some((a) => a.staffId === body.assigneeId)) {
    throw new AuthError(400, "not_assignable", "that person doesn't handle the platform's tickets");
  }
  const { status, priority, assign } = changeOf(body, t);
  if (!status && !priority && !assign) return { ticket: await detail(t, true) };
  await saveChange(sql, t, body, { status, priority, assign });
  const events = await changeEvents(event, t, body, { status, priority, assign });
  // A new status reaches the reporter by email, as from the portal's own team.
  const told = status ? await tellReporter(req.staff!, t.id, "status") : null;
  await auth.audit(
    req.staff!.id,
    "ticket_changed",
    {
      id: t.id,
      number: Number(t.number),
      status,
      priority,
      ...(assign ? { assignee: body.assigneeId ?? null } : {}),
      events,
      ...(told?.id ? { mailJob: told.id } : {}),
    },
    req.ip,
  );
  return { ticket: await detail(await load(t.id), true), mail: told?.mail ?? null };
}

/** The platform team's prepared answers: listed, saved and removed. */
function registerCannedReplies(app: FastifyInstance, ctx: TicketContext) {
  const { sql, auth } = ctx;
  // ── Prepared answers of the platform's team ───────────────────────────
  app.get("/api/ticket-replies", { preHandler: guard("tickets", "read") }, async () => ({
    replies: await sql<
      { id: string; title: string; body: string }[]
    >`select id, title, body from support_canned_replies where tenant_id is null order by title`,
  }));

  app.post("/api/ticket-replies", { preHandler: guard("tickets", "write") }, async (req, reply) => {
    const body = Canned.parse(req.body);
    const [created] = await sql<{ id: string; title: string; body: string }[]>`
      insert into support_canned_replies (tenant_id, title, body, created_by) values (null, ${body.title}, ${body.body}, null) returning id, title, body`;
    await auth.audit(req.staff!.id, "ticket_reply_saved", { id: created!.id, title: body.title }, req.ip);
    return reply.code(201).send({ reply: created });
  });

  app.delete<{ Params: { id: string } }>(
    "/api/ticket-replies/:id",
    { preHandler: guard("tickets", "write") },
    async (req, reply) => {
      const { id } = Id.parse(req.params);
      const gone = await sql`delete from support_canned_replies where id = ${id} and tenant_id is null`;
      if (!gone.count) throw new AuthError(404, "not_found", "no such answer");
      await auth.audit(req.staff!.id, "ticket_reply_removed", { id }, req.ip);
      return reply.code(204).send();
    },
  );
}

/** What a ticket's page reads besides the ticket: the database and the team's names. */
interface DetailDeps {
  sql: Db["core"];
  auth: Auth;
  team: () => Promise<Map<string, { id: string; name: string; email: string }>>;
}

/** A ticket with every message, note, file and event, and who of the team wrote or did what. */
async function ticketDetail({ sql, auth, team }: DetailDeps, t: Row, canWrite: boolean) {
  // The platform's side sees every message and every note.
  const messages = await sql<
    {
      id: string;
      side: string;
      body: string;
      internal: boolean;
      createdAt: Date;
      name: string | null;
      email: string | null;
      operator: string | null;
    }[]
  >`
      select m.id, m.side, m.body, m.internal, m.created_at, coalesce(u.name, a.name) as name, coalesce(u.email, a.email) as email, null as operator
      from support_ticket_messages m left join users u on u.id = m.author_user_id left join accounts a on a.id = m.author_account_id
      where m.ticket_id = ${t.id} order by m.created_at, m.id`;
  // Who in the team wrote or did what: the console's log, read with the console's own role.
  const writers = await auth.actors(
    ["ticket_message_added"],
    "messageId",
    messages.map((m) => m.id),
  );
  for (const m of messages) m.operator = writers.get(m.id)?.name ?? null;
  const files = messages.length
    ? await sql<{ id: string; messageId: string; filename: string; contentType: string; sizeBytes: string }[]>`
          select id, message_id, filename, content_type, size_bytes::text as size_bytes from support_ticket_files
          where message_id in ${sql(messages.map((x) => x.id))} order by created_at`
    : [];
  const events = await sql<
    {
      id: string;
      kind: string;
      value: string | null;
      createdAt: Date;
      name: string | null;
      email: string | null;
      operator: string | null;
    }[]
  >`
      select e.id::text, e.kind, e.value, e.created_at, coalesce(u.name, a.name) as name, coalesce(u.email, a.email) as email, null as operator
      from support_ticket_events e left join users u on u.id = e.actor_user_id left join accounts a on a.id = e.actor_account_id
      where e.ticket_id = ${t.id} order by e.id`;
  const doers = await auth.eventActors(events.map((e) => e.id));
  for (const e of events) e.operator = doers.get(e.id) ?? null;
  return {
    ...summary(t, await team()),
    context: t.context,
    ratingComment: t.ratingComment,
    messages: messages.map((x) => ({
      id: x.id,
      side: x.side,
      body: x.body,
      internal: x.internal,
      createdAt: x.createdAt.toISOString(),
      author: x.name !== null ? { name: x.name, email: x.email ?? "" } : null,
      operator: x.operator,
      files: files
        .filter((f) => f.messageId === x.id)
        .map((f) => ({ id: f.id, filename: f.filename, contentType: f.contentType, sizeBytes: Number(f.sizeBytes) })),
    })),
    events: events.map((e) => ({
      kind: e.kind,
      value: e.value,
      at: e.createdAt.toISOString(),
      actor: e.name !== null ? { name: e.name, email: e.email ?? "" } : null,
      operator: e.operator,
    })),
    canWrite,
  };
}
