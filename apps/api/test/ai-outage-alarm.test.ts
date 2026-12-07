// Covers a total outage of a platform chain opens a ticket (ADR 0023), including the case “one ticket for the platform's team, codes only, with the times and how often”.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aiOutageAlarmRound, alertAiOutages, servedAfterIn, type ServedAfter } from "../src/ai-outage-alarm.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { connect } from "./db.js";

/*
 * The alarm for total outages of the platform's AI chains (ADR 0023): one ticket per chain while it is open, further
 * outages noted at most once an hour, "answers again" once, a new ticket only after the team closed the old one.
 * A fixed clock: every row is placed relative to NOW and every round is given NOW.
 */
const config = { ...loadConfig(), logLevel: "silent" as const };
const PAGE = "https://admin.example.test/server";
// fixed clock: the alarm's windows are relative to the round's moment, which the test gives
const NOW = new Date("2026-12-03T10:00:00Z");
const MIN = 60_000;
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MIN);
let sql: Sql;
let db: Db;
let end: () => Promise<void>;
let purpose: string;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
});
afterAll(async () => {
  await end();
});
beforeEach(async () => {
  purpose = `chat.alarm_${randomBytes(4).toString("hex")}`;
  await sql`delete from platform.ai_outage_alarms`;
  await sql`delete from platform.ai_outages`;
  await sql`delete from platform.support_tickets where subject like 'AI outage:%'`;
});

/** A row of the log as the portal's function keeps it: one minute, one chain and reasons, counted. */
const failed = (minutesAgo: number, count = 1, p = purpose, code = "http_529", kind = "json") =>
  sql`insert into platform.ai_outages (minute, kind, purpose, chain_key, links, count, first_at, last_at)
    values (date_trunc('minute', ${ago(minutesAgo)}::timestamptz), ${kind}, ${p}, md5(${`${kind}${p}${code}${minutesAgo}`}),
      ${JSON.stringify([{ modelId: randomUUID(), connectionId: randomUUID(), vendor: "anthropic", model: "claude-x", code }])}::text::jsonb,
      ${count}, ${ago(minutesAgo)}, ${ago(minutesAgo)})`;
const never: ServedAfter = async () => null;
const round = (minutesLater = 0, served: ServedAfter = never) =>
  alertAiOutages(db.admin, PAGE, served, new Date(NOW.getTime() + minutesLater * MIN));
const tickets = () =>
  sql<
    {
      id: string;
      subject: string;
      priority: string;
      queue: string;
      category: string;
      status: string;
      context: unknown;
    }[]
  >`
    select id, subject, priority, queue, category, status, context from platform.support_tickets
    where subject like 'AI outage:%' order by created_at`;
const messages = (ticketId: string) =>
  sql<
    { body: string }[]
  >`select body from platform.support_ticket_messages where ticket_id = ${ticketId} order by created_at, id`;

describe("a total outage of a platform chain opens a ticket (ADR 0023)", () => {
  it("one ticket for the platform's team, codes only, with the times and how often", async () => {
    await failed(10, 2);
    await failed(5, 1, purpose, "no_credit");
    expect(await round()).toEqual({ opened: 1, noted: 0 });
    const [t] = await tickets();
    expect(t).toMatchObject({ queue: "platform", category: "server", priority: "high", status: "new" });
    expect(t!.subject).toContain(purpose);
    expect(t!.context).toEqual({ page: `https://admin.example.test/logs/ai-outages?purpose=${purpose}` });
    const [first] = await messages(t!.id);
    expect(first!.body).toContain("3 calls got no answer");
    expect(first!.body).toContain("anthropic claude-x: http_529");
    expect(first!.body).toContain("anthropic claude-x: no_credit");
    expect(first!.body).toContain("2026-12-03 09:50 UTC");
    // Codes and names only: the log holds no words of a provider, so neither does the ticket.
    expect(first!.body).not.toMatch(/prompt|learner/i);
    // The team hears of it by mail, as of every alarm's ticket.
    const mails =
      await sql`select 1 from platform.ticket_mail_outbox where ticket_id = ${t!.id} and kind = 'ticket_new'`;
    expect(mails).toHaveLength(1);
  });

  it("while the ticket is open: no second ticket, the count goes on, a note at most once an hour", async () => {
    await failed(10);
    await round();
    await failed(-2, 4);
    expect(await round(5)).toEqual({ opened: 0, noted: 0 });
    await failed(-20, 2);
    expect(await round(30)).toEqual({ opened: 0, noted: 0 });
    // An hour after the ticket: one note with everything since.
    expect(await round(61)).toEqual({ opened: 0, noted: 1 });
    const [t] = await tickets();
    expect(await tickets()).toHaveLength(1);
    const notes = await messages(t!.id);
    expect(notes).toHaveLength(2);
    expect(notes[1]!.body).toMatch(/^6 more calls failed on every model/);
    expect(notes[1]!.body).toContain("7 since");
    // Nothing new: no note.
    expect(await round(130)).toEqual({ opened: 0, noted: 0 });
    const [alarm] = await sql<
      { counted: number }[]
    >`select counted from platform.ai_outage_alarms where purpose = ${purpose}`;
    expect(alarm!.counted).toBe(7);
  });

  it("notes once that the chain answers again, and again only after the next outage", async () => {
    await failed(10);
    await round();
    let served: Date | null = ago(3);
    const answered: ServedAfter = async (_kind, p, after) =>
      p === purpose && served && served > after ? served : null;
    expect(await round(1, answered)).toEqual({ opened: 0, noted: 1 });
    expect(await round(2, answered)).toEqual({ opened: 0, noted: 0 });
    const [t] = await tickets();
    expect((await messages(t!.id)).at(-1)!.body).toMatch(/^The chain answers again/);
    // It fails again, the note on it comes after the hour, and so may a new "answers again".
    await failed(-30);
    served = ago(-40);
    expect(await round(70, answered)).toEqual({ opened: 0, noted: 2 });
  });

  it("after the team closed the ticket, the next outage opens a new one", async () => {
    await failed(10);
    await round();
    const [old] = await tickets();
    await sql`update platform.support_tickets set status = 'closed' where id = ${old!.id}`;
    expect(await round(5)).toEqual({ opened: 0, noted: 0 });
    await failed(-10, 3);
    expect(await round(15)).toEqual({ opened: 1, noted: 0 });
    const all = await tickets();
    expect(all).toHaveLength(2);
    expect((await messages(all[1]!.id))[0]!.body).toContain("3 calls got no answer");
  });

  it("each chain its own ticket: another task, or the same task asked another way", async () => {
    await failed(10);
    await failed(10, 1, `${purpose}_b`);
    await failed(10, 1, purpose, "network", "chat");
    expect(await round()).toEqual({ opened: 3, noted: 0 });
  });

  it("outages from before the first look raise nothing: no storm from the past at the first start", async () => {
    await failed(90, 5);
    expect(await round()).toEqual({ opened: 0, noted: 0 });
    expect(await tickets()).toHaveLength(0);
  });

  it("two rounds at once file one ticket", async () => {
    await failed(10);
    const both = await Promise.all([round(), round()]);
    expect(both.reduce((n, r) => n + r.opened, 0)).toBe(1);
    expect(await tickets()).toHaveLength(1);
  });

  it("counts as answering again only a call of the same task asked the same way", async () => {
    const [c] = await sql<{ id: string }[]>`
      insert into platform.ai_connections (tenant_id, name, vendor) values (null, 'Alarm kind', 'anthropic') returning id`;
    const use = (minutesAgo: number, shape: { schema?: string; audio?: number }) => sql`
      insert into ai_usage (tenant_id, feature, provider, model, connection_id, created_at, purpose, schema_version, audio_seconds)
      values (null, 'kits', 'platform:anthropic', 'm', ${c!.id}, ${ago(minutesAgo)}, ${purpose}, ${shape.schema ?? null},
              ${shape.audio ?? null})`;
    try {
      const served = servedAfterIn(sql);
      // A streamed answer of the same purpose: the JSON chain has not answered yet; the chat chain has.
      await use(5, {});
      expect(await served("json", purpose, ago(10), NOW)).toBeNull();
      expect(await served("chat", purpose, ago(10), NOW)).toEqual(ago(5));
      // A structured answer: now the JSON chain answers again, the streamed one is still the chat chain's.
      await use(3, { schema: "s-0123abcd" });
      expect(await served("json", purpose, ago(10), NOW)).toEqual(ago(3));
      expect(await served("chat", purpose, ago(10), NOW)).toEqual(ago(5));
      // Audio kinds go by the purpose alone.
      expect(await served("transcription", purpose, ago(10), NOW)).toEqual(ago(5));
    } finally {
      await sql`delete from ai_usage where connection_id = ${c!.id}`;
      await sql`delete from platform.ai_connections where id = ${c!.id}`;
    }
  });

  it("the round runs where the log and the ticket system are there", async () => {
    expect(await aiOutageAlarmRound(db, PAGE)).not.toBeNull();
  });
});
