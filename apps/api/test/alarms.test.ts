// Covers the restore check's alarm and the malware scanner's alarm.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAlarms } from "../src/alarms.js";
import { loadConfig } from "../src/config.js";
import { migrate, type Db, type Sql } from "../src/db.js";
import { alertRestoreChecks, restoreAlarmRound } from "../src/restore-alarm.js";
import { applyScannerState, scannerAlarmRound } from "../src/scanner-alarm.js";
import { connect } from "./db.js";

/*
 * The restore check's and the malware scanner's alarms in the console (ADR 0008; the portal's ADR 0468).
 * The expected tickets are test/fixtures/alarm-tickets.json, the same file the portal's own alarm is held to:
 * the console files exactly what the portal filed for the same input, and no ticket or alert the portal opened
 * is opened twice. Rows are seeded here; nothing else is touched.
 */
const fixture = JSON.parse(readFileSync(new URL("./fixtures/alarm-tickets.json", import.meta.url), "utf8"));
const config = { ...loadConfig(), logLevel: "silent" as const };
// Roles belong to the whole database server, which other checkouts' tests share: this one's name has its database in it.
const PORTAL_ROLE = `alarm_portal_${new URL(process.env.TEST_SUPERUSER_URL!).pathname.slice(1)}`.slice(0, 60);
const PAGE = "https://admin.example.test/server";
const NOW = new Date(fixture.now);
const MIGRATION = readFileSync(new URL("../migrations/0023_alarms_in_console.sql", import.meta.url), "utf8");
let sql: Sql;
let db: Db;
let end: () => Promise<void>;

beforeAll(async () => {
  ({ db, sql, end } = connect(config));
  await migrate(db.admin);
});
afterAll(async () => {
  await end();
});
beforeEach(async () => {
  await sql`delete from platform.restore_checks`;
  await sql`delete from platform.server_alerts`;
  await sql`delete from platform.service_state`;
  await sql`delete from platform.support_tickets where subject like 'Restore check%' or subject like 'No restore check%' or subject like 'Malware scanner%'`;
  await sql`delete from platform.platform_settings where key in ('restoreCheck', 'restoreCheckOverdue', 'restoreAlarm', 'scannerAlarm')`;
  await sql`update platform.ticket_mail_outbox set sent_at = now() where sent_at is null`;
  await switchOn();
});

const setting = (key: string, value: unknown) => sql`
  insert into platform.platform_settings (key, value) values (${key}, ${JSON.stringify(value)}::text::jsonb)
  on conflict (key) do update set value = excluded.value`;
const switchOn = (since: string | null = null, system = "commands") =>
  setting("restoreCheck", { enabled: true, system, ...(since ? { since } : {}) });
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);
const add = (status: string, started: Date, checks: object[] = []) =>
  sql<{ id: string }[]>`
    insert into platform.restore_checks (trigger, status, started_at, finished_at, checks)
    values ('timer', ${status}, ${started}, ${status === "running" ? null : started}, ${sql.json(checks as never)}) returning id`;
const round = () => alertRestoreChecks(db.admin, PAGE, NOW);
const filed = () => sql<
  { id: string; subject: string; priority: string; queue: string; category: string; context: unknown }[]
>`
  select id, subject, priority, queue, category, context from platform.support_tickets
  where subject like 'Restore check%' or subject like 'No restore check%' or subject like 'Malware scanner%' order by created_at, subject`;
const bodyOf = async (ticketId: string) =>
  (
    await sql<
      { body: string }[]
    >`select body from platform.support_ticket_messages where ticket_id = ${ticketId} order by created_at limit 1`
  )[0]!.body;
/** What a ticket must be: the fixture's fields, the page the console's server status has, and its first message. */
async function expectTicket(
  ticketId: string,
  want: { queue: string; category: string; priority: string; subject: string; body: string },
) {
  const [t] = await filed().then((l) => l.filter((x) => x.id === ticketId));
  expect(t).toMatchObject({
    queue: want.queue,
    category: want.category,
    priority: want.priority,
    subject: want.subject,
  });
  expect(t!.context).toEqual({ page: PAGE });
  expect(await bodyOf(ticketId)).toBe(want.body);
  // The reporter is nobody (the platform itself); the team gets the mail a new ticket sends.
  const [ev] = await sql<
    { n: number }[]
  >`select count(*)::int as n from platform.ticket_mail_outbox where ticket_id = ${ticketId} and kind = 'ticket_new'`;
  expect(ev!.n).toBe(1);
}

describe("the restore check's alarm", () => {
  it("files exactly the portal's ticket for a failed check, once", async () => {
    const f = fixture.failedCheck;
    const [row] = await add("failed", new Date(f.startedAt), f.checks);
    await add("passed", at(2));
    expect((await round()).failed).toBe(1);
    expect((await round()).failed).toBe(0);
    const list = await filed();
    expect(list).toHaveLength(1);
    await expectTicket(list[0]!.id, f.ticket);
    const [r] = await sql<{ ticketId: string }[]>`select ticket_id from platform.restore_checks where id = ${row!.id}`;
    expect(r!.ticketId).toBe(list[0]!.id);
  });

  it("files exactly the portal's ticket when none passed for 35 days, once", async () => {
    const f = fixture.overduePassed;
    const [row] = await add("passed", new Date(f.passedAt));
    expect(await round()).toEqual({ failed: 0, overdue: true });
    expect((await round()).overdue).toBe(false);
    const list = await filed();
    expect(list).toHaveLength(1);
    await expectTicket(list[0]!.id, f.ticket);
    const [r] = await sql<
      { overdueTicketId: string }[]
    >`select overdue_ticket_id from platform.restore_checks where id = ${row!.id}`;
    expect(r!.overdueTicketId).toBe(list[0]!.id);
  });

  it("files exactly the portal's ticket when switched on and never run, and notes it in the setting", async () => {
    const f = fixture.overdueNeverRun;
    await switchOn(f.switchedOnAt);
    expect(await round()).toEqual({ failed: 0, overdue: true });
    expect((await round()).overdue).toBe(false);
    const list = await filed();
    expect(list).toHaveLength(1);
    await expectTicket(list[0]!.id, f.ticket);
    const [s] = await sql<
      { value: unknown }[]
    >`select value from platform.platform_settings where key = 'restoreCheckOverdue'`;
    expect(s!.value).toBe(f.switchedOnAt);
  });

  it("opens nothing again that the portal opened: marked rows and the noted setting stay as they are", async () => {
    const [failed] = await add("failed", at(5), [{ key: "files", ok: false, detail: "missing" }]);
    const [ticket] = await sql<{ id: string }[]>`
      insert into platform.support_tickets (queue, subject, category, priority, context) values ('platform', 'Restore check of the portal failed', 'server', 'high', '{}') returning id`;
    await sql`update platform.restore_checks set ticket_id = ${ticket!.id}, overdue_ticket_id = ${ticket!.id} where id = ${failed!.id}`;
    await add("passed", at(60));
    // Newest is the failed one, whose overdue ticket the portal already opened.
    expect(await round()).toEqual({ failed: 0, overdue: false });
    // Never run, the setting says the portal went out for this very date.
    await sql`delete from platform.restore_checks`;
    await switchOn(fixture.overdueNeverRun.switchedOnAt);
    await setting("restoreCheckOverdue", fixture.overdueNeverRun.switchedOnAt);
    expect(await round()).toEqual({ failed: 0, overdue: false });
    expect(await filed()).toHaveLength(1);
  });

  it("opens one ticket per failed check naming what failed, and only for the failed ones", async () => {
    const [row] = await add("failed", at(1), [
      { key: "dump", ok: true, detail: "2.1G" },
      { key: "files", ok: false, detail: "3 of 5 sample files identical" },
    ]);
    await add("failed", at(2));
    await add("passed", at(3));
    expect((await round()).failed).toBe(2);
    const bodies = await sql<{ body: string }[]>`
      select m.body from platform.support_ticket_messages m join platform.restore_checks r on r.ticket_id = m.ticket_id where r.id = ${row!.id}`;
    expect(bodies[0]!.body).toContain("files (3 of 5 sample files identical)");
    expect(bodies[0]!.body).not.toContain("dump (");
    expect((await filed()).filter((t) => t.subject.endsWith(" failed"))).toHaveLength(2);
  });

  it("says nothing without checks or when the last one passed recently", async () => {
    expect(await round()).toEqual({ failed: 0, overdue: false });
    await add("passed", at(3));
    expect(await round()).toEqual({ failed: 0, overdue: false });
    expect(await filed()).toEqual([]);
  });

  it("files one ticket when several processes look at the same time", async () => {
    await add("failed", at(40), [{ key: "files", ok: false, detail: "missing" }]);
    await add("failed", at(50), [{ key: "dump", ok: false, detail: "empty" }]);
    const rounds = await Promise.all([round(), round(), round()]);
    expect(rounds.filter((r) => r.failed > 0)).toHaveLength(1);
    const list = await filed();
    expect(list.filter((t) => t.subject.endsWith(" failed"))).toHaveLength(2);
    expect(list.filter((t) => t.subject.startsWith("No restore check passed"))).toHaveLength(1);
  });

  it("holds the portal's advisory lock: while the portal's job has it, the round is left to it", async () => {
    await add("failed", at(1), [{ key: "files", ok: false, detail: "missing" }]);
    const portal = await sql.reserve();
    try {
      await portal`begin`;
      await portal`select pg_advisory_xact_lock(hashtext('restore-check-alerts'))`;
      expect(await round()).toEqual({ failed: 0, overdue: false });
      await portal`commit`;
    } finally {
      await portal`rollback`.catch(() => undefined);
      portal.release();
    }
    expect((await round()).failed).toBe(1);
  });

  it("counts a check that stopped without a result as failed", async () => {
    await add("running", at(1));
    await add("running", new Date(NOW.getTime() - 3_600_000));
    await round();
    const rows = await sql<{ status: string }[]>`select status from platform.restore_checks order by started_at`;
    expect(rows.map((r) => r.status)).toEqual(["failed", "running"]);
    expect(await filed()).toHaveLength(1);
  });

  it("opens the overdue ticket again only after a newer check, counting from the last pass", async () => {
    await add("passed", at(40));
    expect((await round()).overdue).toBe(true);
    expect((await round()).overdue).toBe(false);
    await add("failed", at(1));
    expect(await round()).toEqual({ failed: 1, overdue: true });
    expect(await filed()).toHaveLength(3);
  });

  it("counts the 35 days from the first check where none ever passed, and from switching on", async () => {
    await add("failed", at(20));
    expect((await round()).overdue).toBe(false);
    await sql`delete from platform.restore_checks`;
    await add("failed", at(36));
    expect((await round()).overdue).toBe(true);
    await sql`delete from platform.restore_checks`;
    await add("passed", at(60));
    await switchOn(at(10).toISOString());
    expect((await round()).overdue).toBe(false);
  });

  it("says nothing while switched off, whatever the rows say", async () => {
    await add("failed", at(1), [{ key: "files", ok: false, detail: "0 of 5 sample files identical" }]);
    await add("passed", at(50));
    for (const value of [
      { enabled: false, system: "borgmatic" },
      { enabled: true, system: "something else" },
      { enabled: "yes", system: "restic" },
    ]) {
      await setting("restoreCheck", value);
      expect(await round()).toEqual({ failed: 0, overdue: false });
    }
    await sql`delete from platform.platform_settings where key = 'restoreCheck'`;
    expect(await round()).toEqual({ failed: 0, overdue: false });
    expect(await filed()).toEqual([]);
  });
});

describe("the malware scanner's alarm", () => {
  const s = fixture.scanner;
  const alerts = () => sql<{ key: string; host: string; metric: string; detail: string; ticketId: string | null }[]>`
    select key, host, metric, detail, ticket_id from platform.server_alerts order by key`;
  const apply = (state: "ok" | "off" | "down", host = s.host) => applyScannerState(db.admin, PAGE, host, state);

  it("files exactly the portal's alert and urgent ticket for a scanner that is not set up, once", async () => {
    await apply("off");
    await apply("off");
    const [alert] = await alerts();
    expect(alert).toMatchObject({ key: s.alertKey, host: s.host, metric: "service", detail: s.off.alertDetail });
    const list = await filed();
    expect(list).toHaveLength(1);
    await expectTicket(list[0]!.id, s.off.ticket);
    expect(alert!.ticketId).toBe(list[0]!.id);
  });

  it("goes from off to down on the same alert and ticket, and the ticket hears when it is back, still open", async () => {
    await apply("off");
    await apply("down");
    expect((await alerts()).map((a) => a.detail)).toEqual([s.down.alertDetail]);
    expect(await filed()).toHaveLength(1);
    const [t] = await filed();
    await apply("ok");
    expect(await alerts()).toEqual([]);
    const messages = await sql<{ body: string; side: string }[]>`
      select body, side from platform.support_ticket_messages where ticket_id = ${t!.id} order by created_at`;
    expect(messages.at(-1)).toEqual({ body: s.back, side: "reporter" });
    const [status] = await sql<{ status: string }[]>`select status from platform.support_tickets where id = ${t!.id}`;
    expect(status!.status).not.toBe("closed");
    // Nothing more happens on a scanner that stays fine.
    await apply("ok");
    expect(await filed()).toHaveLength(1);
  });

  it("files exactly the portal's ticket for a scanner that doesn't answer", async () => {
    await apply("down");
    const list = await filed();
    expect(list).toHaveLength(1);
    await expectTicket(list[0]!.id, s.down.ticket);
  });

  it("leaves an alert and a ticket the portal opened alone, and says on that ticket when it is back", async () => {
    const [t] = await sql<{ id: string }[]>`
      insert into platform.support_tickets (queue, subject, category, priority, context) values ('platform', 'Malware scanner (ClamAV): not answering on web-1: uploads are refused', 'server', 'urgent', '{}') returning id`;
    await sql`insert into platform.server_alerts (key, host, metric, detail, value, limit_value, ticket_id) values (${s.alertKey}, ${s.host}, 'service', ${s.down.alertDetail}, 0, 1, ${t!.id})`;
    await apply("down");
    expect(await filed()).toHaveLength(1);
    expect(await alerts()).toHaveLength(1);
    await apply("ok");
    expect(await alerts()).toEqual([]);
    const [m] = await sql<
      { body: string }[]
    >`select body from platform.support_ticket_messages where ticket_id = ${t!.id}`;
    expect(m!.body).toBe(s.back);
  });

  it("clears an alert whose ticket is gone without failing", async () => {
    await sql`insert into platform.server_alerts (key, host, metric, detail, value, limit_value, ticket_id) values (${s.alertKey}, ${s.host}, 'service', ${s.down.alertDetail}, 0, 1, gen_random_uuid())`;
    await apply("ok");
    expect(await alerts()).toEqual([]);
  });

  it("keeps an alert per host", async () => {
    await apply("off", "web-1");
    await apply("down", "web-2");
    expect((await alerts()).map((a) => a.key)).toEqual([
      "service:malware_scanner:web-1",
      "service:malware_scanner:web-2",
    ]);
    expect(await filed()).toHaveLength(2);
    await apply("ok", "web-1");
    expect((await alerts()).map((a) => a.key)).toEqual(["service:malware_scanner:web-2"]);
  });
});

describe("the switches: exactly one runs an alarm", () => {
  const report = (host: string, state: string) => sql`
    insert into platform.service_state (host, service, state) values (${host}, 'malware_scanner', ${state})
    on conflict (host, service) do update set state = excluded.state`;

  it("leaves the restore alarm to the portal without the value console", async () => {
    await add("failed", new Date(Date.now() - DAY), [{ key: "files", ok: false, detail: "missing" }]);
    expect(await restoreAlarmRound(db, PAGE)).toBeNull();
    for (const value of ["portal", "", 7, null, "Console"]) {
      await setting("restoreAlarm", value);
      expect(await restoreAlarmRound(db, PAGE)).toBeNull();
    }
    expect(await filed()).toEqual([]);
    await setting("restoreAlarm", "console");
    expect((await restoreAlarmRound(db, PAGE))?.failed).toBe(1);
    // Switched back to the portal in between: nothing more from here.
    await setting("restoreAlarm", "portal");
    await add("failed", new Date(Date.now() - 2 * DAY), []);
    expect(await restoreAlarmRound(db, PAGE)).toBeNull();
    expect(await filed()).toHaveLength(1);
  });

  it("leaves the scanner alarm to the portal without the value console", async () => {
    await report("web-1", "off");
    expect(await scannerAlarmRound(db, PAGE)).toBeNull();
    await setting("scannerAlarm", "portal");
    expect(await scannerAlarmRound(db, PAGE)).toBeNull();
    expect(await filed()).toEqual([]);
    expect(await sql`select 1 from platform.server_alerts`).toHaveLength(0);
    await setting("scannerAlarm", "console");
    expect(await scannerAlarmRound(db, PAGE)).toBe(1);
    expect(await scannerAlarmRound(db, PAGE)).toBe(1);
    expect(await filed()).toHaveLength(1);
    // The portal reports it is fine again: the next round clears the alert and tells the ticket.
    await report("web-1", "ok");
    await scannerAlarmRound(db, PAGE);
    expect(await sql`select 1 from platform.server_alerts`).toHaveLength(0);
  });

  it("runs both alarms from its timer, and stops cleanly", async () => {
    await add("failed", new Date(Date.now() - DAY), [{ key: "files", ok: false, detail: "missing" }]);
    await report("web-1", "down");
    await setting("restoreAlarm", "console");
    await setting("scannerAlarm", "console");
    const warnings: unknown[] = [];
    const stop = startAlarms(
      db,
      PAGE,
      { warn: (o) => warnings.push(o) },
      { restore: 3_600_000, scanner: 3_600_000, first: 10 },
    );
    // The first round, however long the machine takes for it; the next is an hour away.
    await expect.poll(filed, { timeout: 10_000 }).toHaveLength(2);
    await stop();
    expect(warnings).toEqual([]);
    expect(await filed()).toHaveLength(2);
  });
});

describe("migration 0023", () => {
  it("seeds the switches as console where none is set, and keeps a value the operator set", async () => {
    expect(
      await sql`select 1 from platform.platform_settings where key in ('restoreAlarm', 'scannerAlarm')`,
    ).toHaveLength(0);
    await sql.unsafe(MIGRATION);
    const rows = await sql<{ key: string; value: unknown }[]>`
      select key, value from platform.platform_settings where key in ('restoreAlarm', 'scannerAlarm') order by key`;
    expect(rows).toEqual([
      { key: "restoreAlarm", value: "console" },
      { key: "scannerAlarm", value: "console" },
    ]);
    await setting("restoreAlarm", "portal");
    await sql.unsafe(MIGRATION);
    const [kept] = await sql<
      { value: unknown }[]
    >`select value from platform.platform_settings where key = 'restoreAlarm'`;
    expect(kept!.value).toBe("portal");
  });

  it("gives the portal's writer exactly the columns it reports with, and the reader a view", async () => {
    const priv = async (role: string, column: string, right: string) =>
      (
        await sql<
          { ok: boolean }[]
        >`select has_column_privilege(${role}, 'platform.service_state', ${column}, ${right}) as ok`
      )[0]!.ok;
    for (const c of ["host", "service", "state", "since", "updated_at"])
      expect(await priv("academy_platform_writer", c, "insert")).toBe(true);
    for (const c of ["state", "since", "updated_at"])
      expect(await priv("academy_platform_writer", c, "update")).toBe(true);
    for (const c of ["host", "service"]) expect(await priv("academy_platform_writer", c, "update")).toBe(false);
    const table = async (role: string, right: string) =>
      (await sql<{ ok: boolean }[]>`select has_table_privilege(${role}, 'platform.service_state', ${right}) as ok`)[0]!
        .ok;
    expect(await table("academy_platform_writer", "delete")).toBe(false);
    expect(await table("academy_platform_reader", "select")).toBe(true);
    expect(await table("academy_platform_reader", "insert")).toBe(false);
  });

  it("lets the portal's role write its report as the portal does, and refuses the core role and everything else", async () => {
    // The portal's role is a member of the reader and the writer role (its database-role.sql); the same statement as
    // the portal's ops/service-state.ts. The core role (the console's code) may only read the table.
    const coreRole = decodeURIComponent(new URL(process.env.CORE_DATABASE_URL!).username);
    await sql.unsafe(`drop role if exists ${PORTAL_ROLE}`);
    await sql.unsafe(`create role ${PORTAL_ROLE} nologin`);
    await sql.unsafe(`grant academy_platform_reader, academy_platform_writer to ${PORTAL_ROLE}`);
    const upsert = (c: Sql, state: string) => c`
      insert into platform.service_state (host, service, state) values ('web-1', 'malware_scanner', ${state})
      on conflict (host, service) do update set
        state = excluded.state,
        since = case when platform.service_state.state = excluded.state then platform.service_state.since else now() end,
        updated_at = now()`;
    const as = async (role: string, run: (c: Sql) => Promise<unknown>) => {
      const c = await sql.reserve();
      try {
        await c.unsafe(`set role "${role}"`);
        return await run(c as unknown as Sql);
      } finally {
        await c.unsafe(`reset role`);
        c.release();
      }
    };
    try {
      await as(PORTAL_ROLE, (c) => upsert(c, "down"));
      await as(PORTAL_ROLE, (c) => upsert(c, "down"));
      await as(PORTAL_ROLE, (c) => upsert(c, "ok"));
      const [row] = await sql<{ state: string }[]>`select state from platform.service_state where host = 'web-1'`;
      expect(row!.state).toBe("ok");
      // The console's alarm reads it with its owner role; the core role may read, never write.
      await as(coreRole, async (c) => expect(await c`select 1 from platform.service_state`).toHaveLength(1));
      for (const refused of [
        `insert into platform.service_state (host, service, state) values ('web-2', 'malware_scanner', 'ok')`,
        `update platform.service_state set state = 'off'`,
        `delete from platform.service_state`,
      ])
        await expect(as(coreRole, (c) => c.unsafe(refused))).rejects.toMatchObject({ code: "42501" });
      // The portal's role writes nothing else of it: not another column, not a removal.
      for (const refused of [
        `update platform.service_state set host = 'x'`,
        `update platform.service_state set service = 'x'`,
        `delete from platform.service_state`,
      ])
        await expect(as(PORTAL_ROLE, (c) => c.unsafe(refused))).rejects.toThrow();
    } finally {
      await sql.unsafe(`drop role if exists ${PORTAL_ROLE}`).catch(() => undefined);
    }
  });

  it("allows only a known state and a plain service key", async () => {
    await expect(
      sql`insert into platform.service_state (host, service, state) values ('h', 'malware_scanner', 'maybe')`,
    ).rejects.toThrow();
    await expect(
      sql`insert into platform.service_state (host, service, state) values ('h', 'Bad Key', 'ok')`,
    ).rejects.toThrow();
    await expect(
      sql`insert into platform.service_state (host, service, state) values ('', 'malware_scanner', 'ok')`,
    ).rejects.toThrow();
  });
});
