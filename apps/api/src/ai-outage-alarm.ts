import { fileAlarmTicket } from "./alarm-switch.js";
import type { Db, Sql } from "./db.js";
import { now } from "./time/clock.js";
import { zoneOf } from "./time/zones.js";

/*
 * The alarm for total outages of the platform's AI chains (ADR 0023; the portal's ADR 0547 logs them in
 * platform.ai_outages). Every few minutes the console reads the log: a chain (a kind and a task) that failed on
 * every model gets one ticket for the platform's team, which mails the team as every alarm's ticket does (admin and
 * support, ADR 0004); while that ticket is open, further outages of the chain only count up and are noted on it at
 * most once an hour, and when the chain answers again that is noted once. The team resolves or closes the ticket;
 * the next outage after that opens a new one. platform.ai_outage_alarms (migration 0042) keeps one row per chain.
 * Codes only, as in the log: the task, the models with their reasons, when and how often. No person, no organisation,
 * no content.
 */

export const AI_OUTAGE_ALARM_EVERY_MS = 5 * 60_000;
/** At most one note an hour on a chain's open ticket. */
export const NOTE_EVERY_MS = 60 * 60_000;
/** Outages older than this when a chain has no row yet (the first start) are not alarmed: no storm from the past. */
export const FIRST_LOOK_MS = 60 * 60_000;

type Kind = "chat" | "json" | "transcription" | "speech" | "pronunciation";
interface Link {
  vendor: string;
  model: string;
  code: string;
}
interface Alarm {
  kind: Kind;
  purpose: string;
  ticketId: string | null;
  since: Date | null;
  counted: number;
  seenUntil: Date;
  notedAt: Date | null;
  answeredAt: Date | null;
}
interface Chain {
  kind: Kind;
  purpose: string;
  /** The first minute and the last failure with news, and the failed calls in those rows. */
  firstMinute: Date;
  lastAt: Date;
}
export type AiOutageAlarmResult = { opened: number; noted: number };
/**
 * When the platform's providers next served a call for the task, asked the same way (its kind), after a moment (until
 * `at`), or null. The portal's `ai_usage` is read with the console's core role, outside the alarm's transaction.
 */
export type ServedAfter = (kind: Kind, purpose: string, after: Date, at: Date) => Promise<Date | null>;

const KIND_WORDS: Record<Kind, string> = {
  chat: "streamed answers",
  json: "structured (JSON) answers",
  transcription: "speech recognition",
  speech: "reading aloud",
  pronunciation: "pronunciation checks",
};

/** An instant in UTC and in the platform's time, for the team wherever it reads. */
export function bothTimes(at: Date): string {
  const zone = zoneOf("operation");
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(at);
  return `${at.toISOString().slice(0, 16).replace("T", " ")} UTC (${local} ${zone})`;
}

/** The models of the chain's newest failures with their reasons, each once. */
async function reasons(sql: Sql, kind: Kind, purpose: string, from: Date): Promise<string> {
  const rows = await sql<{ links: Link[] }[]>`
    select distinct on (chain_key) links from platform.ai_outages
    where kind = ${kind} and purpose = ${purpose} and last_at >= ${from}
    order by chain_key, last_at desc limit 5`;
  const lines = rows.map((r) =>
    (Array.isArray(r.links) ? r.links : []).map((l) => `${l.vendor} ${l.model}: ${l.code}`).join(", then "),
  );
  return lines.length ? lines.map((l) => `- ${l}`).join("\n") : "- (no models listed)";
}

/** Failed calls of the chain from a minute on. */
async function failedSince(
  sql: Sql,
  kind: Kind,
  purpose: string,
  since: Date,
): Promise<{ count: number; lastAt: Date | null }> {
  const [row] = await sql<{ count: number; lastAt: Date | null }[]>`
    select coalesce(sum(count), 0)::int as count, max(last_at) as last_at from platform.ai_outages
    where kind = ${kind} and purpose = ${purpose} and minute >= ${since}`;
  return { count: row?.count ?? 0, lastAt: row?.lastAt ?? null };
}

const isOpen = async (sql: Sql, ticketId: string | null): Promise<boolean> => {
  if (!ticketId) return false;
  const [t] = await sql<{ status: string }[]>`select status from platform.support_tickets where id = ${ticketId}`;
  return !!t && t.status !== "resolved" && t.status !== "closed";
};

/** A new ticket for a chain whose outages no open ticket has heard of. */
async function open(sql: Sql, page: string, chain: Chain, at: Date): Promise<void> {
  const { count, lastAt } = await failedSince(sql, chain.kind, chain.purpose, chain.firstMinute);
  const id = await fileAlarmTicket(sql, {
    reporterName: "AI outage alarm",
    priority: "high",
    subject: `AI outage: every model of the task ${chain.purpose} failed (${KIND_WORDS[chain.kind]})`,
    body:
      `Every model of the platform's AI chain for the task ${chain.purpose} (${KIND_WORDS[chain.kind]}) failed: ` +
      `${count} call${count === 1 ? "" : "s"} got no answer, the first at ${bothTimes(chain.firstMinute)}, the last at ` +
      `${bothTimes(lastAt ?? chain.lastAt)}.\nThe models and why they failed:\n${await reasons(sql, chain.kind, chain.purpose, chain.firstMinute)}\n` +
      "Check the providers' keys, credit and status under AI, and the details under Logs → AI outages. This ticket hears " +
      "of further outages of the chain (at most once an hour) and when it answers again; resolve or close it when it is " +
      "dealt with: the next outage after that opens a new ticket.",
    page: new URL(`/logs/ai-outages?purpose=${encodeURIComponent(chain.purpose)}`, page).toString(),
  });
  await sql`
    insert into platform.ai_outage_alarms (kind, purpose, ticket_id, since, counted, seen_until, noted_at, answered_at)
    values (${chain.kind}, ${chain.purpose}, ${id}, ${chain.firstMinute}, ${count}, ${lastAt ?? chain.lastAt}, ${at}, null)
    on conflict (kind, purpose) do update set ticket_id = excluded.ticket_id, since = excluded.since,
      counted = excluded.counted, seen_until = excluded.seen_until, noted_at = excluded.noted_at, answered_at = null`;
}

const note = (sql: Sql, ticketId: string, body: string) =>
  sql`select platform.ticket_note(${ticketId}::uuid, ${sql.json({ body })})`;

/**
 * An open ticket's chain: further failures noted at most once an hour; once, that it answers again (a call the
 * platform's providers served for the task after its last failure). Returns how many notes it added.
 */
async function follow(
  sql: Sql,
  a: Alarm,
  news: Chain | undefined,
  at: Date,
  servedAfter: ServedAfter,
): Promise<number> {
  const ticketId = a.ticketId;
  if (!ticketId) return 0;
  const since = a.since ?? a.seenUntil;
  const { count, lastAt } = await failedSince(sql, a.kind, a.purpose, since);
  const seenUntil = news && news.lastAt > a.seenUntil ? news.lastAt : a.seenUntil;
  let notes = 0;
  let { counted, notedAt, answeredAt } = a;
  if (news) answeredAt = null;
  if (count > counted && (!notedAt || at.getTime() - notedAt.getTime() >= NOTE_EVERY_MS)) {
    const more = count - counted;
    await note(
      sql,
      ticketId,
      `${more} more call${more === 1 ? "" : "s"} failed on every model since ${notedAt ? bothTimes(notedAt) : "the ticket"}, ` +
        `${count} since ${bothTimes(since)}; the last at ${bothTimes(lastAt ?? seenUntil)}.\n` +
        `The models and why:\n${await reasons(sql, a.kind, a.purpose, notedAt ?? since)}`,
    );
    counted = count;
    notedAt = at;
    notes++;
  }
  if (!answeredAt && lastAt) {
    const served = await servedAfter(a.kind, a.purpose, lastAt, at);
    if (served) {
      await note(
        sql,
        ticketId,
        `The chain answers again: a call for ${a.purpose} was served at ${bothTimes(served)}, after the last outage ` +
          `at ${bothTimes(lastAt)}. Resolve or close this ticket when nothing is left to do.`,
      );
      answeredAt = served;
      notes++;
    }
  }
  await sql`update platform.ai_outage_alarms set counted = ${counted}, seen_until = ${seenUntil}, noted_at = ${notedAt},
    answered_at = ${answeredAt} where kind = ${a.kind} and purpose = ${a.purpose}`;
  return notes;
}

/**
 * One round, in one transaction under an advisory lock (two processes never file the same ticket twice): the chains
 * with failures not yet read, and the open tickets of the chains.
 */
export async function alertAiOutages(
  sql: Sql,
  page: string,
  servedAfter: ServedAfter,
  at: Date = now(),
): Promise<AiOutageAlarmResult> {
  return sql.begin(async (tx): Promise<AiOutageAlarmResult> => {
    const [mine] = await tx<{ ok: boolean }[]>`select pg_try_advisory_xact_lock(hashtext('ai-outage-alarm')) as ok`;
    if (!mine?.ok) return { opened: 0, noted: 0 };
    // A transaction answers the same tagged queries as the pool; the type only lacks the pool's own methods.
    const t = tx as unknown as Sql;
    const firstLook = new Date(at.getTime() - FIRST_LOOK_MS);
    const news = await t<Chain[]>`
      select o.kind, o.purpose, min(o.minute) as first_minute, max(o.last_at) as last_at
      from platform.ai_outages o
      left join platform.ai_outage_alarms a on a.kind = o.kind and a.purpose = o.purpose
      where o.last_at > coalesce(a.seen_until, ${firstLook}) and o.last_at <= ${at}
      group by o.kind, o.purpose`;
    const alarms = await t<Alarm[]>`select * from platform.ai_outage_alarms where ticket_id is not null`;
    const key = (k: { kind: string; purpose: string }) => `${k.kind}|${k.purpose}`;
    const byKey = new Map(alarms.map((a) => [key(a), a]));
    const result: AiOutageAlarmResult = { opened: 0, noted: 0 };
    for (const chain of news) {
      const a = byKey.get(key(chain));
      if (a && (await isOpen(t, a.ticketId))) continue;
      await open(t, page, chain, at);
      byKey.delete(key(chain));
      result.opened++;
    }
    for (const a of byKey.values()) {
      if (!(await isOpen(t, a.ticketId))) continue;
      result.noted += await follow(t, a, news.find((c) => key(c) === key(a)) ?? undefined, at, servedAfter);
    }
    return result;
  });
}

/**
 * The platform's providers' first call for a task after a moment, from the portal's usage records (core role), asked
 * the same way: `ai_usage` has no kind, but a structured (JSON) answer records its schema (`schema_version` "s-…")
 * and a streamed answer none, nor seconds of audio or characters spoken. Another use of the same purpose (a streamed
 * answer after a JSON chain failed) doesn't count as the chain answering again. The audio kinds have purposes of
 * their own and are matched by the purpose.
 */
const kindShape = (core: Sql, kind: Kind) =>
  kind === "json"
    ? core`and u.schema_version like 's-%'`
    : kind === "chat"
      ? core`and u.schema_version is null and u.audio_seconds is null and u.characters is null`
      : core``;

export const servedAfterIn =
  (core: Sql): ServedAfter =>
  async (kind, purpose, after, at) => {
    const [row] = await core<{ at: Date | null }[]>`
      select min(u.created_at) as at from ai_usage u
      where u.purpose = ${purpose} and u.created_at > ${after} and u.created_at <= ${at} ${kindShape(core, kind)}
        and u.connection_id in (select id from platform.ai_connections where tenant_id is null)`;
    return row?.at ?? null;
  };

/** One round, where the log and the ticket system are there. */
export async function aiOutageAlarmRound(db: Db, page: string): Promise<AiOutageAlarmResult | null> {
  const [there] = await db.admin<{ ok: boolean }[]>`
    select to_regclass('platform.ai_outages') is not null and to_regclass('platform.ai_outage_alarms') is not null
      and to_regclass('platform.support_tickets') is not null as ok`;
  if (!there?.ok) return null;
  return alertAiOutages(db.admin, page, servedAfterIn(db.core));
}
