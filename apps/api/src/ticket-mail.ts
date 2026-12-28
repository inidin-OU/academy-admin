// The ticket mails the console sends itself: the outbox's lines, rendered in the person's language and sent.
import { randomBytes } from "node:crypto";
import type { Config } from "./config.js";
import type { Db, Sql } from "./db.js";
import { sendAsConsole, type Message } from "./mail-send.js";
import { addressParts } from "./ticket-inbound.js";
import { NEWS, TEXTS, type Lang, type Vars } from "./ticket-texts.js";
import type { TicketQueue, TicketSide, TicketStatus } from "./ticket-types.js";
import { warnIgnored } from "./ignored.js";

/*
 * The ticket mails, sent by the console itself (its ADR 0004; before, the portal sent them, its ADR
 * 0026, 0030): the functions of migration 0016 and the console's own ticket pages put a line into
 * platform.ticket_mail_outbox (which ticket, what kind, who did it); every few seconds this sends what
 * is due through the platform's mail (ADR 0003): a new ticket or an answer of its reporter to those who
 * handle it, news to its reporter. Each mail goes in the person's language (de en fr es it et).
 * People and organisations are the portal's (accounts, users, tenants, read with the core role); the
 * platform's team the console's own (admin.staff).
 */

const LANGS: Lang[] = ["de", "en", "fr", "es", "it", "et"];
const langOf = (locale: string | null | undefined): Lang => {
  const l = (locale ?? "").slice(0, 2).toLowerCase();
  return (LANGS as string[]).includes(l) ? (l as Lang) : "en";
};
/** A line that waited this many tries is given up (its error stays on it). */
const MAX_ATTEMPTS = 5;
const ROUND_MS = 5_000;

interface Outbox {
  id: string;
  ticketId: string;
  kind: "ticket_new" | "ticket_reply" | "ticket_update";
  news: "reply" | "complaint" | "status" | null;
  actorName: string | null;
  attempts: number;
}
interface Ticket {
  id: string;
  number: string;
  subject: string;
  queue: TicketQueue;
  status: TicketStatus;
  tenantId: string | null;
  tenantName: string | null;
  reporterAccountId: string | null;
  reporterUserId: string | null;
  assigneeAccountId: string | null;
}
export interface Person {
  email: string;
  name: string;
  locale: string | null;
  accountId: string | null;
  userId: string | null;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** One ticket mail in the person's language, with the ticket's link (the same frame as the portal's mails). */
export function renderTicketMail(
  kind: Outbox["kind"],
  lang: Lang,
  to: string,
  vars: Vars & { link: string; replyable: boolean; site: string },
): Message {
  const L = TEXTS[lang];
  const c = L[kind];
  const paragraphs = [L.hello(vars.name), c.intro(vars)];
  const ignore = vars.replyable ? L.replyByMail : c.ignore;
  const text = [...paragraphs, "", `${c.button}: ${vars.link}`, "", c.expiry, ignore].join("\n");
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;background:#f8fafc;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<p style="font-size:20px;font-weight:600;color:#2563eb;margin:0 0 24px">${esc(vars.site)}</p>
<div style="background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px">
${paragraphs.map((p) => `<p style="margin:0 0 12px;line-height:1.5">${esc(p)}</p>`).join("\n")}
<p style="margin:24px 0"><a href="${esc(vars.link)}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">${esc(c.button)}</a></p>
<p style="margin:0 0 8px;font-size:13px;color:#64748b">${esc(c.expiry)}</p>
<p style="margin:0;font-size:13px;color:#64748b">${esc(ignore)}</p>
</div>
<p style="font-size:12px;color:#94a3b8;margin-top:16px;word-break:break-all">${esc(L.fallback)}<br>${esc(vars.link)}</p>
</div></body></html>`;
  return { to: to.toLowerCase(), subject: c.subject(vars), text, html };
}

/**
 * The address reply addresses are made of while answers by email are on (Mail → Answers, ADR 0006):
 * its local part and domain; null while they are off.
 */
export async function replyDomain(sql: Sql): Promise<{ local: string; domain: string } | null> {
  const [s] = await sql<{ answersMode: string; answersAddress: string | null }[]>`
    select answers_mode, answers_address from mail_settings`;
  if (!s || s.answersMode === "off") return null;
  return addressParts(s.answersAddress);
}

/** The address a person answers at by replying (<local>+<token>@domain), one per ticket, side and address. */
async function replyAddress(
  sql: Sql,
  domain: { local: string; domain: string } | null,
  t: Ticket,
  side: TicketSide,
  p: Person,
): Promise<string | undefined> {
  if (!domain || side === "platform") return undefined;
  const fresh = Array.from(randomBytes(20), (b) => "abcdefghijklmnopqrstuvwxyz234567"[b % 32]).join("");
  const [row] = await sql<{ token: string }[]>`
    insert into support_ticket_mail_tokens (token, ticket_id, account_id, user_id, side, email)
    values (${fresh}, ${t.id}, ${p.accountId}, ${p.userId}, ${side}, ${p.email.toLowerCase()})
    on conflict (ticket_id, side, email) do update set account_id = excluded.account_id, user_id = excluded.user_id
    returning token`;
  return row ? `${domain.local}+${row.token}@${domain.domain}` : undefined;
}

/** Those who handle the ticket now: for `onlyAssignee` the one on it, if anybody is. */
async function handlers(db: Db, t: Ticket, onlyAssignee: boolean): Promise<Person[]> {
  if (t.queue === "platform") {
    if (onlyAssignee) {
      const [a] = await db.core<
        { staffId: string }[]
      >`select staff_id from ticket_assignments where ticket_id = ${t.id}`;
      if (a) {
        const one = await db.admin<Person[]>`
          select email, name, null::text as locale, null::uuid as account_id, null::uuid as user_id from admin.staff
          where id = ${a.staffId} and disabled_at is null and roles && array['admin', 'support']::text[]`;
        if (one.length) return one;
      }
    }
    return db.admin<Person[]>`
      select email, name, null::text as locale, null::uuid as account_id, null::uuid as user_id from admin.staff
      where disabled_at is null and roles && array['admin', 'support']::text[] order by name`;
  }
  if (onlyAssignee && t.assigneeAccountId) {
    const one = await db.core<Person[]>`
      select a.email, a.name, a.locale, a.id as account_id,
        (select u.id from users u where u.account_id = a.id and u.tenant_id = ${t.tenantId} and u.erased_at is null limit 1) as user_id
      from accounts a where a.id = ${t.assigneeAccountId}`;
    if (one.length) return one;
  }
  return db.core<Person[]>`
    select email, name, locale, account_id, id as user_id from users
    where tenant_id = ${t.tenantId} and roles && array['global_admin', 'org_admin'] and erased_at is null and suspended_at is null`;
}

/** The reporter: their membership while it isn't erased, else their account; nobody for a server ticket. */
async function reporter(sql: Sql, t: Ticket): Promise<Person | null> {
  if (t.reporterUserId) {
    const [p] = await sql<
      Person[]
    >`select email, name, locale, account_id, id as user_id from users where id = ${t.reporterUserId} and erased_at is null`;
    return p ?? null;
  }
  if (!t.reporterAccountId) return null;
  const [p] = await sql<
    Person[]
  >`select email, name, locale, id as account_id, null::uuid as user_id from accounts where id = ${t.reporterAccountId}`;
  return p ?? null;
}

/** The ticket's page for a side: the platform's team in this console, everyone else in the portal. */
async function pageOf(sql: Sql, config: Config, t: Ticket, side: TicketSide): Promise<string> {
  if (side === "platform") return `${config.origin}/tickets/${t.id}`;
  const [w] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'portalWebUrl'`;
  const base = typeof w?.value === "string" && /^https?:\/\/[^\s"<>]+$/.test(w.value) ? w.value.replace(/\/$/, "") : "";
  return `${base}${side === "organisation" ? "/admin/tickets" : "/help/tickets"}/${t.id}`;
}

/** Sends one outbox line; throws when a mail couldn't go (the line is tried again). */
export async function deliver(db: Db, config: Config, o: Outbox): Promise<number> {
  const sql = db.core;
  const [t] = await sql<Ticket[]>`
    select t.id, t.number::text as number, t.subject, t.queue, t.status, t.tenant_id, o.name as tenant_name, t.reporter_account_id,
      t.reporter_user_id, t.assignee_account_id
    from support_tickets t left join tenants o on o.id = t.tenant_id where t.id = ${o.ticketId}`;
  // The ticket is gone (erased, merged away and swept): nothing to tell.
  if (!t) return 0;
  const domain = await replyDomain(sql).catch(
    warnIgnored(
      "tickets.reply-domain",
      "a ticket mail goes without its reply address when the settings can't be read",
      null,
    ),
  );
  const topic = `#${t.number} ${t.subject}`;
  const organisation = t.tenantName ?? config.mail.siteName;
  const toReporter = o.kind === "ticket_update";
  const people = toReporter
    ? [await reporter(sql, t)].filter((p): p is Person => !!p)
    : await handlers(db, t, o.kind === "ticket_reply");
  const side: TicketSide = toReporter ? "reporter" : t.queue;
  const link = await pageOf(sql, config, t, side);
  let sent = 0;
  for (const p of people) {
    // Without a language of their own, people get English, as everywhere on the platform.
    const lang = langOf(p.locale);
    const replyTo = await replyAddress(sql, domain, t, side, p);
    const news = NEWS[lang];
    const when = o.news === "reply" ? news.reply : o.news === "complaint" ? news.complaint : news.status[t.status];
    const mail = renderTicketMail(o.kind, lang, p.email, {
      name: p.name || p.email,
      organisation,
      topic,
      inviter: o.actorName ?? undefined,
      when,
      link,
      replyable: !!replyTo,
      site: config.mail.siteName,
    });
    await sendAsConsole(sql, config.mailKey, {
      ...mail,
      ...(replyTo ? { replyTo } : {}),
      kind: o.kind,
      tenantId: t.tenantId,
    });
    sent += 1;
  }
  return sent;
}

/** Takes one line (so two console processes don't send it twice), sends it, notes how it went. */
async function processLine(
  db: Db,
  config: Config,
  o: Outbox,
  log?: { warn(o: unknown, m?: string): void },
): Promise<{ sent: number; error: string | null } | null> {
  const [claim] = await db.core<{ id: string }[]>`
    update ticket_mail_outbox set attempts = attempts + 1 where id = ${o.id} and sent_at is null and attempts = ${o.attempts} returning id`;
  if (!claim) return null;
  try {
    const sent = await deliver(db, config, o);
    await db.core`update ticket_mail_outbox set sent_at = now(), error = null where id = ${o.id}`;
    return { sent, error: null };
  } catch (err) {
    const reason = (err instanceof Error ? err.message : String(err))
      .replace(/[^\s<>@"]+@[^\s<>@"]+/g, "(address)")
      .slice(0, 500);
    await db.core`update ticket_mail_outbox set error = ${reason} where id = ${o.id}`;
    log?.warn({ outbox: o.id, ticket: o.ticketId }, `ticket mail not sent: ${reason}`);
    return { sent: 0, error: reason };
  }
}

/** One round: the oldest due lines, each sent or noted as failed. */
export async function ticketMailRound(
  db: Db,
  config: Config,
  log?: { warn(o: unknown, m?: string): void },
): Promise<number> {
  const due = await db.core<Outbox[]>`
    select id::text as id, ticket_id, kind, news, actor_name, attempts from ticket_mail_outbox
    where sent_at is null and attempts < ${MAX_ATTEMPTS} order by id limit 20`;
  for (const o of due) await processLine(db, config, o, log);
  return due.length;
}

/**
 * A mail the console's own ticket page asks for (an answer or a new status for the reporter): queued
 * and sent at once, so the page says how it went; a failure stays queued for the next rounds.
 */
export async function tellNow(
  db: Db,
  config: Config,
  ticketId: string,
  news: "reply" | "status",
): Promise<{ told: boolean; error: string | null }> {
  const [o] = await db.core<Outbox[]>`
    insert into ticket_mail_outbox (ticket_id, kind, news) values (${ticketId}, 'ticket_update', ${news})
    returning id::text as id, ticket_id, kind, news, actor_name, attempts`;
  if (!o) return { told: false, error: "not queued" };
  const out = await processLine(db, config, o);
  return out ? { told: out.sent > 0, error: out.error } : { told: false, error: null };
}

/** Every few seconds; the stop function waits for a running round. */
export function startTicketMail(
  db: Db,
  config: Config,
  log: { warn(o: unknown, m?: string): void },
): () => Promise<void> {
  let running: Promise<unknown> = Promise.resolve();
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    running = ticketMailRound(db, config, log).catch((err: unknown) =>
      log.warn({ err }, "ticket mails: the round failed"),
    );
  };
  const timer = setInterval(tick, ROUND_MS);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
